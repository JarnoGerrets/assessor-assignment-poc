using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Domain.Models;
using AssessorAssignment.Domain.Services;
using AssessorAssignment.Infrastructure.Assignments.Models;
using AssessorAssignment.Infrastructure.Queries;
using AssessorAssignment.Infrastructure.Queries.Models;

namespace AssessorAssignment.Infrastructure.Assignments;

public sealed class AssignmentValidator(CandidateQueries candidateQueries, AssignmentEligibilityService eligibilityService)
{
    public async Task<string?> ValidateAsync(AssignmentCommand command, CandidateContext? participation, CancellationToken cancellationToken)
    {
        if (participation is null)
            return "resourceNotFound";

        if (!participation.StudentExists || !Enum.IsDefined(participation.EnrollmentStatus))
            return "missingSourceData";

        if (!Enum.IsDefined(participation.SessionStatus))
            return "missingSourceData";

        if (participation.Revision != command.ExpectedRevision)
            return "revisionConflict";

        return command switch
        {
            CreateAssignmentCommand create => await ValidateCreateAsync(create, participation, cancellationToken),
            ReplaceAssignmentCommand replace => await ValidateReplaceAsync(replace, participation, cancellationToken),
            TerminateAssignmentCommand terminate => ValidateTerminate(terminate, participation),
            _ => throw new ArgumentOutOfRangeException(nameof(command))
        };
    }

    private async Task<string?> ValidateCreateAsync(CreateAssignmentCommand command, CandidateContext participation, CancellationToken cancellationToken)
    {
        if (participation.ActiveAssignmentId.HasValue && participation.CurrentAssessorId != command.AssessorId)
            return "assignmentAlreadyExists";

        return await ValidateCandidateAsync(command.AssessorId, participation, cancellationToken);
    }

    private async Task<string?> ValidateReplaceAsync(ReplaceAssignmentCommand command, CandidateContext participation, CancellationToken cancellationToken)
    {
        var error = ValidateActiveAssignment(participation, command.ExpectedActiveAssignmentId, command.Reason);

        if (error is not null)
            return error;

        if (participation.CurrentAssessorId == command.ReplacementAssessorId)
            return "invalidReplacementCandidate";

        return await ValidateCandidateAsync(command.ReplacementAssessorId, participation, cancellationToken);
    }

    private static string? ValidateTerminate(TerminateAssignmentCommand command, CandidateContext participation)
    {
        return ValidateActiveAssignment(participation, command.ExpectedActiveAssignmentId, command.Reason);
    }

    private static string? ValidateActiveAssignment(CandidateContext participation, Guid expectedAssignmentId, string reason)
    {
        if (!participation.ActiveAssignmentId.HasValue)
            return "noActiveAssignment";

        if (participation.ActiveAssignmentId != expectedAssignmentId)
            return "revisionConflict";

        if (string.IsNullOrWhiteSpace(reason))
            return "missingTerminationReason";

        return null;
    }

    private async Task<string?> ValidateCandidateAsync(Guid assessorId, CandidateContext participation, CancellationToken cancellationToken)
    {
        var candidate = await candidateQueries.GetEligibilityAsync(participation.AssessmentId, assessorId, cancellationToken);

        if (candidate is null)
            return "assessorNotFound";

        var sessionStatus = participation.SessionStatus switch
        {
            AssessmentSessionStatus.Scheduled => SessionStatus.Scheduled,
            AssessmentSessionStatus.Completed => SessionStatus.Completed,
            AssessmentSessionStatus.Cancelled => SessionStatus.Cancelled,
            _ => SessionStatus.Unknown
        };

        var context = new AssignmentEligibilityContext
        {
            IsEnrolled = participation.EnrollmentStatus == EnrollmentStatus.Enrolled,
            SessionStatus = sessionStatus,
            IsCertified = candidate.IsCertified,
            IsQualifiedForAssessment = candidate.IsQualifiedForAssessment,
            HasActiveAssignment = false
        };

        var result = eligibilityService.Validate(context);

        return result switch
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
}