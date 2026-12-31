using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Queries.Models;
using System.Text.Json;

namespace AssessorAssignment.Api.Mappers;

public static class ParticipationMapper
{
    public static ParticipationResponse Map(ParticipationOverview participation, IReadOnlyList<string> availableActions, TransferResponse transfer)
    {
        return new ParticipationResponse
        {
            ParticipationId = participation.ParticipationId,
            StudentId = participation.StudentId,
            SessionId = participation.SessionId,

            Student = MapStudent(participation),

            EnrollmentStatus = JsonNamingPolicy.CamelCase.ConvertName(participation.EnrollmentStatus.ToString()),
            IsResit = participation.IsResit,

            ActiveAssignment = MapAssignment(participation),

            Revision = participation.Revision,
            AssignmentValidity = GetAssignmentValidity(participation),
            AvailableActions = transfer.RetryAllowed ? [.. availableActions, "retryTransfer"] : availableActions,
            Transfer = transfer
        };
    }

    private static StudentRef? MapStudent(ParticipationOverview participation)
    {
        if (participation.StudentNumber is null)
            return null;

        var displayName = $"{participation.StudentFirstName} {participation.StudentLastName}".Trim();

        return new StudentRef(participation.StudentId, participation.StudentNumber, displayName);
    }

    private static AssignmentResponse? MapAssignment(ParticipationOverview participation)
    {
        if (participation.AssignmentId is null)
            return null;

        if (participation.AssessorId is null ||
            participation.StartedAt is null || participation.AssignedBy is null)
            throw new InvalidOperationException("Active assignment data is incomplete.");

        var assessor = participation.EmployeeNumber is null
            ? new AssessorRef(null, null, "Beoordelaar niet meer beschikbaar")
            : new AssessorRef(participation.AssessorId.Value, participation.EmployeeNumber,
                $"{participation.AssessorFirstName} {participation.AssessorLastName}".Trim());

        return new AssignmentResponse
        {
            AssignmentId = participation.AssignmentId.Value,
            ParticipationId = participation.ParticipationId,

            Assessor = assessor,

            StartedAt = participation.StartedAt.Value,
            AssignedBy = MapActor(participation.AssignedBy)
        };
    }

    public static ActorResponse MapActor(string actor)
    {
        if (Guid.TryParse(actor, out var userId))
        {
            var user = DemoUserDirectory.FindActor(userId);

            if (user is not null)
                return new ActorResponse("demoUser", user.UserId, user.DisplayName);
        }

        return new ActorResponse("system", null, actor);
    }

    private static string GetAssignmentValidity(ParticipationOverview participation)
    {
        if (participation.StudentNumber is null)
            return "unavailable";

        if (participation.AssignmentId is null)
            return "notAssigned";

        if (participation.EnrollmentStatus != EnrollmentState.Enrolled)
            return "invalid";

        if (participation.IsCertified is null || participation.IsQualified is null)
            return "unavailable";

        return participation.IsCertified.Value && participation.IsQualified.Value
            ? "valid"
            : "invalid";
    }

    public static IReadOnlyList<string> GetAvailableActions(ParticipationOverview participation, SessionState status)
    {
        var actions = new List<string>();

        var canAssign = participation.EnrollmentStatus == EnrollmentState.Enrolled
            && participation.StudentNumber is not null
            && status == SessionState.Scheduled
            && participation.HasEligibleCandidate;

        if (participation.AssignmentId is null)
        {
            if (canAssign)
                actions.Add("assign");

            return actions;
        }

        if (canAssign)
        {
            actions.Add("replace");
            actions.Add("correct");
        }

        if (participation.StudentNumber is not null &&
            Enum.IsDefined(participation.EnrollmentStatus) && Enum.IsDefined(status))
            actions.Add("terminate");

        return actions;
    }
}
