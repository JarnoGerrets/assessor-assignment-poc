using System.Text.Json;
using System.Text.Json.Serialization;

namespace AssessorAssignment.Contracts.Sources;

public static class SourceHttp
{
    public static void Configure(JsonSerializerOptions options)
    {
        options.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
        options.PropertyNameCaseInsensitive = false;
        options.RespectNullableAnnotations = true;
        options.RespectRequiredConstructorParameters = true;
        options.AllowDuplicateProperties = false;
        options.NumberHandling = JsonNumberHandling.Strict;
        options.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow;
        options.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase, allowIntegerValues: false));
    }
}

public sealed record SourceError(string Code);

public sealed record LookupRequest<TKey>(TKey[] Keys);

// Every distinct input key must occur exactly once, either as a result or as not found.
public sealed record LookupResponse<TKey, TItem>(TItem[] Items, TKey[] NotFound);
