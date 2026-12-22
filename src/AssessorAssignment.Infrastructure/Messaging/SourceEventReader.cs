using System.Text.Json;
using AssessorAssignment.Contracts.Common;

namespace AssessorAssignment.Infrastructure.Messaging;

public sealed class InvalidSourceEventException(string reason) : Exception(reason);

public sealed record IncomingSourceEvent(Guid EventId, object Data);

// Shared envelope/schema handling; listeners supply their own payload validation and mapping.
public static class SourceEventReader
{
    public static string EventType(string json)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            return Property(document.RootElement, "eventType").GetString()
                ?? throw new InvalidSourceEventException("Missing event type.");
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException)
        {
            throw new InvalidSourceEventException("Invalid JSON envelope.");
        }
    }

    public static IncomingSourceEvent Read<T>(string json, Action<T> validate, params string[] requiredFields)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            var data = Property(document.RootElement, "data");
            foreach (var field in requiredFields)
                _ = Property(data, field);
            var envelope = EventJson.Deserialize<T>(json);
            Require(envelope.EventId != Guid.Empty, "Missing event ID.");
            Require(envelope.EventType == typeof(T).Name, "Unsupported event type.");
            Require(envelope.SchemaVersion == 1, "Unsupported schema version.");
            Require(envelope.OccurredAt != default, "Missing occurrence timestamp.");
            Require(!string.IsNullOrWhiteSpace(envelope.Source), "Missing source.");
            Require(envelope.Data is not null, "Missing payload.");
            validate(envelope.Data!);
            return new(envelope.EventId, envelope.Data!);
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException)
        {
            throw new InvalidSourceEventException("Invalid envelope or payload fields.");
        }
    }

    private static JsonElement Property(JsonElement value, string name)
    {
        if (value.ValueKind == JsonValueKind.Object)
            foreach (var property in value.EnumerateObject())
                if (string.Equals(property.Name, name, StringComparison.OrdinalIgnoreCase))
                    return property.Value;
        throw new InvalidSourceEventException($"Missing mandatory field: {name}.");
    }

    public static void Id(Guid id) => Require(id != Guid.Empty, "Missing source identifier.");
    public static void Text(string value) => Require(!string.IsNullOrWhiteSpace(value), "Missing mandatory source text.");

    public static void Require(bool condition, string reason)
    {
        if (!condition) throw new InvalidSourceEventException(reason);
    }
}
