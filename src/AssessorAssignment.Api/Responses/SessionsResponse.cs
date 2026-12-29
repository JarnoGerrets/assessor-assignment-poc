using System.Text.Json.Serialization;

namespace AssessorAssignment.Api.Responses;

public sealed record SessionsResponse(IReadOnlyList<SessionResponse> Items, int TotalCount, DateTimeOffset AsOf)
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateOnly? DemoReferenceDate { get; init; }
}
