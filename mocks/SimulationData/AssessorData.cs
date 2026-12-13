using AssessorAssignment.Contracts.Incoming;

namespace SimulationData;

public static class AssessorData
{
    public static IReadOnlyList<AssessorUpserted> All { get; } =
        Enumerable.Range(1, 25)
            .Select(i => new AssessorUpserted(
                Identifiers.Create($"assessor-{i:D3}"),
                $"EMP-{i:D4}",
                "Assessor",
                $"{i:D3}",
                i % 5 != 0
            ))
            .ToArray();
}
