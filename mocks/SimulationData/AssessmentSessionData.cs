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

                // Fixed demonstration dates, not a production calendar.
                var date = new DateTimeOffset(
                    2026, 12, 14, 9, 0, 0, TimeSpan.Zero
                ).AddDays(index == 0 ? -7 : index);

                return Enumerable.Range(1, 2).Select(occurrence =>
                {
                    var sessionDate = date.AddDays((occurrence - 1) * 28);
                    return new AssessmentSessionUpserted(
                        Identifiers.Create($"session-{index + 1:D3}-{occurrence}"),
                        assessment.AssessmentId,
                        type,
                        index == 0 && occurrence == 1
                            ? AssessmentSessionStatus.Completed
                            : AssessmentSessionStatus.Scheduled,
                        type == AssessmentType.Scheduled ? sessionDate : null,
                        type == AssessmentType.Submission ? sessionDate : null
                    );
                });
            })
            .ToArray();
}
