using AssessorAssignment.Api.Mappers;
using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Queries;
using AssessorAssignment.Infrastructure.Queries.Models;

namespace AssessorAssignment.Tests.Infrastructure;

public sealed class AssignmentValidatorTests
{
    private static readonly ParticipationFacts Enrolled = new(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(),
        new StudentProfile("S1", "Test", "Student"), Guid.NewGuid(), Guid.NewGuid(),
        SessionState.Scheduled, EnrollmentState.Enrolled, false);

    private static readonly QualificationFacts Qualified = new(Enrolled.DomainId,
        new QualificationKey(Guid.NewGuid(), Enrolled.AssessmentId), true, true);

    [Theory]
    [InlineData(EnrollmentState.Enrolled, SessionState.Scheduled, true, null, null)]
    [InlineData(EnrollmentState.Enrolled, SessionState.Completed, true, "sessionCompleted", null)]
    [InlineData(EnrollmentState.Enrolled, SessionState.Cancelled, true, "sessionCancelled", null)]
    [InlineData(EnrollmentState.Withdrawn, SessionState.Scheduled, true, "participationNotEnrolled", null)]
    [InlineData(EnrollmentState.Withdrawn, SessionState.Completed, true, "participationNotEnrolled", null)]
    [InlineData(EnrollmentState.Enrolled, SessionState.Scheduled, false, "missingSourceData", "missingSourceData")]
    [InlineData((EnrollmentState)99, SessionState.Scheduled, true, "missingSourceData", "missingSourceData")]
    [InlineData(EnrollmentState.Enrolled, (SessionState)99, true, "missingSourceData", "missingSourceData")]
    public void Roster_actions_and_source_checks_agree_for_a_qualified_alternative(
        EnrollmentState enrollment, SessionState status, bool hasStudent, string? changeError, string? terminationError)
    {
        var facts = Enrolled with
        {
            EnrollmentStatus = enrollment,
            SessionStatus = status,
            Student = hasStudent ? Enrolled.Student : null
        };
        var open = new ParticipationOverview
        {
            StudentNumber = facts.Student?.StudentNumber,
            EnrollmentStatus = enrollment,
            HasEligibleCandidate = true
        };
        var active = open with { AssignmentId = Guid.NewGuid() };

        Assert.Equal(changeError, AssignmentValidator.ValidateSource(facts, Qualified, terminating: false));
        Assert.Equal(terminationError, AssignmentValidator.ValidateSource(facts, null, terminating: true));
        string[] initial = changeError is null ? ["assign"] : [];
        string[] changes = changeError is null ? ["replace", "correct", "terminate"] :
            terminationError is null ? ["terminate"] : [];
        Assert.Equal(initial, ParticipationMapper.GetAvailableActions(open, status));
        Assert.Equal(changes, ParticipationMapper.GetAvailableActions(active, status));
    }

    [Theory]
    [InlineData(true, true, null)]
    [InlineData(true, false, "assessorNotQualified")]
    [InlineData(true, null, "assessorNotQualified")]
    [InlineData(false, false, "assessorNotCertified")]
    public void Candidate_filter_and_write_check_require_the_same_evidence(
        bool certified, bool? qualified, string? error)
    {
        var assessor = new AssessorFacts(Enrolled.DomainId, Qualified.Key.AssessorId, "A1", "Test", "Assessor", certified);
        var candidate = new CandidateFacts(assessor, Enrolled.AssessmentId, qualified);
        var selected = Qualified with { IsCertified = certified, IsQualified = qualified };
        var open = new ParticipationOverview
        {
            StudentNumber = Enrolled.Student!.StudentNumber,
            EnrollmentStatus = Enrolled.EnrollmentStatus,
            HasEligibleCandidate = CandidateQueries.IsEligible(candidate)
        };

        Assert.Equal(error, AssignmentValidator.ValidateSource(Enrolled, selected, terminating: false));
        string[] initial = error is null ? ["assign"] : [];
        string[] changes = error is null ? ["replace", "correct", "terminate"] : ["terminate"];
        var active = open with { AssignmentId = Guid.NewGuid() };
        Assert.Equal(initial, ParticipationMapper.GetAvailableActions(open, Enrolled.SessionStatus));
        Assert.Equal(changes, ParticipationMapper.GetAvailableActions(active, Enrolled.SessionStatus));
    }

    [Fact]
    public void Missing_assessor_precedes_withdrawal_but_incomplete_student_data_takes_priority()
    {
        var withdrawn = Enrolled with { EnrollmentStatus = EnrollmentState.Withdrawn };
        Assert.Equal("participationNotEnrolled", AssignmentValidator.ValidateParticipation(withdrawn));
        Assert.Equal("assessorNotFound", AssignmentValidator.ValidateSource(withdrawn, null, terminating: false));
        Assert.Equal("missingSourceData", AssignmentValidator.ValidateSource(
            withdrawn with { Student = null }, null, terminating: false));
    }

    [Fact]
    public void Candidate_lookup_treats_unknown_enrollment_as_not_enrolled_while_writes_require_known_states()
    {
        var unknown = Enrolled with { EnrollmentStatus = (EnrollmentState)99 };
        Assert.Equal("participationNotEnrolled", AssignmentValidator.ValidateParticipation(unknown));
        Assert.Equal("missingSourceData", AssignmentValidator.ValidateSource(unknown, Qualified, terminating: false));
        Assert.Equal("missingSourceData", AssignmentValidator.ValidateParticipation(
            Enrolled with { SessionStatus = (SessionState)99 }));
    }
}
