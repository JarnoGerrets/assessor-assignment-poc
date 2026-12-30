using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Sources;

namespace AssessorAssignment.Tests.Infrastructure;

public sealed class AssignmentPreparationTests
{
    private static readonly ParticipationFacts First = new(
        Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), new StudentProfile("S1", "Test", "Student"),
        Guid.NewGuid(), Guid.NewGuid(), SessionState.Scheduled, EnrollmentState.Enrolled, false);

    private static readonly ParticipationFacts Second = First with
    {
        ParticipationId = Guid.NewGuid(), StudentId = Guid.NewGuid(), Student = null,
        EnrollmentStatus = EnrollmentState.Withdrawn, IsResit = true
    };

    [Fact]
    public void Empty_lookup_and_different_participant_facts_are_valid_for_the_batch()
    {
        AssignmentPreparation.EnsureSingleSession([]);
        AssignmentPreparation.EnsureSingleSession([First, Second]);
    }

    [Fact]
    public void Different_sessions_take_precedence_over_contradictory_source_facts()
    {
        var conflicting = Second with { SessionStatus = SessionState.Completed };
        var other = First with { ParticipationId = Guid.NewGuid(), SessionId = Guid.NewGuid() };
        Assert.Throws<MultipleSessionsException>(() =>
            AssignmentPreparation.EnsureSingleSession([First, conflicting, other]));
    }

    [Fact]
    public void Contradictory_assessment_or_status_in_one_session_is_a_source_error()
    {
        foreach (var conflicting in new[]
        {
            Second with { SessionStatus = SessionState.Cancelled },
            Second with { AssessmentId = Guid.NewGuid() }
        })
        {
            var error = Assert.Throws<SourceException>(() =>
                AssignmentPreparation.EnsureSingleSession([First, conflicting]));
            Assert.Equal(SourceFailure.InconsistentData, error.Failure);
        }
    }
}
