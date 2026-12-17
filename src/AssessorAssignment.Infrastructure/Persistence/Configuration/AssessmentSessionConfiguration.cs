using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace AssessorAssignment.Infrastructure.Persistence.Configuration
{
    public sealed class AssessmentSessionConfiguration : IEntityTypeConfiguration<AssessmentSession>
    {
        public void Configure(EntityTypeBuilder<AssessmentSession> builder)
        {
            builder.HasKey(x => x.SessionId);

            builder.Property(x => x.SessionId)
                .ValueGeneratedNever();

            builder.Property(x => x.Type)
                .HasConversion<string>();

            builder.Property(x => x.Status)
                .HasConversion<string>();

            builder.HasOne<Assessment>()
                .WithMany()
                .HasForeignKey(x => x.AssessmentId)
                .OnDelete(DeleteBehavior.Restrict);
        }
    }
}
