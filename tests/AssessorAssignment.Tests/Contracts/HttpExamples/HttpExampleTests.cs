using System.Text.Json;
using System.Text.Json.Serialization;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Feedback;
using AssessorAssignment.Contracts.Incoming;
using SimulationData;

namespace AssessorAssignment.Tests.Contracts.HttpExamples;

public class HttpExampleTests
{
    private static readonly string Root = Path.Combine(AppContext.BaseDirectory, "HttpExamples");
    private static JsonDocument ReadManifest() => JsonDocument.Parse(File.ReadAllText(Path.Combine(Root, "scenarios.json")));
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true,
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase, allowIntegerValues: false) }
    };

    [Fact]
    public void EveryHttpBody_DeserializesAndSerializesWithStrictOptions()
    {
        var root = Root;
        using var manifest = ReadManifest();
        var types = new Dictionary<string, Type>
        {
            ["UsersResponse"] = typeof(UsersResponse), ["SessionsResponse"] = typeof(SessionsResponse),
            ["ParticipationsResponse"] = typeof(ParticipationsResponse), ["CandidatesResponse"] = typeof(CandidatesResponse),
            ["DetailsResponse"] = typeof(DetailsResponse), ["HistoryResponse"] = typeof(HistoryResponse),
            ["CreateAssignmentsRequest"] = typeof(CreateAssignmentsRequest), ["ReplaceAssignmentsRequest"] = typeof(ReplaceAssignmentsRequest),
            ["TerminateAssignmentsRequest"] = typeof(TerminateAssignmentsRequest), ["CommandResult"] = typeof(CommandResult),
            ["Transfer"] = typeof(Transfer), ["RetryTransferRequest"] = typeof(RetryTransferRequest),
            ["AssessorsResponse"] = typeof(AssessorsResponse), ["DashboardResponse"] = typeof(DashboardResponse),
            ["ErrorResponse"] = typeof(ErrorResponse)
        };
        var checkedFiles = new HashSet<string>();
        foreach (var exchange in manifest.RootElement.GetProperty("exchanges").EnumerateArray())
        {
            foreach (var direction in new[] { "request", "response" })
            {
                if (exchange.GetProperty(direction + "File").ValueKind == JsonValueKind.Null) continue;
                var file = exchange.GetProperty(direction + "File").GetString()!;
                var type = types[exchange.GetProperty(direction + "Type").GetString()!];
                var dto = JsonSerializer.Deserialize(File.ReadAllText(Path.Combine(root, file)), type, Options)
                    ?? throw new Exception("Null DTO: " + file);
                JsonSerializer.Serialize(dto, type, Options);
                checkedFiles.Add(file);
            }
        }
        Assert.Equal(
            Directory.GetFiles(Root, "*.json").Select(Path.GetFileName).Where(x => x != "scenarios.json").Order(),
            checkedFiles.Order());
    }

    [Fact]
    public void SourceFacts_UseExistingBrokerContractsAndDomainIdentities()
    {
        using var manifest = ReadManifest();
        var facts = manifest.RootElement.GetProperty("sourceFacts");
        var sourceTypes = new Dictionary<string, Type>
        {
            ["domains"] = typeof(DomainUpserted), ["students"] = typeof(StudentUpserted),
            ["assessments"] = typeof(AssessmentUpserted), ["sessions"] = typeof(AssessmentSessionUpserted),
            ["participations"] = typeof(ParticipationUpserted), ["assessors"] = typeof(AssessorUpserted),
            ["qualifications"] = typeof(AssessorQualificationUpserted)
        };
        int sourceCount = 0;
        foreach (var pair in sourceTypes)
            foreach (var source in facts.GetProperty(pair.Key).EnumerateArray())
            {
                _ = JsonSerializer.Deserialize(source.GetRawText(), pair.Value, Options) ?? throw new Exception("Null source DTO");
                sourceCount++;
            }
        var domains = JsonSerializer.Deserialize<DomainUpserted[]>(facts.GetProperty("domains").GetRawText(), Options)!;
        Assert.Equal(DomainData.All, domains);
        var mutation = manifest.RootElement.GetProperty("mutations").GetProperty("bulk").GetProperty("data");
        Assert.False(JsonSerializer.Deserialize<AssessorQualificationUpserted>(mutation.GetRawText(), Options)!.IsQualified);
        Assert.True(sourceCount > 0);
    }

    [Fact]
    public void StrictSerializer_RejectsMissingUnknownAndInvalidEnumMembers()
    {
        // Ensure these options actually reject missing required members, numeric/unknown enums and unknown DTO fields.
        int negativeChecks = 0;
        void Reject<T>(string text)
        {
            try { _ = JsonSerializer.Deserialize<T>(text, Options); }
            catch (JsonException) { negativeChecks++; return; }
            throw new Exception("Invalid DTO unexpectedly accepted: " + typeof(T).Name);
        }
        Reject<CreateAssignmentsRequest>("{}");
        Reject<CreateAssignmentsRequest>("{\"items\":[],\"actor\":\"client\"}");
        Reject<Actor>("{\"type\":1,\"userId\":null,\"displayName\":\"x\"}");
        Reject<Actor>("{\"type\":\"unknown\",\"userId\":null,\"displayName\":\"x\"}");
        Assert.Equal(4, negativeChecks);
        Assert.Throws<JsonException>(() => JsonSerializer.Deserialize<CreateAssignmentsRequest>("{\"items\":null}", Options));
    }

    [Fact]
    public void FeedbackSequence_UsesExistingEnvelopeAndFeedbackContracts()
    {
        using var manifest = ReadManifest();
        foreach (var step in manifest.RootElement.GetProperty("feedbackSequence").EnumerateArray())
        {
            if (!step.TryGetProperty("feedback", out var feedback)) continue;
            var envelope = JsonSerializer.Deserialize<EventEnvelope<AssignmentProcessingResult>>(feedback.GetRawText(), Options);
            Assert.NotNull(envelope);
            Assert.Equal("AssignmentProcessingResult", envelope.EventType);
            Assert.Equal(1, envelope.SchemaVersion);
            Assert.NotEqual(Guid.Empty, envelope.EventId);
            Assert.Equal("AssessmentConsumer", envelope.Data.Consumer);
        }
    }
}
