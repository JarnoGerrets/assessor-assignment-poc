using AssessorAssignment.Infrastructure.Persistence;

namespace AssessorAssignment.Api.Filters;

public sealed class DatabaseSnapshotFilter : IEndpointFilter
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var dbContext = context.HttpContext.RequestServices.GetRequiredService<AssignmentDbContext>();
        var cancellationToken = context.HttpContext.RequestAborted;

        await using var transaction = await dbContext.Database.BeginTransactionAsync(cancellationToken);

        var result = await next(context);

        await transaction.CommitAsync(cancellationToken);

        return result;
    }
}