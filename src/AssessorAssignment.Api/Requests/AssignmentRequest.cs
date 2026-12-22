using System.Text.Json.Serialization;

namespace AssessorAssignment.Api.Requests;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AssignmentRequest<T>
{
    public required IReadOnlyList<T> Items { get; init; }
}