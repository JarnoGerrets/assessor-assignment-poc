namespace AssessorAssignment.Api.Errors;

public static class ApiErrors
{
    public static IResult InvalidRequest()
    {
        return BadRequest("invalidRequest", "One or more request parameters are invalid.");
    }

    public static IResult ResourceNotFound()
    {
        return Results.NotFound(CreateError("resourceNotFound", "Resource not found."));
    }

    public static IResult BadRequest(string code, string message)
    {
        return Results.BadRequest(CreateError(code, message));
    }

    private static object CreateError(string code, string message)
    {
        return new
        {
            error = new
            {
                code,
                message,
                traceId = Guid.NewGuid(),
                details = Array.Empty<object>()
            }
        };
    }
}