using AssessorAssignment.Contracts.Incoming;

namespace SimulationData;

public static class QualificationData
{
    public static IReadOnlyList<AssessorQualificationUpserted> All { get; } =
        AssessmentData.All.SelectMany((assessment, index) =>
            AssessorData.All.Skip((index / 3) * 5).Take(5)
                .Select((assessor, position) =>
                    new AssessorQualificationUpserted(
                        assessor.AssessorId,
                        assessment.AssessmentId,
                        position != 3 && (position != 2 || index % 3 != 0)
                    )))
            .ToArray();
}
