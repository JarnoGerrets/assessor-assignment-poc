using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Contracts.Incoming;

namespace SimulationData;

public static class ParticipationData
{
    public static IReadOnlyList<ParticipationUpserted> All { get; } =
        AssessmentSessionData.All
            .SelectMany(session =>
            {
                var assessment = AssessmentData.All.Single(
                    a => a.AssessmentId == session.AssessmentId
                );

                return StudentData.All
                    .Where(s => s.DomainId == assessment.DomainId)
                    .Take(session.IsResit ? 10 : 30)
                    .Select((student, index) =>
                        new ParticipationUpserted(
                            Identifiers.Create(
                                $"participation-{session.SessionId}-{student.StudentId}"
                            ),
                            student.StudentId,
                            session.SessionId,
                            index == 0
                                ? EnrollmentStatus.Withdrawn
                                : EnrollmentStatus.Enrolled
                        )
                    );
            })
            .ToArray();
}
