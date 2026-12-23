using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Infrastructure.Persistence
{
    public sealed class AssignmentDbContext(DbContextOptions<AssignmentDbContext> options) : DbContext(options)
    {
        public DbSet<Assignment> Assignments => Set<Assignment>();
        public DbSet<AssignmentAuditLog> AssignmentAuditLogs => Set<AssignmentAuditLog>();
        public DbSet<AssignmentRevision> AssignmentRevisions => Set<AssignmentRevision>();
        public DbSet<OutboxMessage> OutboxMessages => Set<OutboxMessage>();
        public DbSet<FeedbackReceipt> FeedbackReceipts => Set<FeedbackReceipt>();

        // Preserve the seventh fractional digit, including on imported SQLite rows.
        protected override void ConfigureConventions(ModelConfigurationBuilder builder)
        {
            builder.Properties<DateTimeOffset>().HaveConversion<UtcTicks>();
        }

        private sealed class UtcTicks() : Microsoft.EntityFrameworkCore.Storage.ValueConversion.ValueConverter<DateTimeOffset, long>(
            value => value.UtcTicks, ticks => new DateTimeOffset(ticks, TimeSpan.Zero));

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            base.OnModelCreating(modelBuilder);

            modelBuilder.ApplyConfigurationsFromAssembly(typeof(AssignmentDbContext).Assembly);
        }
    }
}
