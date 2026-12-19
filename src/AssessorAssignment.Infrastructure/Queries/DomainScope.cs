using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;

namespace AssessorAssignment.Infrastructure.Queries;

public static class DomainScope
{
    public static IQueryable<AssessmentSession> Sessions(AssignmentDbContext context, Guid domainId)
    {
        return from session in context.AssessmentSessions
               join assessment in context.Assessments
                   on session.AssessmentId equals assessment.AssessmentId
               join domain in context.EducationalDomains
                   on assessment.DomainId equals domain.DomainId
               where domain.DomainId == domainId
               select session;
    }

    public static IQueryable<Participation> Participations(AssignmentDbContext context, Guid domainId)
    {
        return from participation in context.Participations
               join session in Sessions(context, domainId)
                   on participation.SessionId equals session.SessionId
               select participation;
    }
}