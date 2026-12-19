using AssessorAssignment.Infrastructure.Persistence;

namespace AssessorAssignment.Infrastructure.Messaging;

public sealed class StudentMessageHandler(SourceEventProcessor processor)
    : SourceMessageHandler(processor, StudentProjection.Parse);
