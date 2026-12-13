using AssessorAssignment.Contracts.Incoming;

namespace SimulationData;

public static class DomainData
{
    public static IReadOnlyList<DomainUpserted> All { get; } =
    [
        new(Identifiers.Create("domain-01"), "Technology"),
        new(Identifiers.Create("domain-02"), "Business"),
        new(Identifiers.Create("domain-03"), "Healthcare"),
        new(Identifiers.Create("domain-04"), "Education"),
        new(Identifiers.Create("domain-05"), "Social Sciences")
    ];
}
