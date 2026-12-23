using System.Data.Common;
using System.Net.Http.Json;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Contracts.Incoming;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Assignments.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using MySqlConnector;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    [Theory]
    [InlineData(1205)]
    [InlineData(1213)]
    public async Task Persistent_lock_errors_retry_twice_without_partial_changes(int number)
    {
        Seed();
        SetIdempotencyKey();
        var counter = _api.Counter;
        await using var db = _api.CreateContext();
        await db.Database.ExecuteSqlRawAsync(number == 1205
            ? "CREATE TRIGGER FailLock BEFORE INSERT ON OutboxMessages FOR EACH ROW SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO=1205"
            : "CREATE TRIGGER FailLock BEFORE INSERT ON OutboxMessages FOR EACH ROW SIGNAL SQLSTATE '40001' SET MYSQL_ERRNO=1213");
        var row = Assert.Single((await CreateAssignmentAsync()).Results);
        Assert.Equal("failed", row.Status);
        Assert.Equal("temporaryWriteConflict", row.ErrorCode);
        Assert.Equal(0, row.CurrentRevision);
        Assert.Equal(_studentId, row.Student!.StudentId);
        Assert.Equal(3, counter.Attempts);
        Assert.Equal(3, number == 1205 ? counter.Timeouts : counter.Deadlocks);
        Assert.Empty(_api.Notifications.Items);
        Assert.Equal(2, _api.Sources.Paths.Count);
        await AssertNoAssignmentChangesAsync();
    }

    // Stop after InnoDB has acquired a revision lock. Other requests use their own scopes.
    private sealed class PauseWriter(int row = 1) : DbCommandInterceptor
    {
        private int started, locked;
        public readonly TaskCompletionSource<int> Owner = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public readonly TaskCompletionSource<int> Other = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public readonly TaskCompletionSource Continue = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private static bool IsLock(DbCommand command) => command.CommandText.Contains("INSERT INTO AssignmentRevisions");
        private static int ConnectionId(DbCommand command) => ((MySqlConnection)command.Connection!).ServerThread;

        public override ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<int> result, CancellationToken token = default)
        {
            if (IsLock(command) && Interlocked.Increment(ref started) == row + 1)
                Other.SetResult(ConnectionId(command));
            return ValueTask.FromResult(result);
        }

        public override async ValueTask<int> NonQueryExecutedAsync(DbCommand command, CommandExecutedEventData eventData,
            int result, CancellationToken token = default)
        {
            if (IsLock(command) && Interlocked.Increment(ref locked) == row)
            {
                Assert.NotNull(command.Transaction);
                Owner.SetResult(ConnectionId(command));
                await Continue.Task.WaitAsync(TimeSpan.FromSeconds(20), token);
            }
            return result;
        }
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Replacement_wins_against_concurrent_change_on_same_revision(bool terminate)
    {
        var original = await CreateActiveAssignmentAsync();
        SeedReplacementAssessor();
        var pause = new PauseWriter();
        _api.Interceptors = [pause];
        var first = ReplaceAssignmentAsync(original, _replacementAssessorId);
        var owner = await pause.Owner.Task.WaitAsync(TimeSpan.FromSeconds(10));
        var second = terminate ? TerminateAssignmentAsync(original) : ReplaceAssignmentAsync(original, _replacementAssessorId);
        try
        {
            Assert.NotEqual(owner, await pause.Other.Task.WaitAsync(TimeSpan.FromSeconds(10)));
            Assert.False(second.IsCompleted);
            Assert.Single(_api.Notifications.Items);
        }
        finally { pause.Continue.SetResult(); }
        var winner = Assert.Single((await first).Results);
        var rejected = Assert.Single((await second).Results);
        Assert.Equal("processed", winner.Status);
        Assert.Equal("revisionConflict", rejected.ErrorCode);
        Assert.Equal(winner.AssignmentId, rejected.AssignmentId);
        Assert.Equal(2, rejected.CurrentRevision);
        await VerifyReplacement(original);
    }

    private async Task VerifyReplacement(Guid original)
    {
        await using var db = _api.CreateContext();
        var history = await db.Assignments.ToArrayAsync();
        Assert.Equal(original, Assert.Single(history, a => !a.IsActive).Id);
        Assert.Equal(_replacementAssessorId, Assert.Single(history, a => a.IsActive).AssessorId);
        Assert.Equal(2, (await db.AssignmentRevisions.SingleAsync()).Revision);
        Assert.Equal(history.Select(a => a.Id).Order(), (await db.AssignmentAuditLogs.ToArrayAsync()).Select(a => a.AssignmentId).Order());
        Assert.Equal(new long[] { 1, 2 }, await db.OutboxMessages.OrderBy(m => m.Revision).Select(m => m.Revision).ToArrayAsync());
        Assert.Equal(2, _api.Notifications.Items.OfType<ScreenChange.Assignment>().Count());
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    public async Task Independent_participation_commits_while_first_transaction_is_open(int domain)
    {
        var commands = PlanningPeakTests.Plan(_api.Sources, 0, 2);
        var independent = domain == 0 ? commands[1] : PlanningPeakTests.Plan(_api.Sources, 1, 1).Single();
        var pause = new PauseWriter();
        _api.Interceptors = [pause];
        async Task Write(CreateAssignmentCommand command)
        {
            await using var scope = _api.Scope();
            var writer = scope.ServiceProvider.GetRequiredService<AssignmentWriter>();
            Assert.Equal("processed", Assert.Single(await writer.WriteAsync([command], default)).Result.Status);
        }
        var first = Write(commands[0]);
        var owner = await pause.Owner.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await using var db = _api.CreateContext();
        try
        {
            await Write(independent).WaitAsync(TimeSpan.FromSeconds(10));
            Assert.NotEqual(owner, await pause.Other.Task.WaitAsync(TimeSpan.FromSeconds(1)));
            Assert.Equal(independent.ParticipationId, (await db.Assignments.SingleAsync()).ParticipationId);
            Assert.Single(_api.Notifications.Items);
        }
        finally { pause.Continue.SetResult(); }
        await first;
        Assert.Equal(2, await db.Assignments.CountAsync(a => a.EndedAt == null));
        Assert.Equal(2, await db.AssignmentRevisions.CountAsync(a => a.Revision == 1));
        Assert.Equal(2, await db.AssignmentAuditLogs.CountAsync());
        Assert.Equal(2, await db.OutboxMessages.CountAsync(m => m.Revision == 1));
        Assert.Equal(2, _api.Notifications.Items.Count);
    }

    [Fact]
    public async Task Stale_revalidation_cannot_close_valid_replacement()
    {
        var original = await CreateActiveAssignmentAsync();
        SeedReplacementAssessor();
        _api.Sources.AssessorQualifications.First().IsQualified = false;
        var signal = Event(new AssessorQualificationUpserted(_assessorId, _assessmentId, false));
        var read = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _api.Sources.Intercept = async (_, ct) =>
        {
            if (read.TrySetResult()) await resume.Task.WaitAsync(TimeSpan.FromSeconds(15), ct);
            return null;
        };
        var automatic = Deliver(signal, true);
        await read.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal("processed", Assert.Single((await ReplaceAssignmentAsync(original, _replacementAssessorId)).Results).Status);
        resume.SetResult();
        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => automatic);
        await Deliver(signal, true);
        await VerifyReplacement(original);
    }

    [Fact]
    public async Task Revocation_during_second_bulk_row_rechecks_visible_and_late_commits()
    {
        Seed();
        SetIdempotencyKey();
        var second = AddParticipant(2);
        var pause = new PauseWriter(2);
        _api.Interceptors = [pause];
        var bulk = _client.PostAsJsonAsync("/api/assignments", Batch([_participationId, second]));
        await pause.Owner.Task.WaitAsync(TimeSpan.FromSeconds(10));
        _api.Sources.AssessorQualifications.Single().IsQualified = false;
        var signal = Event(new AssessorQualificationUpserted(_assessorId, _assessmentId, false));
        try { await Deliver(signal, true).WaitAsync(TimeSpan.FromSeconds(10)); }
        finally { pause.Continue.SetResult(); }
        using var response = await bulk;
        Assert.Equal(2, (await response.Content.ReadFromJsonAsync<CommandResult>())!.Summary.ProcessedCount);
        var roster = await _client.GetFromJsonAsync<ParticipationsResponse>(Roster);
        Assert.Equal("invalid", Assert.Single(roster!.Items, p => p.ParticipationId == second).AssignmentValidity);
        await Deliver(signal, true);
        await Deliver(signal, true);
        await using var db = _api.CreateContext();
        Assert.Equal(2, await db.Assignments.CountAsync());
        Assert.False(await db.Assignments.AnyAsync(a => a.EndedAt == null));
        Assert.Equal(2, await db.AssignmentRevisions.CountAsync(r => r.Revision == 2));
        Assert.Equal(4, await db.AssignmentAuditLogs.CountAsync());
        Assert.Equal(2, await db.AssignmentAuditLogs.CountAsync(a => a.SourceEventId != null));
        var messages = await db.OutboxMessages.ToArrayAsync();
        Assert.Equal(4, messages.Length);
        Assert.Equal(4, messages.DistinctBy(m => (m.ParticipationId, m.Revision)).Count());
        Assert.Equal(3, _api.Notifications.Items.OfType<ScreenChange.Assignment>().Count());
    }
}
