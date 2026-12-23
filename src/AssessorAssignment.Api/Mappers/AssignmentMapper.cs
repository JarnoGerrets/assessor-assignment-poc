using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Requests;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Infrastructure.Assignments.Models;
using AssessorAssignment.Contracts.Sources;

namespace AssessorAssignment.Api.Mappers;

public static class AssignmentMapper
{
    public static CreateAssignmentCommand MapCommand(CreateAssignmentItem item, DemoUser user)
    {
        return new CreateAssignmentCommand
        {
            ParticipationId = item.ParticipationId,
            AssessorId = item.AssessorId,
            ExpectedRevision = item.ExpectedRevision,
            DomainId = user.Domain.DomainId,
            UserId = user.UserId
        };
    }

    public static ReplaceAssignmentCommand MapCommand(ReplaceAssignmentItem item, DemoUser user)
    {
        return new ReplaceAssignmentCommand
        {
            ParticipationId = item.ParticipationId,
            ReplacementAssessorId = item.ReplacementAssessorId,
            ExpectedActiveAssignmentId = item.ExpectedActiveAssignmentId,
            ExpectedRevision = item.ExpectedRevision,
            IsCorrection = item.Kind == "correct",
            Reason = item.Reason,
            DomainId = user.Domain.DomainId,
            UserId = user.UserId
        };
    }

    public static TerminateAssignmentCommand MapCommand(TerminateAssignmentItem item, DemoUser user)
    {
        return new TerminateAssignmentCommand
        {
            ParticipationId = item.ParticipationId,
            ExpectedActiveAssignmentId = item.ExpectedActiveAssignmentId,
            ExpectedRevision = item.ExpectedRevision,
            Reason = item.Reason,
            DomainId = user.Domain.DomainId,
            UserId = user.UserId
        };
    }

    public static RowResult MapRow(int rowIndex, AssignmentWriteResult result, StudentRef? student,
        TransferMapper transfers, DateTimeOffset now)
    {
        return new RowResult
        {
            RowIndex = rowIndex,
            ParticipationId = result.ParticipationId,
            Student = result.Revision.HasValue ? student : null,

            Status = result.Status,
            ErrorCode = result.ErrorCode,
            Message = GetMessage(result),

            AssignmentId = result.AssignmentId,
            CurrentRevision = result.Revision,

            Transfer = result.Revision.HasValue
                ? transfers.Map(result.ParticipationId, result.Revision.Value, result.Transfer, now)
                : null
        };
    }

    public static CommandResult MapResult(Guid requestId, IReadOnlyList<RowResult> results)
    {
        return new CommandResult
        {
            RequestId = requestId,
            Results = results,
            Summary = new ResultSummary
            {
                TotalSubmitted = results.Count,
                ProcessedCount = results.Count(x => x.Status == "processed"),
                UnchangedCount = results.Count(x => x.Status == "unchanged"),
                SkippedCount = results.Count(x => x.Status == "skipped"),
                FailedCount = results.Count(x => x.Status == "failed")
            }
        };
    }

    private static string GetMessage(AssignmentWriteResult result)
    {
        return result.Status switch
        {
            "processed" => "Assignment change registered.",
            "unchanged" => "Assignment already registered.",
            "skipped" => "Duplicate participation skipped.",
            _ => GetErrorMessage(result.ErrorCode)
        };
    }

    private static string GetErrorMessage(string? errorCode)
    {
        return errorCode switch
        {
            "resourceNotFound" => "Resource not found.",
            "missingSourceData" => "Required source data is missing.",
            "temporaryWriteConflict" => "Concurrent processing prevented the change. Retry this participation.",
            "revisionConflict" => "The participation has changed. Refresh and try again.",
            "assignmentAlreadyExists" => "An active assignment already exists.",
            "participationNotEnrolled" => "The student is no longer enrolled.",
            "sessionCancelled" => "The session has been cancelled.",
            "sessionCompleted" => "The session has already been completed.",
            "assessorNotFound" => "The assessor is unavailable.",
            "assessorNotCertified" => "The assessor is no longer certified.",
            "assessorNotQualified" => "The assessor is not qualified for this assessment.",
            "noActiveAssignment" => "There is no active assignment.",
            "invalidReplacementCandidate" => "Select a different assessor.",
            "missingTerminationReason" => "A reason is required.",
            _ => "The assignment could not be registered."
        };
    }

    public static StudentRef? MapStudent(ParticipationFacts? participation)
    {
        if (participation?.Student is not { } student)
            return null;

        var displayName = $"{student.FirstName} {student.LastName}".Trim();

        return new StudentRef(participation.StudentId, student.StudentNumber, displayName);
    }
}
