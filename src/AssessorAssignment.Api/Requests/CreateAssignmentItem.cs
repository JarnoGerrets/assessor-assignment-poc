using System.Text.Json.Serialization;

namespace AssessorAssignment.Api.Requests;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CreateAssignmentItem
{
    public required Guid ParticipationId { get; init; }
    public required Guid AssessorId { get; init; }
    public required long ExpectedRevision { get; init; }
}