using AssessorAssignment.Api.Errors;

namespace AssessorAssignment.Api.Access;

public sealed class DemoUserFilter(IConfiguration? configuration = null) : IEndpointFilter
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var (user, errorCode) = DemoUserContext.Resolve(context.HttpContext.Request, configuration);

        if (user is null)
        {
            var message = errorCode == "missingUserContext"
                ? "X-Demo-User-Id is required."
                : "Invalid demo user context.";

            return ApiErrors.BadRequest(errorCode ?? "invalidUserContext", message);
        }

        context.HttpContext.Items[typeof(DemoUser)] = user;

        return await next(context);
    }
}
