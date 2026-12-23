using AssessorAssignment.Contracts.Incoming;
using AssessorAssignment.Infrastructure.Assignments;
using static AssessorAssignment.Infrastructure.Messaging.SourceEventReader;

namespace AssessorAssignment.Infrastructure.Messaging;

public sealed class AssessorMessageHandler(AssignmentRevalidation revalidation, ScreenChanges? changes = null)
    : SourceMessageHandler(revalidation, changes)
{
    protected override IncomingSourceEvent Parse(string json) => EventType(json) switch
    {
        nameof(AssessorUpserted) => Read<AssessorUpserted>(json, x =>
        {
            Id(x.AssessorId); Text(x.EmployeeNumber); Text(x.FirstName); Text(x.LastName);
        }, "assessorId", "employeeNumber", "firstName", "lastName", "isCertified"),
        nameof(AssessorQualificationUpserted) => Read<AssessorQualificationUpserted>(json, x =>
        {
            Id(x.AssessorId); Id(x.AssessmentId);
        }, "assessorId", "assessmentId", "isQualified"),
        _ => throw new InvalidSourceEventException("Unsupported event type.")
    };
}
