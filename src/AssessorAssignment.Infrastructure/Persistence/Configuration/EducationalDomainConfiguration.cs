using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace AssessorAssignment.Infrastructure.Persistence.Configuration
{
    public sealed class EducationalDomainConfiguration : IEntityTypeConfiguration<EducationalDomain>
    {
        public void Configure(EntityTypeBuilder<EducationalDomain> builder)
        {
            builder.HasKey(x => x.DomainId);

            builder.Property(x => x.DomainId)
                .ValueGeneratedNever();

            builder.Property(x => x.Name)
                .IsRequired();
        }
    }
}
