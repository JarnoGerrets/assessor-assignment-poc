namespace AssessorAssignment.Api.Access;

public sealed class DemoUserFilter : IEndpointFilter
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var (user, errorCode) = DemoUserContext.Resolve(context.HttpContext.Request);

        if (user is null)
        {
            var message = errorCode == "missingUserContext"
                ? "X-Demo-User-Id is required."
                : "Invalid demo user context.";

            return Results.BadRequest(new
            {
                error = new
                {
                    code = errorCode,
                    message,
                    traceId = Guid.NewGuid(),
                    details = Array.Empty<object>()
                }
            });
        }

        context.HttpContext.Items[typeof(DemoUser)] = user;

        return await next(context);
    }
}