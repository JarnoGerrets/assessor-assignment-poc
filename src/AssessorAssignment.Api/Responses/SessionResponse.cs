using AssessorAssignment.Api.Access;
using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Queries.Models;
using System.Text.Json;

namespace AssessorAssignment.Api.Responses;

public sealed record SessionResponse
{
    public Guid SessionId { get; init; }

    public required AssessmentRef Assessment { get; init; }
    public required DomainRef Domain { get; init; }

    public required string Type { get; init; }
    public required string Status { get; init; }

    public DateTimeOffset? StartsAt { get; init; }
    public DateTimeOffset? Deadline { get; init; }

    public required string SourceInformation { get; init; }

    public int? EnrolledParticipantCount { get; init; }
    public int? ValidAssignmentCount { get; init; }
    public int? MissingAssignmentCount { get; init; }

    public required string Readiness { get; init; }

    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string[]? AttentionReasons { get; init; }

    public static SessionResponse From(SessionOverview session)
    {
        var complete = HasCompleteSourceInformation(session);

        return new SessionResponse
        {
            SessionId = session.SessionId,

            Assessment = new AssessmentRef(session.AssessmentId, session.AssessmentCode, session.AssessmentName),
            Domain = new DomainRef(session.DomainId, session.DomainName),

            Type = JsonNamingPolicy.CamelCase.ConvertName(session.Type.ToString()),
            Status = JsonNamingPolicy.CamelCase.ConvertName(session.Status.ToString()),

            StartsAt = session.StartsAt,
            Deadline = session.Deadline,

            SourceInformation = complete ? "complete" : "incomplete",

            EnrolledParticipantCount = complete ? session.EnrolledParticipantCount : null,
            ValidAssignmentCount = complete ? session.ValidAssignmentCount : null,
            MissingAssignmentCount = complete ? session.EnrolledParticipantCount - session.ValidAssignmentCount : null,

            Readiness = complete ? GetReadiness(session) : "unavailable"
        };
    }

    private static bool HasCompleteSourceInformation(SessionOverview session)
    {
        if (session.HasIncompleteAssignments)
            return false;

        return session.Type switch
        {
            SessionType.Scheduled => session.StartsAt.HasValue && !session.Deadline.HasValue,
            SessionType.Submission => session.Deadline.HasValue && !session.StartsAt.HasValue,
            _ => false
        };
    }

    private static string GetReadiness(SessionOverview session)
    {
        if (session.EnrolledParticipantCount == 0)
            return "noParticipants";

        if (session.ValidAssignmentCount == 0)
            return "notAssigned";

        if (session.ValidAssignmentCount == session.EnrolledParticipantCount)
            return "fullyAssigned";

        return "partiallyAssigned";
    }
}
