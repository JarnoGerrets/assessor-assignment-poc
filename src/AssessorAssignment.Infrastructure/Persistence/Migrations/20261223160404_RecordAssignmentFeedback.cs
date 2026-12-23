using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AssessorAssignment.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class RecordAssignmentFeedback : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "FeedbackError",
                table: "OutboxMessages",
                type: "longtext",
                nullable: true)
                .Annotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.AddColumn<long>(
                name: "FeedbackReceivedAt",
                table: "OutboxMessages",
                type: "bigint",
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "PublicationFailedAt",
                table: "OutboxMessages",
                type: "bigint",
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "RetriedAt",
                table: "OutboxMessages",
                type: "bigint",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "FeedbackReceipts",
                columns: table => new
                {
                    EventId = table.Column<Guid>(type: "char(36)", nullable: false, collation: "ascii_general_ci"),
                    OriginalEventId = table.Column<Guid>(type: "char(36)", nullable: false, collation: "ascii_general_ci"),
                    ParticipationId = table.Column<Guid>(type: "char(36)", nullable: false, collation: "ascii_general_ci"),
                    Revision = table.Column<long>(type: "bigint", nullable: false),
                    Succeeded = table.Column<bool>(type: "tinyint(1)", nullable: false),
                    ProcessedAt = table.Column<long>(type: "bigint", nullable: false),
                    ReceivedAt = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_FeedbackReceipts", x => x.EventId);
                })
                .Annotation("MySql:CharSet", "utf8mb4");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "FeedbackReceipts");

            migrationBuilder.DropColumn(
                name: "FeedbackError",
                table: "OutboxMessages");

            migrationBuilder.DropColumn(
                name: "FeedbackReceivedAt",
                table: "OutboxMessages");

            migrationBuilder.DropColumn(
                name: "PublicationFailedAt",
                table: "OutboxMessages");

            migrationBuilder.DropColumn(
                name: "RetriedAt",
                table: "OutboxMessages");
        }
    }
}
