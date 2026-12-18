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

            builder.HasIndex(x => x.PublishedAt);

            builder.HasIndex(x => new { x.ParticipationId, x.Revision });

            builder.HasOne<Participation>()
                .WithMany()
                .HasForeignKey(x => x.ParticipationId)
                .OnDelete(DeleteBehavior.Restrict);
        }
    }
}
