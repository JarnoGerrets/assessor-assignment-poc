using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Domain.Services;
using AssessorAssignment.Infrastructure.Assignments.Models;
using AssessorAssignment.Infrastructure.Queries.Models;
using AssessorAssignment.Infrastructure.Sources;

namespace AssessorAssignment.Infrastructure.Assignments;

public static class AssignmentValidator
{
    internal static void EnsureConsistentSession(ParticipationFacts[] rows, Guid assessmentId, SessionState status)
    {
        if (rows.Any(row => row.AssessmentId != assessmentId || row.SessionStatus != status))
            throw new SourceException(SourceFailure.InconsistentData);
    }

    public static bool HasRequiredData(bool hasStudent, EnrollmentState enrollment, SessionState status) =>
        hasStudent && Enum.IsDefined(enrollment) && Enum.IsDefined(status);

    public static string? ValidateParticipation(ParticipationFacts facts) =>
        ValidateParticipation(facts.Student is not null, facts.EnrollmentStatus, facts.SessionStatus);

    public static string? ValidateParticipation(bool hasStudent, EnrollmentState enrollment, SessionState status) =>
        hasStudent
            ? ErrorCode(AssignmentEligibilityService.ValidateParticipation(enrollment == EnrollmentState.Enrolled, Status(status)))
            : "missingSourceData";

    internal static string? ValidateSource(ParticipationFacts facts, QualificationFacts? candidate, bool terminating)
    {
        if (!HasRequiredData(facts.Student is not null, facts.EnrollmentStatus, facts.SessionStatus))
            return "missingSourceData";

        if (terminating)
            return null;

        if (candidate is null)
            return "assessorNotFound";

        return ValidateParticipation(facts) ??
            ErrorCode(AssignmentEligibilityService.ValidateAssessor(candidate.IsCertified, candidate.IsQualified));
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
