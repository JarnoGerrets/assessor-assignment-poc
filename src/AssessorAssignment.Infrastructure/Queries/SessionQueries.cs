using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Queries.Models;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Infrastructure.Queries;

public sealed class SessionQueries(AssignmentDbContext context)
{
    public async Task<List<SessionOverview>> GetSessionsAsync(Guid domainId, CancellationToken cancellationToken)
    {
        var enrolled = context.Participations
            .Where(x => x.Status == EnrollmentStatus.Enrolled);

        var activeAssignments = context.Assignments
            .Where(x => x.EndedAt == null);

        var query =
            from session in DomainScope.Sessions(context, domainId)
            join assessment in context.Assessments
                on session.AssessmentId equals assessment.AssessmentId
            join domain in context.EducationalDomains
                on assessment.DomainId equals domain.DomainId
            select new SessionOverview
            {
                SessionId = session.SessionId,

                AssessmentId = assessment.AssessmentId,
                AssessmentCode = assessment.Code,
                AssessmentName = assessment.Name,

                DomainId = domain.DomainId,
                DomainName = domain.Name,

                Type = session.Type,
                Status = session.Status,

                StartsAt = session.StartsAt,
                Deadline = session.Deadline,

                EnrolledParticipantCount = enrolled.Count(p =>
                    p.SessionId == session.SessionId),

                ValidAssignmentCount = enrolled.Count(p =>
                    p.SessionId == session.SessionId &&
                    activeAssignments.Any(a =>
                        a.ParticipationId == p.ParticipationId &&
                        context.Assessors.Any(b =>
                            b.AssessorId == a.AssessorId &&
                            b.IsCertified) &&
                        context.AssessorQualifications.Any(q =>
                            q.AssessorId == a.AssessorId &&
                            q.AssessmentId == assessment.AssessmentId &&
                            q.IsQualified))),

                HasIncompleteAssignments = enrolled.Any(p =>
                    p.SessionId == session.SessionId &&
                    activeAssignments.Any(a =>
                        a.ParticipationId == p.ParticipationId &&
                        (!context.Assessors.Any(b =>
                            b.AssessorId == a.AssessorId) ||
                         !context.AssessorQualifications.Any(q =>
                            q.AssessorId == a.AssessorId &&
                            q.AssessmentId == assessment.AssessmentId))))
            };

        return await query.ToListAsync(cancellationToken);
    }
}