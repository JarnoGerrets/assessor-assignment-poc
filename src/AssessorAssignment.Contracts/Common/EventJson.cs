using System.Text.Json;
using System.Text.Json.Serialization;

namespace AssessorAssignment.Contracts.Common;

public static class EventJson
{
    private static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        Converters =
        {
            new JsonStringEnumConverter(
                JsonNamingPolicy.CamelCase,
                allowIntegerValues: false)
        }
    };

    public static string Serialize<T>(EventEnvelope<T> envelope)
    {
        return JsonSerializer.Serialize(envelope, Options);
    }

    public static EventEnvelope<T> Deserialize<T>(string json)
    {
        return JsonSerializer.Deserialize<EventEnvelope<T>>(
            json, Options)
            ?? throw new JsonException(
                "Unable to deserialize event envelope.");
    }
}
