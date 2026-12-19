using System.Security.Cryptography;
using System.Text;
using AssessorAssignment.Contracts.Incoming;
using AssessorAssignment.Infrastructure.Messaging;
using Microsoft.EntityFrameworkCore;
using static AssessorAssignment.Infrastructure.Messaging.SourceEventReader;

namespace AssessorAssignment.Infrastructure.Persistence;

public sealed class AssessorProjection(AssignmentDbContext db)
{
    public static readonly string[] EventTypes = [nameof(AssessorUpserted), nameof(AssessorQualificationUpserted)];

    // Both parts are needed: each assessor can qualify for several assessments and vice versa.
    // The existing source-position schema stores a Guid; use a namespaced SHA-256 identity.
    public static Guid QualificationPositionId(Guid assessorId, Guid assessmentId) => new(
        SHA256.HashData(Encoding.UTF8.GetBytes($"assessor-qualification:v1:{assessorId:D}:{assessmentId:D}")).AsSpan(0, 16));

    public static IncomingSourceEvent Parse(string json) => EventType(json) switch
    {
        nameof(AssessorUpserted) => Read<AssessorUpserted>(json, x =>
        {
            Id(x.AssessorId); Text(x.EmployeeNumber); Text(x.FirstName); Text(x.LastName);
            return x.AssessorId;
        }, "assessorId", "employeeNumber", "firstName", "lastName", "isCertified"),
        nameof(AssessorQualificationUpserted) => Read<AssessorQualificationUpserted>(json, x =>
        {
            Id(x.AssessorId); Id(x.AssessmentId);
            return QualificationPositionId(x.AssessorId, x.AssessmentId);
        }, "assessorId", "assessmentId", "isQualified"),
        _ => throw new InvalidSourceEventException("Unsupported event type.")
    };

    public async Task<string?> ApplyAsync(IncomingSourceEvent incoming, CancellationToken ct)
    {
        switch (incoming.Data)
        {
            case AssessorUpserted x:
                Require(!await db.Assessors.AnyAsync(a => a.EmployeeNumber == x.EmployeeNumber && a.AssessorId != x.AssessorId, ct),
                    "Employee number belongs to another assessor.");
                var assessor = await db.Assessors.FindAsync([x.AssessorId], ct);
                if (assessor is null)
                    db.Assessors.Add(assessor = new() { AssessorId = x.AssessorId, EmployeeNumber = x.EmployeeNumber,
                        FirstName = x.FirstName, LastName = x.LastName });
                assessor.EmployeeNumber = x.EmployeeNumber;
                assessor.FirstName = x.FirstName; assessor.LastName = x.LastName;
                assessor.IsCertified = x.IsCertified;
                break;
            case AssessorQualificationUpserted x:
                if (!await db.Assessors.AnyAsync(a => a.AssessorId == x.AssessorId, ct)) return $"Missing assessor {x.AssessorId}";
                if (!await db.Assessments.AnyAsync(a => a.AssessmentId == x.AssessmentId, ct)) return $"Missing assessment {x.AssessmentId}";
                var qualification = await db.AssessorQualifications.FindAsync([x.AssessorId, x.AssessmentId], ct);
                if (qualification is null)
                    db.AssessorQualifications.Add(qualification = new() { AssessorId = x.AssessorId, AssessmentId = x.AssessmentId });
                qualification.IsQualified = x.IsQualified;
                break;
            default: throw new InvalidSourceEventException("Unsupported payload.");
        }
        // #41 extension point: after mapping a certification/qualification change, before
        // SaveChanges/commit, enqueue durable revalidation work in this transaction.
        // Existing assignments and the other eligibility flag are deliberately untouched.
        return null;
    }

    private static void Id(Guid id) => Require(id != Guid.Empty, "Missing source identifier.");
    private static void Text(string value) => Require(!string.IsNullOrWhiteSpace(value), "Missing mandatory source text.");
}
