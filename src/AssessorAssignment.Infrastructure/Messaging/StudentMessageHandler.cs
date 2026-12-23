using AssessorAssignment.Contracts.Incoming;
using AssessorAssignment.Infrastructure.Assignments;
using static AssessorAssignment.Infrastructure.Messaging.SourceEventReader;

namespace AssessorAssignment.Infrastructure.Messaging;

public sealed class StudentMessageHandler(AssignmentRevalidation revalidation, ScreenChanges? changes = null)
    : SourceMessageHandler(revalidation, changes)
{
    protected override IncomingSourceEvent Parse(string json) => EventType(json) switch
    {
        nameof(DomainUpserted) => Read<DomainUpserted>(json, x =>
        { Id(x.DomainId); Text(x.Name); }, "domainId", "name"),
        nameof(StudentUpserted) => Read<StudentUpserted>(json, x =>
        { Id(x.StudentId); Text(x.StudentNumber); Text(x.FirstName); Text(x.LastName); },
            "studentId", "studentNumber", "firstName", "lastName"),
        nameof(AssessmentUpserted) => Read<AssessmentUpserted>(json, x =>
        { Id(x.AssessmentId); Id(x.DomainId); Text(x.Code); Text(x.Name); },
            "assessmentId", "domainId", "code", "name"),
        nameof(AssessmentSessionUpserted) => Read<AssessmentSessionUpserted>(json, x =>
        { Id(x.SessionId); Id(x.AssessmentId); Require(Enum.IsDefined(x.Type) && Enum.IsDefined(x.Status), "Invalid session enum."); },
            "sessionId", "assessmentId", "type", "status"),
        nameof(ParticipationUpserted) => Read<ParticipationUpserted>(json, x =>
        { Id(x.ParticipationId); Id(x.StudentId); Id(x.SessionId); Require(Enum.IsDefined(x.Status), "Invalid enrollment status."); },
            "participationId", "studentId", "sessionId", "status", "isResit"),
        _ => throw new InvalidSourceEventException("Unsupported event type.")
    };
}
