using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace AssessorAssignment.Infrastructure.Persistence.Configuration
{
    public sealed class AssignmentAuditLogConfiguration : IEntityTypeConfiguration<AssignmentAuditLog>
    {
        public void Configure(EntityTypeBuilder<AssignmentAuditLog> builder)
        {
            builder.HasKey(x => x.Id);

            builder.Property(x => x.Id)
                .ValueGeneratedNever();

            builder.Property(x => x.Action)
                .HasConversion<string>();

            builder.Property(x => x.PerformedBy)
                .IsRequired();

            builder.HasOne<Assignment>()
                .WithMany()
                .HasForeignKey(x => x.AssignmentId)
                .OnDelete(DeleteBehavior.Restrict);
        }
    }
}
