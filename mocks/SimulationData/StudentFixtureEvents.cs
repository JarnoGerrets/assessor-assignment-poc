using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Incoming;

namespace SimulationData;

// Only the immutable initial fixture uses this metadata. Mutations need fresh IDs/times.
public static class StudentFixtureEvents
{
    public static readonly DateTimeOffset OccurredAt = new(2026, 1, 1, 0, 0, 0, TimeSpan.Zero);

    public static EventEnvelope<T> Create<T>(T record)
    {
        var id = record switch
        {
            DomainUpserted x => x.DomainId,
            StudentUpserted x => x.StudentId,
            AssessmentUpserted x => x.AssessmentId,
            AssessmentSessionUpserted x => x.SessionId,
            ParticipationUpserted x => x.ParticipationId,
            _ => throw new ArgumentException("Unsupported student fixture type.", nameof(record))
        };
        return new(Identifiers.Create($"student-fixture:v1:{typeof(T).Name}:{id:D}"),
            typeof(T).Name, 1, OccurredAt, "StudentPublisher", record);
    }
}
