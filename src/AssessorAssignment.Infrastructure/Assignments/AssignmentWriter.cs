using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Assignments.Models;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using AssessorAssignment.Infrastructure.Queries;
using AssessorAssignment.Infrastructure.Queries.Models;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Infrastructure.Assignments;

public sealed class AssignmentWriter(AssignmentDbContext context, CandidateQueries candidateQueries, AssignmentValidator validator)
{
    public async Task<AssignmentWriteResult> WriteAsync(AssignmentCommand command, CancellationToken cancellationToken)
    {
        try
        {
            return await ExecuteAsync(command, cancellationToken);
        }
        catch (DbUpdateConcurrencyException)
        {
            return await GetConflictResultAsync(command, cancellationToken);
        }
    }

    private async Task<AssignmentWriteResult> ExecuteAsync(AssignmentCommand command, CancellationToken cancellationToken)
    {
        await using var transaction = await context.Database.BeginTransactionAsync(cancellationToken);

        var participation = await candidateQueries.GetContextAsync(command.DomainId, command.ParticipationId, cancellationToken);

        var errorCode = await validator.ValidateAsync(command, participation, cancellationToken);

        if (errorCode is not null || participation is null)
            return await GetCurrentResultAsync(command.ParticipationId, participation, "failed", errorCode ?? "resourceNotFound", cancellationToken);

        if (command is CreateAssignmentCommand && participation.ActiveAssignmentId.HasValue)
            return await GetCurrentResultAsync(command.ParticipationId, participation, "unchanged", null, cancellationToken);

        var now = DateTimeOffset.UtcNow;

        var (activeAssignment, auditLog) = await ApplyChangeAsync(command, now, cancellationToken);

        var revision = await IncrementRevisionAsync(command.ParticipationId, cancellationToken);

        var outboxMessage = AssignmentEventFactory.Create(participation, activeAssignment, revision, now);

        context.AssignmentAuditLogs.Add(auditLog);
        context.OutboxMessages.Add(outboxMessage);

        await context.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);

        return new AssignmentWriteResult
        {
            ParticipationId = command.ParticipationId,
            AssignmentId = activeAssignment?.Id,
            Revision = revision,
            Transfer = outboxMessage,
            Status = "processed"
        };
    }

    private async Task<(Assignment? ActiveAssignment, AssignmentAuditLog AuditLog)> ApplyChangeAsync(AssignmentCommand command, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var actor = command.UserId.ToString();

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

    private async Task<long> IncrementRevisionAsync(Guid participationId, CancellationToken cancellationToken)
    {
        var revision = await context.AssignmentRevisions
            .SingleOrDefaultAsync(x => x.ParticipationId == participationId, cancellationToken);

        if (revision is null)
        {
            revision = new AssignmentRevision
            {
                ParticipationId = participationId,
                Revision = 1
            };

            context.AssignmentRevisions.Add(revision);
        }
        else
        {
            revision.Revision++;
        }

        return revision.Revision;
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

    private async Task<AssignmentWriteResult> GetCurrentResultAsync(Guid participationId, CandidateContext? participation, string status, string? errorCode, CancellationToken cancellationToken)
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
            AssignmentId = participation?.ActiveAssignmentId,
            Revision = participation?.Revision,
            Status = status,
            ErrorCode = errorCode,
            Transfer = transfer
        };
    }

    private async Task<AssignmentWriteResult> GetConflictResultAsync(AssignmentCommand command, CancellationToken cancellationToken)
    {
        context.ChangeTracker.Clear();

        await using var transaction = await context.Database.BeginTransactionAsync(cancellationToken);

        var participation = await candidateQueries.GetContextAsync(command.DomainId, command.ParticipationId, cancellationToken);

        var errorCode = participation is null ? "resourceNotFound" : "revisionConflict";

        return await GetCurrentResultAsync(command.ParticipationId, participation, "failed", errorCode, cancellationToken);
    }
}