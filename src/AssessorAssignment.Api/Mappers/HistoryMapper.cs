using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using AssessorAssignment.Infrastructure.Queries.Models;

namespace AssessorAssignment.Api.Mappers;

public static class HistoryMapper
{
    public static HistoryResponse Map(AssignmentHistory history)
    {
        return new HistoryResponse
        {
            ParticipationId = history.Participation.ParticipationId,
            Student = AssignmentMapper.MapStudent(history.Participation),
            Revision = history.Revision,

            Assignments = history.Assignments
                .Select(x => MapAssignment(x.Assignment, x.Assessor))
                .ToList(),

            Audit = history.Audit
                .Select(MapAuditEntry)
                .ToList()
        };
    }

    private static AssignmentResponse MapAssignment(Assignment assignment, AssessorFacts? assessor)
    {
        return new AssignmentResponse
        {
            AssignmentId = assignment.Id,
            ParticipationId = assignment.ParticipationId,

            Assessor = MapAssessor(assessor),

            StartedAt = assignment.StartedAt,
            AssignedBy = ParticipationMapper.MapActor(assignment.AssignedBy),

            EndedAt = assignment.EndedAt,
            EndReason = assignment.EndReason,

            EndedBy = assignment.EndedBy is null
                ? null
                : ParticipationMapper.MapActor(assignment.EndedBy)
        };
    }

    private static AssessorRef MapAssessor(AssessorFacts? assessor)
    {
        if (assessor is null)
            return new AssessorRef(null, null, "Beoordelaar niet meer beschikbaar");

        var displayName = $"{assessor.FirstName} {assessor.LastName}".Trim();

        return new AssessorRef(assessor.AssessorId, assessor.EmployeeNumber, displayName);
    }

    private static AuditEntryResponse MapAuditEntry(AssignmentAuditLog entry)
    {
        return new AuditEntryResponse
        {
            AuditId = entry.Id,
            AssignmentId = entry.AssignmentId,

            Action = MapAction(entry.Action),
            Actor = ParticipationMapper.MapActor(entry.PerformedBy),

            OccurredAt = entry.PerformedAt,
            Reason = entry.Reason,
            SourceEventId = entry.SourceEventId
        };
    }

    private static string MapAction(AssignmentAction action)
    {
        return action switch
        {
            AssignmentAction.Created => "created",
            AssignmentAction.Replaced => "replaced",
            AssignmentAction.Corrected => "corrected",
            AssignmentAction.Terminated => "terminated",
            _ => throw new ArgumentOutOfRangeException(nameof(action))
        };
    }
}