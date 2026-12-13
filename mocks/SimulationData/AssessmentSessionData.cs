using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Contracts.Incoming;

namespace SimulationData;

public static class AssessmentSessionData
{
    public static IReadOnlyList<AssessmentSessionUpserted> All { get; } =
        AssessmentData.All
            .SelectMany((assessment, index) =>
            {
                var type = index % 3 == 2
                    ? AssessmentType.Submission
                    : AssessmentType.Scheduled;

                var date = new DateTimeOffset(
                    2026, 12, 14, 9, 0, 0, TimeSpan.Zero
                ).AddDays(index);

                return Enumerable.Range(1, 2)
                    .Select(attempt =>
                    {
                        var sessionDate = date.AddDays(
                            (attempt - 1) * 28
                        );

                        return new AssessmentSessionUpserted(
                            Identifiers.Create(
                                $"session-{index + 1:D3}-{attempt}"
                            ),
                            assessment.AssessmentId,
                            type,
                            AssessmentSessionStatus.Scheduled,
                            type == AssessmentType.Scheduled
                                ? sessionDate
                                : null,
                            type == AssessmentType.Submission
                                ? sessionDate
                                : null,
                            attempt == 2
                        );
                    });
            })
            .ToArray();
}
