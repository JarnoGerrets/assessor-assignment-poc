using AssessorAssignment.Contracts.Incoming;

namespace SimulationData;

public static class QualificationData
{
    public static IReadOnlyList<AssessorQualificationUpserted> All { get; } =
        AssessmentData.All
            .SelectMany((assessment, index) =>
            {
                var domainIndex = index / 3;

                return AssessorData.All
                    .Skip(domainIndex * 5)
                    .Take(5)
                    .Select((assessor, position) =>
                        new AssessorQualificationUpserted(
                            Identifiers.Create(
                                $"qualification-{assessor.AssessorId}-{assessment.AssessmentId}"
                            ),
                            assessor.AssessorId,
                            assessment.AssessmentId,
                            new DateTimeOffset(
                                2026, 9, 1, 0, 0, 0, TimeSpan.Zero
                            ),
                            position == 3
                                ? new DateTimeOffset(
                                    2026, 12, 1, 0, 0, 0, TimeSpan.Zero
                                  )
                                : new DateTimeOffset(
                                    2027, 9, 1, 0, 0, 0, TimeSpan.Zero
                                  ),
                            position != 2 || index % 3 != 0
                        )
                    );
            })
            .ToArray();
}
