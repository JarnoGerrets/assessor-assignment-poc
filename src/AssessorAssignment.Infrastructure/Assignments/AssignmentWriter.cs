using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Contracts.Outgoing;
using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Domain.Models;
using AssessorAssignment.Domain.Services;
using AssessorAssignment.Infrastructure.Assignments.Models;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using AssessorAssignment.Infrastructure.Queries;
using AssessorAssignment.Infrastructure.Queries.Models;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Infrastructure.Assignments;

public sealed class AssignmentWriter(AssignmentDbContext context, CandidateQueries candidateQueries, AssignmentEligibilityService eligibilityService)
{

    public async Task<AssignmentWriteResult> CreateAsync(CreateAssignmentCommand command, CancellationToken cancellationToken)
    {
        try
        {
            return await ExecuteCreateAsync(command, cancellationToken);
        }
        catch (DbUpdateConcurrencyException)
        {
            return await GetConflictResultAsync(command, cancellationToken);
        }
    }

    private async Task<AssignmentWriteResult> ExecuteCreateAsync(CreateAssignmentCommand command, CancellationToken cancellationToken)
    {
        await using var transaction = await context.Database.BeginTransactionAsync(cancellationToken);

        var participation = await candidateQueries.GetContextAsync(command.DomainId, command.ParticipationId, cancellationToken);

        var errorCode = await ValidateAsync(command, participation, cancellationToken);

        if (errorCode is not null || participation is null)
            return await GetCurrentResultAsync(command.ParticipationId, participation, "failed", errorCode ?? "resourceNotFound", cancellationToken);

        if (participation.ActiveAssignmentId.HasValue)
            return await GetCurrentResultAsync(command.ParticipationId, participation, "unchanged", null, cancellationToken);

        var now = DateTimeOffset.UtcNow;
        var actor = command.UserId.ToString();

        var assignment = new Assignment(command.ParticipationId, command.AssessorId, actor, now);

        var revision = await IncrementRevisionAsync(command.ParticipationId, cancellationToken);

        var auditLog = CreateAuditLog(assignment);
        var outboxMessage = CreateOutboxMessage(assignment, participation, revision);

        context.Assignments.Add(assignment);
        context.AssignmentAuditLogs.Add(auditLog);
        context.OutboxMessages.Add(outboxMessage);

        await context.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);

        return new AssignmentWriteResult
        {
            ParticipationId = assignment.ParticipationId,
            AssignmentId = assignment.Id,
            Revision = revision,
            Transfer = outboxMessage,
            Status = "processed"
        };
    }

    private async Task<string?> ValidateAsync(CreateAssignmentCommand command, CandidateContext? participation, CancellationToken cancellationToken)
    {
        if (participation is null)
            return "resourceNotFound";

        if (!participation.StudentExists || !Enum.IsDefined(participation.EnrollmentStatus))
            return "missingSourceData";

        var sessionStatus = participation.SessionStatus switch
        {
            AssessmentSessionStatus.Scheduled => SessionStatus.Scheduled,
            AssessmentSessionStatus.Completed => SessionStatus.Completed,
            AssessmentSessionStatus.Cancelled => SessionStatus.Cancelled,
            _ => SessionStatus.Unknown
        };

        if (sessionStatus == SessionStatus.Unknown)
            return "missingSourceData";

        if (participation.Revision != command.ExpectedRevision)
            return "revisionConflict";

        if (participation.ActiveAssignmentId.HasValue && participation.CurrentAssessorId != command.AssessorId)
            return "assignmentAlreadyExists";

        var candidate = await candidateQueries.GetEligibilityAsync(participation.AssessmentId, command.AssessorId, cancellationToken);

        if (candidate is null)
            return "assessorNotFound";

        var context = new AssignmentEligibilityContext
        {
            IsEnrolled = participation.EnrollmentStatus == EnrollmentStatus.Enrolled,
            SessionStatus = sessionStatus,
            IsCertified = candidate.IsCertified,
            IsQualifiedForAssessment = candidate.IsQualifiedForAssessment,
            HasActiveAssignment = participation.ActiveAssignmentId.HasValue
        };

        var result = eligibilityService.Validate(context);

        return result switch
        {
            AssignmentEligibilityResult.Eligible => null,
            AssignmentEligibilityResult.NotEnrolled => "participationNotEnrolled",
            AssignmentEligibilityResult.SessionCancelled => "sessionCancelled",
            AssignmentEligibilityResult.SessionCompleted => "sessionCompleted",
            AssignmentEligibilityResult.AssessorNotCertified => "assessorNotCertified",
            AssignmentEligibilityResult.AssessorNotQualified => "assessorNotQualified",
            AssignmentEligibilityResult.AlreadyAssigned when participation.CurrentAssessorId == command.AssessorId => null,
            AssignmentEligibilityResult.AlreadyAssigned => "assignmentAlreadyExists",
            _ => "missingSourceData"
        };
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

    private static AssignmentAuditLog CreateAuditLog(Assignment assignment)
    {
        return new AssignmentAuditLog
        {
            AssignmentId = assignment.Id,
            Action = AssignmentAction.Created,
            PerformedBy = assignment.AssignedBy,
            PerformedAt = assignment.StartedAt
        };
    }

    private static OutboxMessage CreateOutboxMessage(Assignment assignment, CandidateContext participation, long revision)
    {
        var data = new AssignmentStateChanged(
            assignment.ParticipationId, participation.StudentId, participation.SessionId,
            assignment.Id, assignment.AssessorId, true, revision);

        var envelope = new EventEnvelope<AssignmentStateChanged>(
            Guid.NewGuid(), nameof(AssignmentStateChanged), 1, assignment.StartedAt, "assignment-service", data);

        return new OutboxMessage
        {
            EventId = envelope.EventId,
            ParticipationId = assignment.ParticipationId,
            Revision = revision,
            EventType = envelope.EventType,
            Payload = EventJson.Serialize(envelope),
            CreatedAt = assignment.StartedAt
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

    private async Task<AssignmentWriteResult> GetConflictResultAsync(CreateAssignmentCommand command, CancellationToken cancellationToken)
    {
        context.ChangeTracker.Clear();

        await using var transaction = await context.Database.BeginTransactionAsync(cancellationToken);

        var participation = await candidateQueries.GetContextAsync(command.DomainId, command.ParticipationId, cancellationToken);

        var errorCode = participation is null ? "resourceNotFound" : "revisionConflict";

        return await GetCurrentResultAsync(command.ParticipationId, participation, "failed", errorCode, cancellationToken);
    }
}