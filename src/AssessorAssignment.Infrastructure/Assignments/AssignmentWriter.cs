using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Assignments.Models;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using AssessorAssignment.Infrastructure.Queries;
using AssessorAssignment.Infrastructure.Queries.Models;
using AssessorAssignment.Infrastructure.Sources;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using MySqlConnector;

namespace AssessorAssignment.Infrastructure.Assignments;

public sealed class AssignmentWriter(AssignmentDbContext context, IStudentSource students,
    CandidateQueries candidateQueries, AssignmentValidator validator,
    ILogger<AssignmentWriter> logger, ScreenChanges? changes = null, OutboxSignal? outbox = null)
{
    private sealed record PreparedRow(ParticipationFacts Facts, string? SourceError);

    private async Task<Dictionary<Guid, PreparedRow>> PrepareAsync(
        IReadOnlyList<AssignmentCommand> commands, CancellationToken token)
    {
        var domainId = commands[0].DomainId;
        if (commands.Any(c => c.DomainId != domainId))
            throw new ArgumentException("All commands must belong to the same user domain.", nameof(commands));

        var unique = commands.DistinctBy(c => c.ParticipationId).ToArray();
        var ids = unique.Select(c => c.ParticipationId).ToArray();
        var reply = await students.LookupParticipationsAsync(domainId, ids, token);
        if (reply.Items.Length == 0)
            return [];

        var first = reply.Items[0];
        if (reply.Items.Any(row => row.SessionId != first.SessionId))
            throw new MultipleSessionsException();
        ParticipationQueries.EnsureConsistentSession(reply.Items, first.AssessmentId, first.SessionStatus);

        var rows = reply.Items.ToDictionary(p => p.ParticipationId);
        var pairs = new Dictionary<Guid, QualificationKey>();
        foreach (var command in unique)
        {
            if (!rows.TryGetValue(command.ParticipationId, out var facts))
                continue;

            var target = command switch
            {
                CreateAssignmentCommand create => create.AssessorId,
                ReplaceAssignmentCommand replace => replace.ReplacementAssessorId,
                TerminateAssignmentCommand => (Guid?)null,
                _ => throw new ArgumentOutOfRangeException(nameof(commands))
            };
            if (target.HasValue)
                pairs.Add(command.ParticipationId, new QualificationKey(target.Value, facts.AssessmentId));
        }

        // Finish the entire request's source work before opening any per-row transaction.
        var candidates = await candidateQueries.GetEligibilityAsync(domainId, pairs.Values, token);
        return rows.ToDictionary(r => r.Key, r =>
        {
            var error = pairs.TryGetValue(r.Key, out var key)
                ? validator.ValidateSource(r.Value, candidates.GetValueOrDefault(key), terminating: false)
                : validator.ValidateSource(r.Value, null, terminating: true);
            return new PreparedRow(r.Value, error);
        });
    }

    public async Task<List<(AssignmentWriteResult Result, ParticipationFacts? Participation)>> WriteAsync(
        IReadOnlyList<AssignmentCommand> commands, CancellationToken token)
    {
        if (commands.Count == 0)
            return [];

        using var batch = new ScreenChanges.Batch(changes);
        var rows = await PrepareAsync(commands, token);
        var processed = new Dictionary<Guid, AssignmentWriteResult>();
        var results = new List<(AssignmentWriteResult, ParticipationFacts?)>(commands.Count);
        foreach (var command in commands)
        {
            token.ThrowIfCancellationRequested();
            var id = command.ParticipationId;
            var row = rows.GetValueOrDefault(id);
            if (processed.TryGetValue(id, out var previous))
            {
                results.Add((previous with { Status = "skipped", ErrorCode = "duplicateParticipation" }, row?.Facts));
                continue;
            }

            var result = row is null
                ? new AssignmentWriteResult { ParticipationId = id, Status = "failed", ErrorCode = "resourceNotFound" }
                : await WriteRowAsync(command, row.Facts, row.SourceError, token);
            if (result.Status == "processed" && row is not null)
                batch.Record(row.Facts.DomainId, row.Facts.SessionId);
            processed.Add(id, result);
            results.Add((result, row?.Facts));
        }
        if (processed.Values.Any(r => r.Status == "processed")) outbox?.Notify();
        return results;
    }

    private async Task<AssignmentWriteResult> WriteRowAsync(AssignmentCommand command, ParticipationFacts facts,
        string? sourceError, CancellationToken token)
    {
        try
        {
            return await ExecuteWithRetryAsync(command, facts, sourceError, token);
        }
        finally
        {
            // Each row has an independent transaction. Do not retain earlier tracked entities.
            context.ChangeTracker.Clear();
        }
    }

    // Revalidate both the observed ID and revision under the row lock. Redelivery reads fresh facts.
    internal async Task EndFromSourceAsync(ParticipationFacts facts, Guid assignmentId, long revision,
        Guid eventId, string reason, CancellationToken token)
    {
        var command = new TerminateAssignmentCommand
        {
            DomainId = facts.DomainId,
            ParticipationId = facts.ParticipationId,
            UserId = Guid.Empty,
            ExpectedActiveAssignmentId = assignmentId,
            ExpectedRevision = revision,
            Reason = reason
        };
        try
        {
            var result = await ExecuteWithRetryAsync(command, facts, null, token, eventId);
            if (result.Status != "processed")
                throw new DbUpdateConcurrencyException("Recheck current assignment on redelivery.");
            outbox?.Notify();
            changes?.Publish(new ScreenChange.Assignment(facts.DomainId, facts.SessionId));
        }
        finally { context.ChangeTracker.Clear(); }
    }

    private async Task<AssignmentWriteResult> ExecuteWithRetryAsync(AssignmentCommand command,
        ParticipationFacts facts, string? sourceError, CancellationToken token, Guid? eventId = null)
    {
        const int maxAttempts = 3;
        string conflict;
        for (var attempt = 1; ; attempt++)
        {
            // A retry starts only after the previous transaction has been disposed.
            if (attempt > 1)
                await Task.Delay(Random.Shared.Next(20, 60) * (attempt - 1), token);

            await using var transaction = await context.Database.BeginTransactionAsync(token);
            AssignmentWriteResult result;
            try
            {
                result = await StageRowAsync(command, facts, sourceError, token, eventId);
            }
            catch (DbUpdateConcurrencyException) when (!eventId.HasValue)
            {
                await transaction.RollbackAsync(CancellationToken.None);
                conflict = "revisionConflict";
                break;
            }
            catch (Exception ex) when (DatabaseError(ex) is { Number: 1205 or 1213 } error)
            {
                // A lock timeout can roll back just the statement. Require an acknowledged
                // rollback of the whole row, including a replacement's earlier close.
                await transaction.RollbackAsync(CancellationToken.None);
                context.ChangeTracker.Clear();
                token.ThrowIfCancellationRequested();
                logger.LogWarning(ex, "Database lock error {ErrorNumber} on assignment attempt {Attempt}", error.Number, attempt);
                if (attempt < maxAttempts) continue;
                if (eventId.HasValue) throw; // Leave the delivery unsettled for redelivery.
                conflict = "temporaryWriteConflict";
                break;
            }

            // Commit, rollback and disposal failures must never be treated as safe row failures.
            if (result.Status == "processed")
                await transaction.CommitAsync(token);
            return result;
        }

        context.ChangeTracker.Clear();
        return await GetConflictResultAsync(facts, conflict, token);
    }

    private static MySqlException? DatabaseError(Exception exception)
    {
        // Unwrap only EF's update and execution strategy wrappers. A connection or
        // cancellation exception carrying an earlier lock error must still abort.
        while (exception is DbUpdateException or InvalidOperationException && exception.InnerException is { } inner)
            exception = inner;
        return exception as MySqlException;
    }

    private async Task<AssignmentWriteResult> StageRowAsync(AssignmentCommand command, ParticipationFacts facts,
        string? sourceError, CancellationToken cancellationToken, Guid? eventId)
    {
        // Acquire the exact PK before the first consistent read. A new zero row rolls
        // back with rejected commands. Concurrent first writers wait on the same key.
        await context.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO AssignmentRevisions (ParticipationId, Revision)
            VALUES ({command.ParticipationId}, 0)
            ON DUPLICATE KEY UPDATE Revision = Revision
            """, cancellationToken);
        var participation = await candidateQueries.GetLocalContextAsync(facts, cancellationToken);
        var errorCode = AssignmentValidator.ValidateLocal(command, participation, sourceError);

        if (errorCode is not null)
            return await GetCurrentResultAsync(command.ParticipationId, participation, "failed", errorCode, cancellationToken);

        if (command is CreateAssignmentCommand && participation.ActiveAssignmentId.HasValue)
            return await GetCurrentResultAsync(command.ParticipationId, participation, "unchanged", null, cancellationToken);

        var now = DateTimeOffset.UtcNow;

        var (activeAssignment, auditLog) = await ApplyChangeAsync(command, now, cancellationToken, eventId);
        auditLog.SourceEventId = eventId;

        var counter = context.AssignmentRevisions.Attach(new AssignmentRevision
        {
            ParticipationId = command.ParticipationId,
            Revision = participation.Revision
        }).Entity;
        var revision = ++counter.Revision;

        var outboxMessage = AssignmentEventFactory.Create(facts, activeAssignment, revision, now);

        context.AssignmentAuditLogs.Add(auditLog);
        context.OutboxMessages.Add(outboxMessage);

        await context.SaveChangesAsync(cancellationToken);

        return new AssignmentWriteResult
        {
            ParticipationId = command.ParticipationId,
            AssignmentId = activeAssignment?.Id,
            Revision = revision,
            Transfer = outboxMessage,
            Status = "processed"
        };
    }

    private async Task<(Assignment? ActiveAssignment, AssignmentAuditLog AuditLog)> ApplyChangeAsync(AssignmentCommand command, DateTimeOffset now, CancellationToken cancellationToken, Guid? eventId)
    {
        var actor = eventId.HasValue ? "system:source-revalidation" : command.UserId.ToString();

        switch (command)
        {
            case CreateAssignmentCommand create:
                {
                    var assignment = CreateAssignment(create.ParticipationId, create.AssessorId, actor, now);

                    var audit = CreateAuditLog(assignment.Id, AssignmentAction.Created, actor, now);

                    return (assignment, audit);
                }

            case ReplaceAssignmentCommand replace:
                {
                    var reason = replace.Reason.Trim();

                    var current = await GetActiveAssignmentAsync(replace.ParticipationId, replace.ExpectedActiveAssignmentId, cancellationToken);

                    current.Terminate(reason, actor, now);

                    await context.SaveChangesAsync(cancellationToken);

                    var replacement = CreateAssignment(replace.ParticipationId, replace.ReplacementAssessorId, actor, now);

                    var action = replace.IsCorrection
                        ? AssignmentAction.Corrected
                        : AssignmentAction.Replaced;

                    var audit = CreateAuditLog(replacement.Id, action, actor, now, reason);

                    return (replacement, audit);
                }

            case TerminateAssignmentCommand terminate:
                {
                    var reason = terminate.Reason.Trim();

                    var current = await GetActiveAssignmentAsync(terminate.ParticipationId, terminate.ExpectedActiveAssignmentId, cancellationToken);

                    current.Terminate(reason, actor, now);

                    var audit = CreateAuditLog(current.Id, AssignmentAction.Terminated, actor, now, reason);

                    return (null, audit);
                }

            default:
                throw new ArgumentOutOfRangeException(nameof(command));
        }
    }

    private Assignment CreateAssignment(Guid participationId, Guid assessorId, string actor, DateTimeOffset now)
    {
        var assignment = new Assignment(participationId, assessorId, actor, now);

        context.Assignments.Add(assignment);

        return assignment;
    }

    private async Task<Assignment> GetActiveAssignmentAsync(Guid participationId, Guid assignmentId, CancellationToken cancellationToken)
    {
        var assignment = await context.Assignments
            .SingleOrDefaultAsync(x =>
                x.Id == assignmentId &&
                x.ParticipationId == participationId &&
                x.EndedAt == null, cancellationToken);

        return assignment ?? throw new DbUpdateConcurrencyException("The active assignment has changed.");
    }

    private static AssignmentAuditLog CreateAuditLog(Guid assignmentId, AssignmentAction action, string actor, DateTimeOffset now, string? reason = null)
    {
        return new AssignmentAuditLog
        {
            AssignmentId = assignmentId,
            Action = action,
            PerformedBy = actor,
            PerformedAt = now,
            Reason = reason
        };
    }

    private async Task<AssignmentWriteResult> GetCurrentResultAsync(Guid participationId, CandidateContext participation, string status, string? errorCode, CancellationToken cancellationToken)
    {
        OutboxMessage? transfer = null;

        if (participation is { Revision: > 0 })
        {
            var messages = await context.OutboxMessages
                .AsNoTracking()
                .Where(x => x.ParticipationId == participationId && x.Revision == participation.Revision)
                .ToListAsync(cancellationToken);

            transfer = messages.MaxBy(x => x.CreatedAt);
        }

        return new AssignmentWriteResult
        {
            ParticipationId = participationId,
            AssignmentId = participation.ActiveAssignmentId,
            Revision = participation.Revision,
            Status = status,
            ErrorCode = errorCode,
            Transfer = transfer
        };
    }

    private async Task<AssignmentWriteResult> GetConflictResultAsync(ParticipationFacts facts, string conflict, CancellationToken token)
    {
        await using var transaction = await context.Database.BeginTransactionAsync(token);
        var current = await candidateQueries.GetLocalContextAsync(facts, token);
        return await GetCurrentResultAsync(facts.ParticipationId, current, "failed", conflict, token);
    }
}
