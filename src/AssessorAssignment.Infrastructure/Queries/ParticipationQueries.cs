using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using AssessorAssignment.Infrastructure.Queries.Models;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Infrastructure.Queries;

public sealed class ParticipationQueries(AssignmentDbContext context)
{
    public async Task<List<ParticipationOverview>> GetParticipationsAsync(Guid domainId, Guid sessionId, CancellationToken cancellationToken)
    {
        var activeAssignments = context.Assignments
            .Where(x => x.EndedAt == null);

        var query =
            from participation in DomainScope.Participations(context, domainId)
            where participation.SessionId == sessionId

            join session in context.AssessmentSessions
                on participation.SessionId equals session.SessionId

            join student in context.Students
                on participation.StudentId equals student.StudentId
                into students
            from student in students.DefaultIfEmpty()

            join assignment in activeAssignments
                on participation.ParticipationId equals assignment.ParticipationId
                into assignments
            from assignment in assignments.DefaultIfEmpty()

            join assessor in context.Assessors
                on assignment.AssessorId equals assessor.AssessorId
                into assessors
            from assessor in assessors.DefaultIfEmpty()

            join qualification in context.AssessorQualifications
                on new { assignment.AssessorId, session.AssessmentId }
                equals new { qualification.AssessorId, qualification.AssessmentId }
                into qualifications
            from qualification in qualifications.DefaultIfEmpty()

            join revision in context.AssignmentRevisions
                on participation.ParticipationId equals revision.ParticipationId
                into revisions
            from revision in revisions.DefaultIfEmpty()

            orderby student.StudentNumber, participation.ParticipationId

            select new ParticipationOverview
            {
                ParticipationId = participation.ParticipationId,
                SessionId = participation.SessionId,
                StudentId = participation.StudentId,

                StudentNumber = student.StudentNumber,
                StudentFirstName = student.FirstName,
                StudentLastName = student.LastName,

                EnrollmentStatus = participation.Status,
                IsResit = participation.IsResit,

                AssignmentId = assignment == null ? null : assignment.Id,
                AssessorId = assignment == null ? null : assignment.AssessorId,

                EmployeeNumber = assessor.EmployeeNumber,
                AssessorFirstName = assessor.FirstName,
                AssessorLastName = assessor.LastName,

                IsCertified = assessor == null ? null : assessor.IsCertified,
                IsQualified = qualification == null ? null : qualification.IsQualified,

                StartedAt = assignment == null ? null : assignment.StartedAt,
                AssignedBy = assignment.AssignedBy,

                Revision = revision == null ? 0 : revision.Revision,

                HasEligibleCandidate = context.AssessorQualifications.Any(q =>
                    q.AssessmentId == session.AssessmentId &&
                    q.IsQualified &&
                    (assignment == null || q.AssessorId != assignment.AssessorId) &&
                    context.Assessors.Any(a =>
                        a.AssessorId == q.AssessorId && a.IsCertified)),
            };

        return await query.ToListAsync(cancellationToken);
    }

    public async Task<List<OutboxMessage>> GetTransfersAsync(Guid domainId, Guid sessionId, CancellationToken cancellationToken)
    {
        var participations = DomainScope.Participations(context, domainId)
            .Where(x => x.SessionId == sessionId);

        var query =
            from message in context.OutboxMessages
            join participation in participations
                on message.ParticipationId equals participation.ParticipationId
            join revision in context.AssignmentRevisions
                on message.ParticipationId equals revision.ParticipationId
            where message.Revision == revision.Revision
            select message;

        return await query.AsNoTracking().ToListAsync(cancellationToken);
    }

    public async Task<Dictionary<Guid, (Guid SessionId, Student? Student)>> GetBatchParticipantsAsync(Guid domainId, Guid[] participationIds, CancellationToken cancellationToken)
    {
        var query =
            from participation in DomainScope.Participations(context, domainId)

            join student in context.Students
                on participation.StudentId equals student.StudentId
                into students
            from student in students.DefaultIfEmpty()

            where participationIds.Contains(participation.ParticipationId)

            select new
            {
                participation.ParticipationId,
                participation.SessionId,
                Student = student
            };

        return await query
            .AsNoTracking()
            .ToDictionaryAsync(x => x.ParticipationId, x => (x.SessionId, (Student?)x.Student), cancellationToken);
    }
}