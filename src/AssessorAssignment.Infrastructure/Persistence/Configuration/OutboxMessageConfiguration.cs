using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace AssessorAssignment.Infrastructure.Persistence.Configuration
{
    public sealed class OutboxMessageConfiguration : IEntityTypeConfiguration<OutboxMessage>
    {
        public void Configure(EntityTypeBuilder<OutboxMessage> builder)
        {
            builder.HasKey(x => x.EventId);

            builder.Property(x => x.EventId)
                .ValueGeneratedNever();

            builder.Property(x => x.EventType)
                .IsRequired();

            builder.Property(x => x.Payload)
                .IsRequired();

            builder.HasIndex(x => new { x.PublishedAt, x.NextAttemptAt });

            builder.HasIndex(x => new { x.ParticipationId, x.Revision });
        }
    }
}
