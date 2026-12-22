using System.Text.Json.Serialization;

namespace AssessorAssignment.Api.Requests;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record TerminateAssignmentItem
{
    public required Guid ParticipationId { get; init; }
    public required Guid ExpectedActiveAssignmentId { get; init; }

    public required long ExpectedRevision { get; init; }

    public required string Reason { get; init; }
}