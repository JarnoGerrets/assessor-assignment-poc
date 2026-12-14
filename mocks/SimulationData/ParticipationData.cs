using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Contracts.Incoming;

namespace SimulationData;

public static class ParticipationData
{
    public static IReadOnlyList<ParticipationUpserted> All { get; } =
        AssessmentSessionData.All.SelectMany((session, sessionIndex) =>
        {
            // These groups are only a fixture-generation convenience.
            // They do not represent student ownership by a domain.
            var assessmentIndex = sessionIndex / 2;
            var group = assessmentIndex / 3;
            var primary = StudentData.All.Skip(group * 50).Take(50).ToArray();
            var other = StudentData.All.Skip(((group + 1) % 5) * 50).Take(50).ToArray();
            var laterSession = sessionIndex % 2 == 1;

            // Later sessions contain both first attempts and resits.
            // Resitting students have an earlier enrolled participation.
            var students = laterSession
                ? primary.Skip(1).Take(3).Concat(primary.Skip(29).Take(6))
                    .Append(other[2]).ToArray()
                : primary.Take(29).Append(other[1]).ToArray();

            return students.Select((student, index) =>
                new ParticipationUpserted(
                    Identifiers.Create($"participation-{session.SessionId}-{student.StudentId}"),
                    student.StudentId,
                    session.SessionId,
                    index == (laterSession ? 9 : 0)
                        ? EnrollmentStatus.Withdrawn
                        : EnrollmentStatus.Enrolled,
                    laterSession && index < 3
                ));
        }).ToArray();
}
