using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Assignments.Models;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using AssessorAssignment.Infrastructure.Queries;
using AssessorAssignment.Infrastructure.Queries.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using MySqlConnector;

namespace AssessorAssignment.Infrastructure.Assignments;

internal sealed class AssignmentRowTransaction(AssignmentDbContext context, CandidateQueries candidateQueries,
    TimeProvider clock, ILogger<AssignmentWriter> logger)
{
    internal async Task<AssignmentWriteResult> ExecuteAsync(PreparedAssignment row, CancellationToken token)
    {
        try
        {
            var result = await ExecuteWithRetryAsync(row, token);
            if (row.SourceEventId.HasValue && result.Status != "processed")
                throw new DbUpdateConcurrencyException("Recheck current assignment on redelivery.");
            return result;
        }
        finally
        {
            // Each row has an independent transaction. Do not retain earlier tracked entities.
            context.ChangeTracker.Clear();
        }
    }

    private async Task<AssignmentWriteResult> ExecuteWithRetryAsync(PreparedAssignment row, CancellationToken token)
    {
        const int maxAttempts = 3;
        string conflict;
        for (var attempt = 1; ; attempt++)
        {
            // A retry starts only after the previous transaction has been disposed.
            if (attempt > 1)
            {
                var delay = TimeSpan.FromMilliseconds(Random.Shared.Next(20, 60) * (attempt - 1));
                await Task.Delay(delay, clock, token);
            }

            await using var transaction = await context.Database.BeginTransactionAsync(token);
            AssignmentWriteResult result;
            try
            {
                result = await StageRowAsync(row, token);
            }
            catch (DbUpdateConcurrencyException) when (!row.SourceEventId.HasValue)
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
                if (row.SourceEventId.HasValue) throw; // Leave the delivery unsettled for redelivery.
                conflict = "temporaryWriteConflict";
                break;
            }

            // Commit, rollback and disposal failures must never be treated as safe row failures.
            if (result.Status == "processed")
                await transaction.CommitAsync(token);
            return result;
        }

        context.ChangeTracker.Clear();
        return await GetConflictResultAsync(row.Facts, conflict, token);
    }

    private static MySqlException? DatabaseError(Exception exception)
    {
        // Unwrap only EF's update and execution strategy wrappers. A connection or
        // cancellation exception carrying an earlier lock error must still abort.
        while (exception is DbUpdateException or InvalidOperationException && exception.InnerException is { } inner)
            exception = inner;
        return exception as MySqlException;
    }

    private async Task<AssignmentWriteResult> StageRowAsync(PreparedAssignment row, CancellationToken token)
    {
        var command = row.Command;
        // Acquire the exact PK before the first consistent read. A new zero row rolls
        // back with rejected commands. Concurrent first writers wait on the same key.
        await context.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO AssignmentRevisions (ParticipationId, Revision)
            VALUES ({command.ParticipationId}, 0)
            ON DUPLICATE KEY UPDATE Revision = Revision
            """, token);
        var current = await candidateQueries.GetLocalContextAsync(row.Facts, token);
        var errorCode = AssignmentValidator.ValidateLocal(command, current, row.SourceError);

        if (errorCode is not null)
            return await GetCurrentResultAsync(current, "failed", errorCode, token);

        if (command is CreateAssignmentCommand && current.ActiveAssignmentId.HasValue)
            return await GetCurrentResultAsync(current, "unchanged", null, token);

        var now = clock.GetUtcNow();
        var activeAssignment = await ApplyChangeAsync(row, now, token);

        var counter = context.AssignmentRevisions.Attach(new AssignmentRevision
        {
            ParticipationId = command.ParticipationId,
            Revision = current.Revision
        }).Entity;
        var revision = ++counter.Revision;

        var outboxMessage = AssignmentEventFactory.Create(row.Facts, activeAssignment, revision, now);
        context.OutboxMessages.Add(outboxMessage);

        await context.SaveChangesAsync(token);

        return new AssignmentWriteResult
        {
            ParticipationId = command.ParticipationId,
            AssignmentId = activeAssignment?.Id,
            Revision = revision,
            Transfer = outboxMessage,
            Status = "processed"
        };
    }

    private async Task<Assignment?> ApplyChangeAsync(PreparedAssignment row, DateTimeOffset now, CancellationToken token)
    {
        var actor = row.SourceEventId.HasValue ? "system:source-revalidation" : row.Command.UserId.ToString();
        var participationId = row.Command.ParticipationId;

        switch (row.Command)
        {
            case CreateAssignmentCommand create:
                var assignment = Start(create.AssessorId);
                Audit(assignment.Id, AssignmentAction.Created);
                return assignment;

            case ReplaceAssignmentCommand replace:
                var reason = replace.Reason.Trim();
                await EndAsync(replace.ExpectedActiveAssignmentId, reason);
                // Free the unique active slot before inserting the successor in this same transaction.
                await context.SaveChangesAsync(token);
                var successor = Start(replace.ReplacementAssessorId);
                Audit(successor.Id, replace.IsCorrection ? AssignmentAction.Corrected : AssignmentAction.Replaced, reason);
                return successor;

            case TerminateAssignmentCommand terminate:
                var endReason = terminate.Reason.Trim();
                await EndAsync(terminate.ExpectedActiveAssignmentId, endReason);
                Audit(terminate.ExpectedActiveAssignmentId, AssignmentAction.Terminated, endReason);
                return null;

            default:
                throw new ArgumentOutOfRangeException(nameof(row.Command));
        }

        Assignment Start(Guid assessorId)
        {
            var assignment = new Assignment(participationId, assessorId, actor, now);
            context.Assignments.Add(assignment);
            return assignment;
        }

        async Task EndAsync(Guid assignmentId, string reason)
        {
            var current = await context.Assignments.SingleOrDefaultAsync(x =>
                x.Id == assignmentId && x.ParticipationId == participationId && x.EndedAt == null, token);
            if (current is null)
                throw new DbUpdateConcurrencyException("The active assignment has changed.");
            current.Terminate(reason, actor, now);
        }

        void Audit(Guid assignmentId, AssignmentAction action, string? reason = null) =>
            context.AssignmentAuditLogs.Add(new AssignmentAuditLog
            {
                AssignmentId = assignmentId,
                Action = action,
                PerformedBy = actor,
                PerformedAt = now,
                Reason = reason,
                SourceEventId = row.SourceEventId
            });
    }

    private async Task<AssignmentWriteResult> GetCurrentResultAsync(
        CandidateContext current, string status, string? errorCode, CancellationToken token)
    {
        var participationId = current.Participation.ParticipationId;
        OutboxMessage? transfer = null;

        if (current.Revision > 0)
        {
            var messages = await context.OutboxMessages
                .AsNoTracking()
                .Where(x => x.ParticipationId == participationId && x.Revision == current.Revision)
                .ToListAsync(token);

            transfer = messages.MaxBy(x => x.CreatedAt);
        }

        return new AssignmentWriteResult
        {
            ParticipationId = participationId,
            AssignmentId = current.ActiveAssignmentId,
            Revision = current.Revision,
            Status = status,
            ErrorCode = errorCode,
            Transfer = transfer
        };
    }

    private async Task<AssignmentWriteResult> GetConflictResultAsync(
        ParticipationFacts facts, string conflict, CancellationToken token)
    {
        await using var transaction = await context.Database.BeginTransactionAsync(token);
        var current = await candidateQueries.GetLocalContextAsync(facts, token);
        return await GetCurrentResultAsync(current, "failed", conflict, token);
    }
}
