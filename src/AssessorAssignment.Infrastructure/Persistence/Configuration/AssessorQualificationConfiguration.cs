using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace AssessorAssignment.Infrastructure.Persistence.Configuration
{
    public sealed class AssessorQualificationConfiguration : IEntityTypeConfiguration<AssessorQualification>
    {
        public void Configure(EntityTypeBuilder<AssessorQualification> builder)
        {
            builder.HasKey(x => new { x.AssessorId, x.AssessmentId });

            builder.HasOne<Assessor>()
                .WithMany()
                .HasForeignKey(x => x.AssessorId)
                .OnDelete(DeleteBehavior.Restrict);

            builder.HasOne<Assessment>()
                .WithMany()
                .HasForeignKey(x => x.AssessmentId)
                .OnDelete(DeleteBehavior.Restrict);
        }
    }
}
