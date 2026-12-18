using AssessorAssignment.Infrastructure.Persistence;

namespace AssessorAssignment.Infrastructure.Messaging;

public sealed class AssessorMessageHandler(SourceEventProcessor processor)
    : SourceMessageHandler(processor, AssessorProjection.Parse);
