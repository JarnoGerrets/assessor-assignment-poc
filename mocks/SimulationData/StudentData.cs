using AssessorAssignment.Contracts.Incoming;

namespace SimulationData;

public static class StudentData
{
    public static IReadOnlyList<StudentUpserted> All { get; } =
        Enumerable.Range(1, 250)
            .Select(i => new StudentUpserted(
                Identifiers.Create($"student-{i:D3}"),
                $"STU-{i:D4}",
                "Student",
                $"{i:D3}",
                DomainData.All[(i - 1) / 50].DomainId
            ))
            .ToArray();
}
