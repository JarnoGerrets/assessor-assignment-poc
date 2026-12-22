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

    public static IResult MissingTerminationReason(int index)
    {
        var detail = new
        {
            path = $"items[{index}].reason",
            code = "missingTerminationReason",
            message = "A reason is required."
        };

        return Results.BadRequest(CreateError("invalidRequest", "A required property is missing.", [detail]));
    }

    private static object CreateError(string code, string message, object[]? details = null)
    {
        return new
        {
            error = new
            {
                code,
                message,
                traceId = Guid.NewGuid(),
                details = details ?? Array.Empty<object>()
            }
        };
    }
}