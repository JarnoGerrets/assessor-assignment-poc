using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace AssessorAssignment.Infrastructure.Persistence.Configuration
{
    public sealed class AssignmentConfiguration : IEntityTypeConfiguration<Assignment>
    {
        public void Configure(EntityTypeBuilder<Assignment> builder)
        {
            builder.ToTable("Assignments");

            builder.HasKey(x => x.Id);

            builder.Property(x => x.Id)
                .ValueGeneratedNever();

            builder.Property(x => x.ParticipationId)
                .IsRequired();

            builder.Property(x => x.AssessorId)
                .IsRequired();

            builder.Property(x => x.StartedAt)
                .IsRequired();

            builder.Property(x => x.AssignedBy)
                .IsRequired();

            builder.Ignore(x => x.IsActive);

            builder.HasIndex(x => x.ParticipationId)
                .IsUnique()
                .HasFilter("\"EndedAt\" IS NULL");

            builder.HasOne<Participation>()
                .WithMany()
                .HasForeignKey(x => x.ParticipationId)
                .OnDelete(DeleteBehavior.Restrict);

            builder.HasOne<Assessor>()
                .WithMany()
                .HasForeignKey(x => x.AssessorId)
                .OnDelete(DeleteBehavior.Restrict);
        }
    }
}
