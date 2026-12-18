using AssessorAssignment.Infrastructure.Messaging;
using AssessorAssignment.Infrastructure.Persistence;

namespace AssessorAssignment.Tests.Import;

internal static class SourceMessageTestHelper
{
    internal static SourceEventProcessor Processor(AssignmentDbContext db, SourceEventProcessingGate gate) =>
        new(new(db), new(new(db), new(db)), gate);
}
