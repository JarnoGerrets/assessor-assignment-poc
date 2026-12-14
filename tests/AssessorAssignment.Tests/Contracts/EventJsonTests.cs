using System.Text.Json;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Contracts.Incoming;
using AssessorAssignment.Contracts.Outgoing;
using AssessorAssignment.Contracts.Feedback;
using Xunit;

namespace AssessorAssignment.Tests.Contracts;

public class EventJsonTests
{
    private static EventEnvelope<T> CreateEnvelope<T>(T data) =>
        new(Guid.NewGuid(), typeof(T).Name, 1, DateTimeOffset.UtcNow, "TestPublisher", data);

    [Fact]
    public void StudentEvent_RoundTrip_PreservesAllValues()
    {
        var original = CreateEnvelope(new StudentUpserted(Guid.NewGuid(), "STU-001", "Test", "Student"));
        Assert.Equal(original, EventJson.Deserialize<StudentUpserted>(EventJson.Serialize(original)));
    }

    [Fact]
    public void Serialization_UsesCamelCase()
    {
        using var doc = JsonDocument.Parse(EventJson.Serialize(CreateEnvelope(new DomainUpserted(Guid.NewGuid(), "Engineering"))));
        Assert.True(doc.RootElement.TryGetProperty("eventId", out _));
        Assert.True(doc.RootElement.GetProperty("data").TryGetProperty("domainId", out _));
    }

    [Fact]
    public void EnrollmentStatus_IsSerializedAsString()
    {
        var original = CreateEnvelope(new ParticipationUpserted(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), EnrollmentStatus.Withdrawn, true));
        using var doc = JsonDocument.Parse(EventJson.Serialize(original));
        Assert.Equal("withdrawn", doc.RootElement.GetProperty("data").GetProperty("status").GetString());
        Assert.True(doc.RootElement.GetProperty("data").GetProperty("isResit").GetBoolean());
        Assert.Equal(original, EventJson.Deserialize<ParticipationUpserted>(EventJson.Serialize(original)));
    }

    [Fact]
    public void TerminatedAssignment_PreservesNullValues()
    {
        var original = CreateEnvelope(new AssignmentStateChanged(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), null, null, false, 2));
        var result = EventJson.Deserialize<AssignmentStateChanged>(EventJson.Serialize(original));
        Assert.Null(result.Data.ActiveAssignmentId);
        Assert.Null(result.Data.AssessorId);
        Assert.False(result.Data.AssignmentRequirementMet);
        Assert.Equal(2L, result.Data.Revision);
        Assert.Equal(original, result);
    }

    [Fact]
    public void ProcessingFeedback_RoundTrip_PreservesOriginalEventId()
    {
        var original = CreateEnvelope(new AssignmentProcessingResult(Guid.NewGuid(), Guid.NewGuid(), 1, "AssessmentConsumer", ProcessingStatus.Failed, DateTimeOffset.UtcNow, "PROCESSING_FAILED", "Simulated processing failure"));
        Assert.Equal(original, EventJson.Deserialize<AssignmentProcessingResult>(EventJson.Serialize(original)));
    }

    [Fact]
    public void InvalidJson_ThrowsJsonException() =>
        Assert.Throws<JsonException>(() => EventJson.Deserialize<StudentUpserted>("invalid-json"));

    [Fact]
    public void NullEnvelope_ThrowsJsonException() =>
        Assert.Throws<JsonException>(() => EventJson.Deserialize<StudentUpserted>("null"));

    [Fact]
    public void QualificationEvent_RoundTrip_SupportsRevocation()
    {
        var original = CreateEnvelope(new AssessorQualificationUpserted(Guid.NewGuid(), Guid.NewGuid(), false));
        Assert.Equal(original, EventJson.Deserialize<AssessorQualificationUpserted>(EventJson.Serialize(original)));
    }

    [Fact]
    public void CompletedSession_RoundTrip_PreservesStatus()
    {
        var original = CreateEnvelope(new AssessmentSessionUpserted(Guid.NewGuid(), Guid.NewGuid(), AssessmentType.Scheduled, AssessmentSessionStatus.Completed, DateTimeOffset.UtcNow, null));
        using var doc = JsonDocument.Parse(EventJson.Serialize(original));
        Assert.Equal("completed", doc.RootElement.GetProperty("data").GetProperty("status").GetString());
        Assert.Equal(original, EventJson.Deserialize<AssessmentSessionUpserted>(EventJson.Serialize(original)));
    }
}
