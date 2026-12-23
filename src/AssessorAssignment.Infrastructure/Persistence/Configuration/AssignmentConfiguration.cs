using AssessorAssignment.Domain.Models;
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

            // MariaDB permits multiple NULLs in a unique key. Historical rows share no key.
            builder.Property<int?>("ActiveMarker")
                .HasComputedColumnSql("IF(`EndedAt` IS NULL, 1, NULL)", stored: true);
            builder.HasIndex(nameof(Assignment.ParticipationId), "ActiveMarker").IsUnique();

            builder.HasIndex(x => x.AssessorId);
        }
    }
}
