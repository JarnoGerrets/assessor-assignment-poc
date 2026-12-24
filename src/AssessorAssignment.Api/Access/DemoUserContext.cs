namespace AssessorAssignment.Api.Access;

public static class DemoUserContext
{
    private const string HeaderName = "X-Demo-User-Id";

    public static (DemoUser? User, string? ErrorCode) Resolve(HttpRequest request, IConfiguration? configuration = null)
    {
        if (!request.Headers.TryGetValue(HeaderName, out var values))
            return (null, "missingUserContext");

        return ResolveId(values, configuration);
    }

    public static (DemoUser? User, string? ErrorCode) ResolveId(Microsoft.Extensions.Primitives.StringValues values,
        IConfiguration? configuration = null)
    {
        if (values.Count != 1)
            return (null, "invalidUserContext");

        if (string.IsNullOrWhiteSpace(values[0]))
            return (null, "missingUserContext");

        if (!Guid.TryParseExact(values[0], "D", out var userId))
            return (null, "invalidUserContext");

        var user = DemoUserDirectory.GetAll(configuration).FirstOrDefault(user => user.UserId == userId);

        if (user is null)
            return (null, "invalidUserContext");

        return (user, null);
    }
}
