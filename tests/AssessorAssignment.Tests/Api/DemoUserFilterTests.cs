using AssessorAssignment.Api.Access;
using Microsoft.AspNetCore.Http;
using System.Text.Json;

namespace AssessorAssignment.Tests.Api;

public sealed class DemoUserFilterTests
{
    private readonly DemoUserFilter _filter = new();

    [Theory]
    [InlineData(null, "missingUserContext")]
    [InlineData("", "missingUserContext")]
    [InlineData("   ", "missingUserContext")]
    [InlineData("invalid-guid", "invalidUserContext")]
    [InlineData("00000000-0000-0000-0000-000000000001", "invalidUserContext")]
    public async Task InvokeAsync_InvalidUser_ReturnsBadRequest(string? userId, string expectedErrorCode)
    {
        var httpContext = new DefaultHttpContext();

        if (userId is not null)
            httpContext.Request.Headers["X-Demo-User-Id"] = userId;

        var context = new DefaultEndpointFilterInvocationContext(httpContext);

        var result = await _filter.InvokeAsync(context, _ =>
            throw new InvalidOperationException("Endpoint should not be executed."));

        var response = Assert.IsAssignableFrom<IStatusCodeHttpResult>(result);

        Assert.Equal(StatusCodes.Status400BadRequest, response.StatusCode);

        var value = Assert.IsAssignableFrom<IValueHttpResult>(result);
        var json = JsonSerializer.SerializeToElement(value.Value);

        Assert.Equal(expectedErrorCode, json.GetProperty("error").GetProperty("code").GetString());
        Assert.False(httpContext.Items.ContainsKey(typeof(DemoUser)));
    }

    [Fact]
    public async Task InvokeAsync_MultipleHeaders_ReturnsBadRequest()
    {
        var httpContext = new DefaultHttpContext();

        var users = DemoUserDirectory.GetAll();

        httpContext.Request.Headers.Append("X-Demo-User-Id", users[0].UserId.ToString());
        httpContext.Request.Headers.Append("X-Demo-User-Id", users[1].UserId.ToString());

        var context = new DefaultEndpointFilterInvocationContext(httpContext);

        var result = await _filter.InvokeAsync(context, _ =>
            throw new InvalidOperationException("Endpoint should not be executed."));

        var response = Assert.IsAssignableFrom<IStatusCodeHttpResult>(result);

        Assert.Equal(StatusCodes.Status400BadRequest, response.StatusCode);

        var value = Assert.IsAssignableFrom<IValueHttpResult>(result);
        var json = JsonSerializer.SerializeToElement(value.Value);

        Assert.Equal("invalidUserContext", json.GetProperty("error").GetProperty("code").GetString());
    }

    [Fact]
    public async Task InvokeAsync_ValidUser_StoresUserAndExecutesEndpoint()
    {
        var httpContext = new DefaultHttpContext();

        var user = DemoUserDirectory.GetAll().First();

        httpContext.Request.Headers["X-Demo-User-Id"] = user.UserId.ToString();

        var context = new DefaultEndpointFilterInvocationContext(httpContext);

        var result = await _filter.InvokeAsync(context, _ =>
            ValueTask.FromResult<object?>("Success"));

        var storedUser = Assert.IsType<DemoUser>(httpContext.Items[typeof(DemoUser)]);

        Assert.Equal("Success", result);
        Assert.Equal(user.UserId, storedUser.UserId);
        Assert.Equal(user.Domain.DomainId, storedUser.Domain.DomainId);
    }
}