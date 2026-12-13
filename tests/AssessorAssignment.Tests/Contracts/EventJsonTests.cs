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
    private static EventEnvelope<T> CreateEnvelope<T>(T data)
    {
        return new EventEnvelope<T>(
            Guid.NewGuid(),
            typeof(T).Name,
            1,
            DateTimeOffset.UtcNow,
            "TestPublisher",
            data
        );
    }

    [Fact]
    public void StudentEvent_RoundTrip_PreservesAllValues()
    {
        var original = CreateEnvelope(
            new StudentUpserted(
                Guid.NewGuid(),
                "STU-001",
                "Test",
                "Student",
                Guid.NewGuid()
            )
        );

        var json = EventJson.Serialize(original);
        var result = EventJson.Deserialize<StudentUpserted>(json);

        Assert.Equal(original, result);
    }

    [Fact]
    public void Serialization_UsesCamelCase()
    {
        var envelope = CreateEnvelope(
            new DomainUpserted(Guid.NewGuid(), "Engineering")
        );

        var json = EventJson.Serialize(envelope);

        using var document = JsonDocument.Parse(json);

        Assert.True(
            document.RootElement.TryGetProperty("eventId", out _)
        );

        Assert.True(
            document.RootElement
                .GetProperty("data")
                .TryGetProperty("domainId", out _)
        );
    }

    [Fact]
    public void EnrollmentStatus_IsSerializedAsString()
    {
        var envelope = CreateEnvelope(
            new ParticipationUpserted(
                Guid.NewGuid(),
                Guid.NewGuid(),
                Guid.NewGuid(),
                EnrollmentStatus.Withdrawn
            )
        );

        var json = EventJson.Serialize(envelope);

        using var document = JsonDocument.Parse(json);

        Assert.Equal(
            "withdrawn",
            document.RootElement
                .GetProperty("data")
                .GetProperty("status")
                .GetString()
        );
    }

    [Fact]
    public void TerminatedAssignment_PreservesNullValues()
    {
        var original = CreateEnvelope(
            new AssignmentStateChanged(
                Guid.NewGuid(),
                Guid.NewGuid(),
                Guid.NewGuid(),
                null,
                null,
                false,
                2
            )
        );

        var json = EventJson.Serialize(original);
        var result =
            EventJson.Deserialize<AssignmentStateChanged>(json);

        Assert.Null(result.Data.ActiveAssignmentId);
        Assert.Null(result.Data.AssessorId);
        Assert.False(result.Data.AssignmentRequirementMet);
        Assert.Equal(2L, result.Data.Revision);
        Assert.Equal(original, result);
    }

    [Fact]
    public void ProcessingFeedback_RoundTrip_PreservesOriginalEventId()
    {
        var original = CreateEnvelope(
            new AssignmentProcessingResult(
                Guid.NewGuid(),
                Guid.NewGuid(),
                1,
                "AssessmentConsumer",
                ProcessingStatus.Failed,
                DateTimeOffset.UtcNow,
                "PROCESSING_FAILED",
                "Simulated processing failure"
            )
        );

        var json = EventJson.Serialize(original);
        var result =
            EventJson.Deserialize<AssignmentProcessingResult>(json);

        Assert.Equal(original, result);
    }

    [Fact]
    public void InvalidJson_ThrowsJsonException()
    {
        Assert.Throws<JsonException>(() =>
            EventJson.Deserialize<StudentUpserted>("invalid-json")
        );
    }

    [Fact]
    public void NullEnvelope_ThrowsJsonException()
    {
        Assert.Throws<JsonException>(() =>
            EventJson.Deserialize<StudentUpserted>("null")
        );
    }
}
