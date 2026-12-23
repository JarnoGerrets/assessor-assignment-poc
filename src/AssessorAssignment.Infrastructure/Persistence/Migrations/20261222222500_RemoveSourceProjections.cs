using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AssessorAssignment.Infrastructure.Persistence.Migrations;

public partial class RemoveSourceProjections : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        // Old Pending deliveries have already been acknowledged. Never discard them silently.
        migrationBuilder.Sql("""
            CREATE TEMP TABLE InboxGuard (
                Unresolved INTEGER CONSTRAINT Resolve_pending_SourceEvents_before_upgrade CHECK (Unresolved = 0)
            );
            INSERT INTO InboxGuard SELECT EXISTS (
                SELECT 1 FROM SourceEvents WHERE Outcome NOT IN ('Applied', 'Stale', 'Invalid', 'Conflict')
            );
            DROP TABLE temp.InboxGuard;
            """);

        migrationBuilder.DropTable("SourceEventPositions");
        migrationBuilder.DropTable("SourceEvents");
        migrationBuilder.DropTable("AssessorQualifications");
        migrationBuilder.DropTable("Participations");
        migrationBuilder.DropTable("AssessmentSessions");
        migrationBuilder.DropTable("Students");
        migrationBuilder.DropTable("Assessors");
        migrationBuilder.DropTable("Assessments");
        migrationBuilder.DropTable("EducationalDomains");
    }

    protected override void Down(MigrationBuilder migrationBuilder) =>
        throw new NotSupportedException("Removed source data cannot be recovered. Restore the pre-upgrade backup.");
}
