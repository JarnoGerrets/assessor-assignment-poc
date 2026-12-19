using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Infrastructure.Persistence
{
    public sealed class AssignmentDbContext(DbContextOptions<AssignmentDbContext> options) : DbContext(options)
    {
        public DbSet<Assignment> Assignments => Set<Assignment>();
        public DbSet<EducationalDomain> EducationalDomains => Set<EducationalDomain>();
        public DbSet<Student> Students => Set<Student>();
        public DbSet<Assessor> Assessors => Set<Assessor>();
        public DbSet<Assessment> Assessments => Set<Assessment>();
        public DbSet<AssessmentSession> AssessmentSessions => Set<AssessmentSession>();
        public DbSet<Participation> Participations => Set<Participation>();
        public DbSet<AssessorQualification> AssessorQualifications => Set<AssessorQualification>();
        public DbSet<AssignmentAuditLog> AssignmentAuditLogs => Set<AssignmentAuditLog>();
        public DbSet<AssignmentRevision> AssignmentRevisions => Set<AssignmentRevision>();
        public DbSet<OutboxMessage> OutboxMessages => Set<OutboxMessage>();
        public DbSet<SourceEvent> SourceEvents => Set<SourceEvent>();
        public DbSet<SourceEventPosition> SourceEventPositions => Set<SourceEventPosition>();

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            base.OnModelCreating(modelBuilder);

            modelBuilder.ApplyConfigurationsFromAssembly(typeof(AssignmentDbContext).Assembly);
        }
    }
}
