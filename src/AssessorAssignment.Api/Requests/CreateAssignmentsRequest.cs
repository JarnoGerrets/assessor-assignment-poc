using System.Text.Json.Serialization;

namespace AssessorAssignment.Api.Requests;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CreateAssignmentsRequest
{
    public required IReadOnlyList<CreateAssignmentItem> Items { get; init; }
}