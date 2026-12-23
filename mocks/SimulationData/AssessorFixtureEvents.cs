using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Incoming;

namespace SimulationData;

// Immutable initial fixture only. Live mutations use fresh IDs and timestamps.
public static class AssessorFixtureEvents
{
    public static readonly DateTimeOffset OccurredAt = new(2026, 1, 1, 0, 0, 0, TimeSpan.Zero);

    public static EventEnvelope<T> Create<T>(T record)
    {
        var key = record switch
        {
            AssessorUpserted x => $"{x.AssessorId:D}",
            AssessorQualificationUpserted x => $"{x.AssessorId:D}:{x.AssessmentId:D}",
            _ => throw new ArgumentException("Unsupported assessor fixture type.", nameof(record))
        };
        return new(Identifiers.Create($"assessor-fixture:v1:{typeof(T).Name}:{key}"),
            typeof(T).Name, 1, OccurredAt, "AssessorPublisher", record);
    }
}
