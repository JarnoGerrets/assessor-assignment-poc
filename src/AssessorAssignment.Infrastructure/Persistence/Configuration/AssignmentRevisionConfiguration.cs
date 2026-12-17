using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace AssessorAssignment.Infrastructure.Persistence.Configuration
{
    public sealed class AssignmentRevisionConfiguration : IEntityTypeConfiguration<AssignmentRevision>
    {
        public void Configure(EntityTypeBuilder<AssignmentRevision> builder)
        {
            builder.HasKey(x => x.ParticipationId);

            builder.Property(x => x.ParticipationId)
                .ValueGeneratedNever();

            builder.Property(x => x.Revision)
                .IsConcurrencyToken();

            builder.HasOne<Participation>()
                .WithOne()
                .HasForeignKey<AssignmentRevision>(x => x.ParticipationId)
                .OnDelete(DeleteBehavior.Restrict);
        }
    }
}
