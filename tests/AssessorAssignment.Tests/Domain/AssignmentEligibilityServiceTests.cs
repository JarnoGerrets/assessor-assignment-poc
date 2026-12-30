using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Domain.Services;

namespace AssessorAssignment.Tests.Domain;

public sealed class AssignmentEligibilityServiceTests
{
    [Theory]
    [InlineData(true, SessionStatus.Scheduled, AssignmentEligibilityResult.Eligible)]
    [InlineData(true, SessionStatus.Unknown, AssignmentEligibilityResult.MissingData)]
    [InlineData(true, SessionStatus.Cancelled, AssignmentEligibilityResult.SessionCancelled)]
    [InlineData(true, SessionStatus.Completed, AssignmentEligibilityResult.SessionCompleted)]
    [InlineData(false, SessionStatus.Scheduled, AssignmentEligibilityResult.NotEnrolled)]
    [InlineData(false, SessionStatus.Completed, AssignmentEligibilityResult.NotEnrolled)]
    public void Participation_requires_enrollment_then_a_scheduled_session(
        bool enrolled, SessionStatus status, AssignmentEligibilityResult expected)
    {
        Assert.Equal(expected, AssignmentEligibilityService.ValidateParticipation(enrolled, status));
    }

    [Theory]
    [InlineData(true, true, AssignmentEligibilityResult.Eligible)]
    [InlineData(true, false, AssignmentEligibilityResult.AssessorNotQualified)]
    [InlineData(true, null, AssignmentEligibilityResult.AssessorNotQualified)]
    [InlineData(false, true, AssignmentEligibilityResult.AssessorNotCertified)]
    [InlineData(false, false, AssignmentEligibilityResult.AssessorNotCertified)]
    [InlineData(false, null, AssignmentEligibilityResult.AssessorNotCertified)]
    public void Candidate_requires_positive_evidence_but_incumbent_can_be_unknown(
        bool certified, bool? qualified, AssignmentEligibilityResult candidate)
    {
        Assert.Equal(candidate, AssignmentEligibilityService.ValidateAssessor(certified, qualified));
        var incumbent = qualified is null ? AssignmentEligibilityResult.MissingData : candidate;
        Assert.Equal(incumbent, AssignmentEligibilityService.ValidateIncumbent(certified, qualified));
    }

    [Fact]
    public void Missing_incumbent_profile_cannot_establish_validity()
    {
        Assert.Equal(AssignmentEligibilityResult.MissingData, AssignmentEligibilityService.ValidateIncumbent(null, null));
    }
}
