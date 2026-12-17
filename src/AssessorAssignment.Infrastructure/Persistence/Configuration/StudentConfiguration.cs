using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace AssessorAssignment.Infrastructure.Persistence.Configuration
{
    public sealed class StudentConfiguration : IEntityTypeConfiguration<Student>
    {
        public void Configure(EntityTypeBuilder<Student> builder)
        {
            builder.HasKey(x => x.StudentId);

            builder.Property(x => x.StudentId)
                .ValueGeneratedNever();

            builder.Property(x => x.StudentNumber)
                .IsRequired();

            builder.HasIndex(x => x.StudentNumber)
                .IsUnique();
        }
    }
}
