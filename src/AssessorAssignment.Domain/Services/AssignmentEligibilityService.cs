using AssessorAssignment.Domain.Enums;

namespace AssessorAssignment.Domain.Services;

public static class AssignmentEligibilityService
{
    public static AssignmentEligibilityResult ValidateParticipation(bool isEnrolled, SessionStatus sessionStatus)
    {
        if (!isEnrolled)
            return AssignmentEligibilityResult.NotEnrolled;

        return sessionStatus switch
        {
            SessionStatus.Scheduled => AssignmentEligibilityResult.Eligible,
            SessionStatus.Cancelled => AssignmentEligibilityResult.SessionCancelled,
            SessionStatus.Completed => AssignmentEligibilityResult.SessionCompleted,
            _ => AssignmentEligibilityResult.MissingData
        };
    }

    public static AssignmentEligibilityResult ValidateAssessor(bool isCertified, bool? isQualified)
    {
        if (!isCertified)
            return AssignmentEligibilityResult.AssessorNotCertified;

        return isQualified == true
            ? AssignmentEligibilityResult.Eligible
            : AssignmentEligibilityResult.AssessorNotQualified;
    }

    // Missing evidence excludes a candidate but cannot establish that an incumbent is invalid.
    public static AssignmentEligibilityResult ValidateIncumbent(bool? isCertified, bool? isQualified) =>
        isCertified is null || isQualified is null
            ? AssignmentEligibilityResult.MissingData
            : ValidateAssessor(isCertified.Value, isQualified);
}
