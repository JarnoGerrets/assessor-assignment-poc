using AssessorAssignment.Api.Errors;
using AssessorAssignment.Infrastructure.Sources;

namespace AssessorAssignment.Api.Filters;

public sealed class SourceFailureFilter : IEndpointFilter
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        try
        {
            return await next(context);
        }
        catch (SourceException error)
        {
            return ApiErrors.SourceFailureResult(error.Failure);
        }
    }
}
