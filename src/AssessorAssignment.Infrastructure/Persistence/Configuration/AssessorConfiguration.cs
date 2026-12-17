using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace AssessorAssignment.Infrastructure.Persistence.Configuration
{
    public sealed class AssessorConfiguration : IEntityTypeConfiguration<Assessor>
    {
        public void Configure(EntityTypeBuilder<Assessor> builder)
        {
            builder.HasKey(x => x.AssessorId);

            builder.Property(x => x.AssessorId)
                .ValueGeneratedNever();

            builder.Property(x => x.EmployeeNumber)
                .IsRequired();

            builder.HasIndex(x => x.EmployeeNumber)
                .IsUnique();
        }
    }
}
