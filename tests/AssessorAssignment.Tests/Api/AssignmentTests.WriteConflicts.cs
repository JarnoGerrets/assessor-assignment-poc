using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Messaging;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using MySqlConnector;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    // Inject at the outbox boundary, after the revision lock and any intermediate close.
    private async Task FailWritesAsync(int number, params Guid[] ids)
    {
        await using var db = _api.CreateContext();
        await db.Database.ExecuteSqlRawAsync("CREATE TABLE Blocked (Id CHAR(36) PRIMARY KEY)");
        foreach (var id in ids)
            await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO Blocked VALUES ({id})");
        await db.Database.ExecuteSqlRawAsync(number == 1205
            ? """
              CREATE TRIGGER FailWrite BEFORE INSERT ON OutboxMessages FOR EACH ROW
              BEGIN IF EXISTS (SELECT 1 FROM Blocked WHERE Id=NEW.ParticipationId) THEN
                  SIGNAL SQLSTATE 'HY000' SET MYSQL_ERRNO=1205; END IF; END
              """
            : """
              CREATE TRIGGER FailWrite BEFORE INSERT ON OutboxMessages FOR EACH ROW
              BEGIN IF EXISTS (SELECT 1 FROM Blocked WHERE Id=NEW.ParticipationId) THEN
                  SIGNAL SQLSTATE '40001' SET MYSQL_ERRNO=1213; END IF; END
              """);
    }

    private async Task UnblockAsync()
    {
        await using var db = _api.CreateContext();
        await db.Database.ExecuteSqlRawAsync("DELETE FROM Blocked");
    }

    private async Task<CommandResult> SubmitAsync(params Guid[] ids)
    {
        SetIdempotencyKey();
        using var response = await _client.PostAsJsonAsync("/api/assignments", Batch(ids));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<CommandResult>())!;
    }

    private async Task AssertCreatedExactlyOnceAsync(IEnumerable<Guid> expected)
    {
        var ids = expected.Order().ToArray();
        await using var db = _api.CreateContext();
        var assignments = await db.Assignments.ToArrayAsync();
        Assert.Equal(ids, assignments.Select(a => a.ParticipationId).Order());
        Assert.All(assignments, a => Assert.True(a.IsActive));
        var revisions = await db.AssignmentRevisions.ToArrayAsync();
        Assert.Equal(ids, revisions.Select(r => r.ParticipationId).Order());
        Assert.All(revisions, r => Assert.Equal(1, r.Revision));
        var audits = await db.AssignmentAuditLogs.ToArrayAsync();
        Assert.Equal(assignments.Select(a => a.Id).Order(), audits.Select(a => a.AssignmentId).Order());
        var messages = await db.OutboxMessages.ToArrayAsync();
        Assert.Equal(ids, messages.Select(m => m.ParticipationId).Order());
        Assert.All(messages, m => Assert.Equal(1, m.Revision));
    }

    [Theory]
    [InlineData(1205)]
    [InlineData(1213)]
    public async Task Row_150_can_be_recovered_alone_after_299_commits(int number)
    {
        Seed();
        var ids = Enumerable.Range(1, 299).Select(i => AddParticipant(i)).Prepend(_participationId).ToArray();
        var blocked = ids[149];
        await FailWritesAsync(number, blocked);
        var result = await SubmitAsync(ids);

        Assert.Equal(new ResultSummary { TotalSubmitted = 300, ProcessedCount = 299, FailedCount = 1 }, result.Summary);
        Assert.Equal(ids, result.Results.Select(row => row.ParticipationId));
        Assert.All(result.Results, (row, index) =>
        {
            Assert.Equal(index, row.RowIndex);
            Assert.Equal(index == 0 ? "S001" : $"EX-{index}", row.Student!.StudentNumber);
            Assert.Equal(index == 149 ? "failed" : "processed", row.Status);
            Assert.Equal(index == 149 ? 0 : 1, row.CurrentRevision);
        });
        var failed = Assert.Single(result.Results, row => row.Status == "failed");
        Assert.Equal("temporaryWriteConflict", failed.ErrorCode);
        Assert.Null(failed.AssignmentId);
        Assert.Equal("notApplicable", failed.Transfer!.Status);
        Assert.Equal(302, _api.Counter.Attempts);
        Assert.Equal(3, number == 1205 ? _api.Counter.Timeouts : _api.Counter.Deadlocks);
        Assert.Equal(2, _api.Sources.Paths.Count);
        Assert.Single(_api.Notifications.Items);
        await AssertCreatedExactlyOnceAsync(ids.Except([blocked]));

        await UnblockAsync();
        var roster = await _client.GetFromJsonAsync<ParticipationsResponse>(Roster);
        Assert.Equal(blocked, Assert.Single(roster!.Items, p => p.ActiveAssignment is null).ParticipationId);
        var current = await _client.GetFromJsonAsync<CandidatesResponse>($"/api/participations/{blocked}/candidates");
        Assert.Equal(0, current!.CurrentRevision);
        var recovery = await SubmitAsync(failed.ParticipationId);
        Assert.NotEqual(result.RequestId, recovery.RequestId);
        Assert.Equal("processed", Assert.Single(recovery.Results).Status);
        Assert.Equal(303, _api.Counter.Attempts);
        Assert.Equal(2, _api.Notifications.Items.Count);
        await AssertCreatedExactlyOnceAsync(ids);
    }

    [Theory]
    [InlineData(1, 3, 5)]
    [InlineData(0, 6)]
    [InlineData(0, 1, 2, 3, 4, 5, 6)]
    public async Task Only_blocked_rows_fail_and_a_duplicate_never_retries(params int[] positions)
    {
        Seed();
        var ids = Enumerable.Range(1, 6).Select(i => AddParticipant(i)).Prepend(_participationId).ToArray();
        var blocked = positions.Select(i => ids[i]).ToArray();
        await FailWritesAsync(1205, blocked);
        var allFailed = blocked.Length == ids.Length;
        var submitted = allFailed ? ids : [.. ids, blocked[0]];
        var result = await SubmitAsync(submitted);
        Assert.Equal(new ResultSummary
        {
            TotalSubmitted = submitted.Length, ProcessedCount = ids.Length - blocked.Length,
            FailedCount = blocked.Length, SkippedCount = submitted.Length - ids.Length
        }, result.Summary);
        Assert.Equal(submitted, result.Results.Select(r => r.ParticipationId));
        Assert.Equal(blocked, result.Results.Where(r => r.ErrorCode == "temporaryWriteConflict").Select(r => r.ParticipationId));
        if (!allFailed) Assert.Equal("duplicateParticipation", result.Results[^1].ErrorCode);
        Assert.Equal(ids.Length + 2 * blocked.Length, _api.Counter.Attempts);
        Assert.Equal(2, _api.Sources.Paths.Count);
        Assert.Equal(allFailed ? 0 : 1, _api.Notifications.Items.Count);
        await AssertCreatedExactlyOnceAsync(ids.Except(blocked));
    }

    private sealed class AfterRollback(Func<Task> action) : DbTransactionInterceptor
    {
        public override Task TransactionRolledBackAsync(DbTransaction transaction, TransactionEndEventData eventData,
            CancellationToken cancellationToken = default) => action();
    }

    [Fact]
    public async Task Retry_after_confirmed_rollback_can_succeed_without_new_source_calls()
    {
        Seed();
        await FailWritesAsync(1213, _participationId);
        _api.Interceptors = [new AfterRollback(UnblockAsync)];
        var row = Assert.Single((await SubmitAsync(_participationId)).Results);
        Assert.Equal("processed", row.Status);
        Assert.Equal(2, _api.Counter.Attempts);
        Assert.Equal(2, _api.Sources.Paths.Count);
        Assert.Single(_api.Notifications.Items);
        await AssertCreatedExactlyOnceAsync([_participationId]);
    }

    [Fact]
    public async Task Blocked_replacement_restores_original_and_reports_its_transfer()
    {
        var original = await CreateActiveAssignmentAsync();
        SeedReplacementAssessor();
        await FailWritesAsync(1205, _participationId);
        var row = Assert.Single((await ReplaceAssignmentAsync(original, _replacementAssessorId)).Results);
        Assert.Equal("temporaryWriteConflict", row.ErrorCode);
        Assert.Equal(original, row.AssignmentId);
        Assert.Equal(1, row.CurrentRevision);
        await using var db = _api.CreateContext();
        Assert.Equal((await db.OutboxMessages.SingleAsync()).EventId, row.Transfer!.EventId);
        Assert.Single(_api.Notifications.Items);
        await AssertOriginalAssignmentUnchangedAsync(original);
    }

    // Throw the same error number after a real commit. Replaying would be unsafe.
    private sealed class LostCommitAcknowledgement(MySqlException error) : DbTransactionInterceptor
    {
        public override Task TransactionCommittedAsync(DbTransaction transaction, TransactionEndEventData eventData,
            CancellationToken cancellationToken = default) => throw error;
    }

    private async Task<MySqlException> LockErrorAsync()
    {
        await using var db = _api.CreateContext();
        return await Assert.ThrowsAsync<MySqlException>(() =>
            db.Database.ExecuteSqlRawAsync("SIGNAL SQLSTATE 'HY000' SET MYSQL_ERRNO=1205"));
    }

    private sealed class InterruptWrite(Exception error) : DbCommandInterceptor
    {
        public override ValueTask<int> NonQueryExecutedAsync(DbCommand command, CommandExecutedEventData eventData,
            int result, CancellationToken cancellationToken = default) => throw error;
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Interrupted_write_stops_even_with_an_inner_lock_error(bool cancelled)
    {
        Seed();
        var cause = await LockErrorAsync();
        Exception interruption = cancelled
            ? new OperationCanceledException("Request cancelled", cause)
            : new IOException("Connection interrupted", cause);
        _api.Interceptors = [new InterruptWrite(interruption)];
        var error = await Record.ExceptionAsync(() => SubmitAsync(_participationId, AddParticipant(2)));
        Assert.IsType(interruption.GetType(), error);
        Assert.Equal(1, _api.Counter.Attempts);
        Assert.Empty(_api.Notifications.Items);
        await AssertNoAssignmentChangesAsync();
    }

    [Fact]
    public async Task Unknown_commit_outcome_stops_without_replay_or_success_notification()
    {
        Seed();
        var error = await LockErrorAsync();
        _api.Interceptors = [new LostCommitAcknowledgement(error)];
        Assert.Same(error, await Assert.ThrowsAsync<MySqlException>(() => SubmitAsync(_participationId, AddParticipant(2))));
        Assert.Equal(1, _api.Counter.Attempts);
        Assert.Empty(_api.Notifications.Items);
        await AssertCreatedExactlyOnceAsync([_participationId]);
    }

    [Fact]
    public async Task Unconfirmed_rollback_stops_even_if_its_error_looks_retryable()
    {
        Seed();
        await FailWritesAsync(1213, _participationId);
        var error = await LockErrorAsync();
        _api.Interceptors = [new AfterRollback(() => throw error)];
        Assert.Same(error, await Assert.ThrowsAsync<MySqlException>(() => SubmitAsync(_participationId, AddParticipant(2))));
        Assert.Equal(1, _api.Counter.Attempts);
        Assert.Empty(_api.Notifications.Items);
        await AssertNoAssignmentChangesAsync();
    }

    [Fact]
    public async Task Blocked_automatic_termination_remains_unsettled_until_redelivery()
    {
        var original = await CreateActiveAssignmentAsync();
        _api.Sources.Participations.Single().Status = EnrollmentStatus.Withdrawn;
        await FailWritesAsync(1213, _participationId);
        var json = Withdrawal();
        await using var scope = _api.Scope();
        var handler = new StudentMessageHandler(scope.ServiceProvider.GetRequiredService<AssignmentRevalidation>(),
            scope.ServiceProvider.GetRequiredService<ScreenChanges>());
        var settlements = 0;
        var error = await Record.ExceptionAsync(() => handler.HandleAsync(json,
            _ => { settlements++; return Task.CompletedTask; },
            (_, _) => { settlements++; return Task.CompletedTask; }, default));
        Assert.NotNull(error);
        Assert.Equal(1213, Assert.IsType<MySqlException>(error.GetBaseException()).Number);
        Assert.Equal(0, settlements);
        Assert.Equal(4, _api.Counter.Attempts);
        Assert.Single(_api.Notifications.Items);
        await AssertOriginalAssignmentUnchangedAsync(original);

        await UnblockAsync();
        await Deliver(json);
        await Deliver(json);
        await using var db = _api.CreateContext();
        Assert.False((await db.Assignments.SingleAsync()).IsActive);
        Assert.Equal(2, (await db.AssignmentRevisions.SingleAsync()).Revision);
        Assert.Equal(2, await db.AssignmentAuditLogs.CountAsync());
        Assert.Equal(2, await db.OutboxMessages.CountAsync());
        Assert.Equal(2, _api.Notifications.Items.OfType<ScreenChange.Assignment>().Count());
    }
}
