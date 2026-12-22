using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Queries.Models;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Infrastructure.Queries;

public sealed class CandidateQueries(AssignmentDbContext context)
{
    public async Task<CandidateContext?> GetContextAsync(Guid domainId, Guid participationId, CancellationToken cancellationToken)
    {
        var activeAssignments = context.Assignments
            .Where(x => x.EndedAt == null);

        var query =
            from participation in DomainScope.Participations(context, domainId)
            where participation.ParticipationId == participationId

            join session in context.AssessmentSessions
                on participation.SessionId equals session.SessionId

            join assignment in activeAssignments
                on participation.ParticipationId equals assignment.ParticipationId
                into assignments
            from assignment in assignments.DefaultIfEmpty()

            join revision in context.AssignmentRevisions
                on participation.ParticipationId equals revision.ParticipationId
                into revisions
            from revision in revisions.DefaultIfEmpty()

            select new CandidateContext
            {
                ParticipationId = participation.ParticipationId,
                StudentId = participation.StudentId,
                SessionId = participation.SessionId,
                AssessmentId = session.AssessmentId,

                EnrollmentStatus = participation.Status,
                SessionStatus = session.Status,

                StudentExists = context.Students.Any(x => x.StudentId == participation.StudentId),

                ActiveAssignmentId = assignment == null ? null : assignment.Id,
                CurrentAssessorId = assignment == null ? null : assignment.AssessorId,

                Revision = revision == null ? 0 : revision.Revision
            };

        return await query.SingleOrDefaultAsync(cancellationToken);
    }

    public async Task<List<CandidateOverview>> GetCandidatesAsync(CandidateContext candidateContext, CancellationToken cancellationToken)
    {
        var query =
            from qualification in context.AssessorQualifications

            join assessor in context.Assessors
                on qualification.AssessorId equals assessor.AssessorId

            where qualification.AssessmentId == candidateContext.AssessmentId
                && qualification.IsQualified
                && assessor.IsCertified
                && assessor.AssessorId != candidateContext.CurrentAssessorId

            select new CandidateOverview
            {
                AssessorId = assessor.AssessorId,
                EmployeeNumber = assessor.EmployeeNumber,
                DisplayName = (assessor.FirstName + " " + assessor.LastName).Trim()
            };

        return await query
            .OrderBy(x => x.DisplayName)
            .ThenBy(x => x.AssessorId)
            .ToListAsync(cancellationToken);
    }

    public async Task<CandidateEligibility?> GetEligibilityAsync(Guid assessmentId, Guid assessorId, CancellationToken cancellationToken)
    {
        // The target assessment was resolved through the scoped participation.
        var visibleQualifications =
            from target in context.Assessments
            where target.AssessmentId == assessmentId
            join assessment in context.Assessments on target.DomainId equals assessment.DomainId
            join qualification in context.AssessorQualifications on assessment.AssessmentId equals qualification.AssessmentId
            where qualification.AssessorId == assessorId
            select qualification;

        return await context.Assessors
            .Where(a => a.AssessorId == assessorId && visibleQualifications.Any())
            .Select(a => new CandidateEligibility
            {
                IsCertified = a.IsCertified,
                IsQualifiedForAssessment = visibleQualifications.Any(q => q.AssessmentId == assessmentId && q.IsQualified)
            })
            .SingleOrDefaultAsync(cancellationToken);
    }
}
