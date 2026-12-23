using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Domain.Models;
using AssessorAssignment.Domain.Services;
using AssessorAssignment.Infrastructure.Assignments.Models;
using AssessorAssignment.Infrastructure.Queries.Models;

namespace AssessorAssignment.Infrastructure.Assignments;

public sealed class AssignmentValidator(AssignmentEligibilityService eligibility)
{
    public string? ValidateParticipation(ParticipationFacts facts)
    {
        if (facts.Student is null)
            return "missingSourceData";

        return ErrorCode(eligibility.ValidateParticipation(
            facts.EnrollmentStatus == EnrollmentState.Enrolled, Status(facts.SessionStatus)));
    }

    internal string? ValidateSource(ParticipationFacts facts, QualificationFacts? candidate, bool terminating)
    {
        if (facts.Student is null || !Enum.IsDefined(facts.EnrollmentStatus) || !Enum.IsDefined(facts.SessionStatus))
            return "missingSourceData";

        if (terminating)
            return null;

        if (candidate is null)
            return "assessorNotFound";

        return ErrorCode(eligibility.Validate(new AssignmentEligibilityContext
        {
            IsEnrolled = facts.EnrollmentStatus == EnrollmentState.Enrolled,
            SessionStatus = Status(facts.SessionStatus),
            IsCertified = candidate.IsCertified,
            IsQualifiedForAssessment = candidate.IsQualified == true,
            HasActiveAssignment = false
        }));
    }

    // Preserve public error precedence, including conflicts before candidate rejection.
    internal static string? ValidateLocal(AssignmentCommand command, CandidateContext current, string? sourceError)
    {
        if (sourceError == "missingSourceData")
            return sourceError;

        if (current.Revision != command.ExpectedRevision)
            return "revisionConflict";

        if (command is CreateAssignmentCommand create)
            return current.ActiveAssignmentId.HasValue && current.CurrentAssessorId != create.AssessorId
                ? "assignmentAlreadyExists" : sourceError;

        var (expected, reason) = command switch
        {
            ReplaceAssignmentCommand replace => (replace.ExpectedActiveAssignmentId, replace.Reason),
            TerminateAssignmentCommand terminate => (terminate.ExpectedActiveAssignmentId, terminate.Reason),
            _ => throw new ArgumentOutOfRangeException(nameof(command))
        };

        if (!current.ActiveAssignmentId.HasValue)
            return "noActiveAssignment";
        if (current.ActiveAssignmentId != expected)
            return "revisionConflict";
        if (string.IsNullOrWhiteSpace(reason))
            return "missingTerminationReason";
        if (command is ReplaceAssignmentCommand change && current.CurrentAssessorId == change.ReplacementAssessorId)
            return "invalidReplacementCandidate";

        return sourceError;
    }

    private static SessionStatus Status(SessionState state) => state switch
    {
        SessionState.Scheduled => SessionStatus.Scheduled,
        SessionState.Completed => SessionStatus.Completed,
        SessionState.Cancelled => SessionStatus.Cancelled,
        _ => SessionStatus.Unknown
    };

    private static string? ErrorCode(AssignmentEligibilityResult result) => result switch
    {
        AssignmentEligibilityResult.Eligible => null,
        AssignmentEligibilityResult.NotEnrolled => "participationNotEnrolled",
        AssignmentEligibilityResult.SessionCancelled => "sessionCancelled",
        AssignmentEligibilityResult.SessionCompleted => "sessionCompleted",
        AssignmentEligibilityResult.AssessorNotCertified => "assessorNotCertified",
        AssignmentEligibilityResult.AssessorNotQualified => "assessorNotQualified",
        _ => "missingSourceData"
    };
}
