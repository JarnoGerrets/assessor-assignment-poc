using AssessorAssignment.Contracts.Incoming;

namespace SimulationData;

public static class AssessmentData
{
    private static readonly string[] Names =
    [
        "Java Programming",
        "Database Design",
        "Software Architecture",
        "Financial Management",
        "Business Analysis",
        "Project Management",
        "Clinical Practice",
        "Human Anatomy",
        "Healthcare Ethics",
        "Teaching Methods",
        "Learning Psychology",
        "Curriculum Design",
        "Social Research",
        "Communication",
        "Professional Practice"
    ];

    public static IReadOnlyList<AssessmentUpserted> All { get; } =
        Enumerable.Range(1, 15)
            .Select(i => new AssessmentUpserted(
                Identifiers.Create($"assessment-{i:D3}"),
                DomainData.All[(i - 1) / 3].DomainId,
                $"ASM-{i:D3}",
                Names[i - 1]
            ))
            .ToArray();
}
