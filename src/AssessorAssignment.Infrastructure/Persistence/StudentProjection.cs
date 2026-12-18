using AssessorAssignment.Contracts.Incoming;
using AssessorAssignment.Infrastructure.Messaging;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;
using static AssessorAssignment.Infrastructure.Messaging.SourceEventReader;

namespace AssessorAssignment.Infrastructure.Persistence;

public sealed class StudentProjection(AssignmentDbContext db)
{
    public static readonly string[] EventTypes = [nameof(DomainUpserted), nameof(StudentUpserted),
        nameof(AssessmentUpserted), nameof(AssessmentSessionUpserted), nameof(ParticipationUpserted)];

    public static IncomingSourceEvent Parse(string json) => EventType(json) switch
    {
        nameof(DomainUpserted) => Read<DomainUpserted>(json, x =>
        { Id(x.DomainId); Text(x.Name); return x.DomainId; }, "domainId", "name"),
        nameof(StudentUpserted) => Read<StudentUpserted>(json, x =>
        { Id(x.StudentId); Text(x.StudentNumber); Text(x.FirstName); Text(x.LastName); return x.StudentId; },
            "studentId", "studentNumber", "firstName", "lastName"),
        nameof(AssessmentUpserted) => Read<AssessmentUpserted>(json, x =>
        { Id(x.AssessmentId); Id(x.DomainId); Text(x.Code); Text(x.Name); return x.AssessmentId; },
            "assessmentId", "domainId", "code", "name"),
        nameof(AssessmentSessionUpserted) => Read<AssessmentSessionUpserted>(json, x =>
        { Id(x.SessionId); Id(x.AssessmentId); Require(Enum.IsDefined(x.Type) && Enum.IsDefined(x.Status), "Invalid session enum."); return x.SessionId; },
            "sessionId", "assessmentId", "type", "status"),
        nameof(ParticipationUpserted) => Read<ParticipationUpserted>(json, x =>
        { Id(x.ParticipationId); Id(x.StudentId); Id(x.SessionId); Require(Enum.IsDefined(x.Status), "Invalid enrollment status."); return x.ParticipationId; },
            "participationId", "studentId", "sessionId", "status", "isResit"),
        _ => throw new InvalidSourceEventException("Unsupported event type.")
    };

    // Returns a recoverable reason before changing tracked entities.
    public async Task<string?> ApplyAsync(IncomingSourceEvent incoming, CancellationToken ct)
    {
        switch (incoming.Data)
        {
            case DomainUpserted x:
                var domain = await db.EducationalDomains.FindAsync([x.DomainId], ct);
                if (domain is null) db.EducationalDomains.Add(domain = new() { DomainId = x.DomainId, Name = x.Name });
                domain.Name = x.Name;
                break;
            case StudentUpserted x:
                Require(!await db.Students.AnyAsync(s => s.StudentNumber == x.StudentNumber && s.StudentId != x.StudentId, ct),
                    "Student number belongs to another student.");
                var student = await db.Students.FindAsync([x.StudentId], ct);
                if (student is null) db.Students.Add(student = new() { StudentId = x.StudentId, StudentNumber = x.StudentNumber, FirstName = x.FirstName, LastName = x.LastName });
                student.StudentNumber = x.StudentNumber; student.FirstName = x.FirstName; student.LastName = x.LastName;
                break;
            case AssessmentUpserted x:
                if (!await db.EducationalDomains.AnyAsync(d => d.DomainId == x.DomainId, ct)) return $"Missing domain {x.DomainId}";
                var assessment = await db.Assessments.FindAsync([x.AssessmentId], ct);
                if (assessment is null) db.Assessments.Add(assessment = new() { AssessmentId = x.AssessmentId, Code = x.Code, Name = x.Name });
                assessment.DomainId = x.DomainId; assessment.Code = x.Code; assessment.Name = x.Name;
                break;
            case AssessmentSessionUpserted x:
                if (!await db.Assessments.AnyAsync(a => a.AssessmentId == x.AssessmentId, ct)) return $"Missing assessment {x.AssessmentId}";
                var session = await db.AssessmentSessions.FindAsync([x.SessionId], ct);
                if (session is null) db.AssessmentSessions.Add(session = new() { SessionId = x.SessionId });
                session.AssessmentId = x.AssessmentId; session.Type = x.Type; session.Status = x.Status;
                session.StartsAt = x.StartsAt; session.Deadline = x.Deadline;
                break;
            case ParticipationUpserted x:
                if (!await db.Students.AnyAsync(s => s.StudentId == x.StudentId, ct)) return $"Missing student {x.StudentId}";
                if (!await db.AssessmentSessions.AnyAsync(s => s.SessionId == x.SessionId, ct)) return $"Missing session {x.SessionId}";
                var participation = await db.Participations.FindAsync([x.ParticipationId], ct);
                if (participation is null) db.Participations.Add(participation = new() { ParticipationId = x.ParticipationId });
                participation.StudentId = x.StudentId; participation.SessionId = x.SessionId;
                participation.Status = x.Status; participation.IsResit = x.IsResit;
                break;
            default: throw new InvalidSourceEventException("Unsupported payload.");
        }
        // #41 extension point: after successful mapping, before SaveChanges/commit, record
        // durable revalidation work here in this transaction. No revalidation runs today.
        // Persistence currently uses the transport enums directly; no enum conversion needed.
        return null;
    }

    private static void Id(Guid id) => Require(id != Guid.Empty, "Missing source identifier.");
    private static void Text(string value) => Require(!string.IsNullOrWhiteSpace(value), "Missing mandatory source text.");
}
