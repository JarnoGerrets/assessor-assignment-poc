using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Domain.Models;

namespace AssessorAssignment.Domain.Services
{
    public sealed class AssignmentEligibilityService
    {
        public AssignmentEligibilityResult Validate(AssignmentEligibilityContext? context, bool allowCompletedSessions = false)
        {
            if (context is null)
                return AssignmentEligibilityResult.MissingData;

            if (!context.IsEnrolled)
                return AssignmentEligibilityResult.NotEnrolled;

            if (context.SessionStatus == SessionStatus.Cancelled)
                return AssignmentEligibilityResult.SessionCancelled;

            if (context.SessionStatus == SessionStatus.Completed && !allowCompletedSessions)
                return AssignmentEligibilityResult.SessionCompleted;

            if (context.SessionStatus is not (SessionStatus.Scheduled or SessionStatus.Completed))
                return AssignmentEligibilityResult.MissingData;

            if (!context.IsCertified)
                return AssignmentEligibilityResult.AssessorNotCertified;

            if (!context.IsQualifiedForAssessment)
                return AssignmentEligibilityResult.AssessorNotQualified;

            if (context.HasActiveAssignment)
                return AssignmentEligibilityResult.AlreadyAssigned;

            return AssignmentEligibilityResult.Eligible;
        }
    }
}
