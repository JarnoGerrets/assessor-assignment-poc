using AssessorAssignment.Infrastructure.Persistence;

namespace AssessorAssignment.Infrastructure.Messaging;

// Recovery is independent of the topic that supplied the parent dependency.
public sealed class SourceEventDispatcher(StudentProjection students, AssessorProjection assessors)
{
    public static readonly string[] EventTypes = [.. StudentProjection.EventTypes, .. AssessorProjection.EventTypes];

    public static IncomingSourceEvent Parse(string json) =>
        AssessorProjection.EventTypes.Contains(SourceEventReader.EventType(json))
            ? AssessorProjection.Parse(json) : StudentProjection.Parse(json);

    public Task<string?> ApplyAsync(IncomingSourceEvent incoming, CancellationToken ct) =>
        AssessorProjection.EventTypes.Contains(incoming.EventType)
            ? assessors.ApplyAsync(incoming, ct) : students.ApplyAsync(incoming, ct);
}
