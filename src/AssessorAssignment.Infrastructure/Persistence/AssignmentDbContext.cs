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

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            base.OnModelCreating(modelBuilder);

            modelBuilder.ApplyConfigurationsFromAssembly(typeof(AssignmentDbContext).Assembly);
        }
    }
}
