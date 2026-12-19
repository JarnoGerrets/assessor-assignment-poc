using AssessorAssignment.Api.Access;

namespace AssessorAssignment.Api.Endpoints;

public static class UserEndpoints
{
    public static IEndpointRouteBuilder MapUserEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/users", () =>
        {
            var users = DemoUserDirectory.GetAll();

            return Results.Ok(new
            {
                items = users,
                totalCount = users.Count
            });
        });

        return endpoints;
    }
}