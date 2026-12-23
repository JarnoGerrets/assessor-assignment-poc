using System.Net;

namespace AssessorAssignment.Infrastructure.Sources;

public enum SourceFailure
{
    InvalidRequest, NotFound, Forbidden, InconsistentData, Unavailable, Timeout, InvalidResponse
}

// No response content, request URI or upstream exception is propagated to callers or logs.
public sealed class SourceException(SourceFailure failure, HttpStatusCode? statusCode = null)
    : Exception($"Source request failed ({failure}).")
{
    public SourceFailure Failure { get; } = failure;
    public HttpStatusCode? StatusCode { get; } = statusCode;
}
