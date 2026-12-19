using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace AssessorAssignment.Infrastructure.Persistence.Configuration;

public sealed class SourceEventConfiguration : IEntityTypeConfiguration<SourceEvent>
{
    public void Configure(EntityTypeBuilder<SourceEvent> builder)
    {
        builder.HasKey(x => x.EventId);
        builder.Property(x => x.EventId).ValueGeneratedNever();
        builder.HasIndex(x => new { x.Outcome, x.EventType });
    }
}

public sealed class SourceEventPositionConfiguration : IEntityTypeConfiguration<SourceEventPosition>
{
    public void Configure(EntityTypeBuilder<SourceEventPosition> builder)
    {
        builder.HasKey(x => new { x.EventType, x.EntityId });
    }
}
