using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Domain.Models;

namespace AssessorAssignment.Domain.Services;

public sealed class AssignmentEligibilityService
{
    public AssignmentEligibilityResult ValidateParticipation(bool isEnrolled, SessionStatus sessionStatus, bool allowCompletedSessions = false)
    {
        if (!isEnrolled)
            return AssignmentEligibilityResult.NotEnrolled;

        if (sessionStatus == SessionStatus.Cancelled)
            return AssignmentEligibilityResult.SessionCancelled;

        if (sessionStatus == SessionStatus.Completed && !allowCompletedSessions)
            return AssignmentEligibilityResult.SessionCompleted;

        if (sessionStatus is not (SessionStatus.Scheduled or SessionStatus.Completed))
            return AssignmentEligibilityResult.MissingData;

        return AssignmentEligibilityResult.Eligible;
    }

    public AssignmentEligibilityResult Validate(AssignmentEligibilityContext? context, bool allowCompletedSessions = false)
    {
        if (context is null)
            return AssignmentEligibilityResult.MissingData;

        var result = ValidateParticipation(context.IsEnrolled, context.SessionStatus, allowCompletedSessions);

        if (result != AssignmentEligibilityResult.Eligible)
            return result;

        if (!context.IsCertified)
            return AssignmentEligibilityResult.AssessorNotCertified;

        if (!context.IsQualifiedForAssessment)
            return AssignmentEligibilityResult.AssessorNotQualified;

        if (context.HasActiveAssignment)
            return AssignmentEligibilityResult.AlreadyAssigned;

        return AssignmentEligibilityResult.Eligible;
    }
}