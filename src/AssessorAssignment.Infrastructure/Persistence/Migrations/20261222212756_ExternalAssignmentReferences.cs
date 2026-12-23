using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AssessorAssignment.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ExternalAssignmentReferences : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_AssignmentRevisions_Participations_ParticipationId",
                table: "AssignmentRevisions");

            migrationBuilder.DropForeignKey(
                name: "FK_Assignments_Assessors_AssessorId",
                table: "Assignments");

            migrationBuilder.DropForeignKey(
                name: "FK_Assignments_Participations_ParticipationId",
                table: "Assignments");

            migrationBuilder.DropForeignKey(
                name: "FK_OutboxMessages_Participations_ParticipationId",
                table: "OutboxMessages");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Validate every ID while copying, before SQLite swaps the rebuilt tables.
            migrationBuilder.Sql("PRAGMA foreign_keys = ON;", suppressTransaction: true);

            migrationBuilder.AddForeignKey(
                name: "FK_AssignmentRevisions_Participations_ParticipationId",
                table: "AssignmentRevisions",
                column: "ParticipationId",
                principalTable: "Participations",
                principalColumn: "ParticipationId",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_Assignments_Assessors_AssessorId",
                table: "Assignments",
                column: "AssessorId",
                principalTable: "Assessors",
                principalColumn: "AssessorId",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_Assignments_Participations_ParticipationId",
                table: "Assignments",
                column: "ParticipationId",
                principalTable: "Participations",
                principalColumn: "ParticipationId",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_OutboxMessages_Participations_ParticipationId",
                table: "OutboxMessages",
                column: "ParticipationId",
                principalTable: "Participations",
                principalColumn: "ParticipationId",
                onDelete: ReferentialAction.Restrict);
        }
    }
}
