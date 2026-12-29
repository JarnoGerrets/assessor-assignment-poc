using System.Net;
using System.Text.Json;
using AssessorAssignment.Api.Hosting;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Logging;

namespace AssessorAssignment.Tests.Api;

public sealed class HostingTests
{
    [Theory]
    [InlineData("192.0.2.10", "https")]
    [InlineData("192.0.2.20", "http")]
    public async Task OnlyConfiguredPeerMayForwardScheme(string peer, string expectedScheme)
    {
        var builder = WebApplication.CreateBuilder([]);
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ReverseProxy:KnownProxies:0"] = "192.0.2.10"
        });
        Assert.True(HostingConfiguration.ConfigureForwarding(builder.Services, builder.Configuration));

        await using var app = builder.Build();
        app.Use(async (context, next) =>
        {
            context.Connection.RemoteIpAddress = IPAddress.Parse(peer);
            await next(context);
        });
        app.UseForwardedHeaders();
        app.MapGet("/", (Microsoft.AspNetCore.Http.HttpRequest request) => request.Scheme);
        await app.StartAsync();
        using var client = app.GetTestClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/");
        request.Headers.Add("X-Forwarded-Proto", "https");
        request.Headers.Add("X-Forwarded-For", "192.0.2.111");
        using var response = await client.SendAsync(request);
        Assert.Equal(expectedScheme, await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task BrokerFailureAffectsReadinessWithoutChangingLivenessOrExposingDetails()
    {
        var builder = WebApplication.CreateBuilder([]);
        builder.Logging.ClearProviders();
        builder.WebHost.UseTestServer();
        builder.Services.AddHealthChecks().AddCheck("broker",
            () => HealthCheckResult.Unhealthy("PRIVATE_DETAILS"));
        await using var app = builder.Build();
        OperationalHealth.MapEndpoints(app);
        await app.StartAsync();
        using var client = app.GetTestClient();

        Assert.Equal("Healthy", await client.GetStringAsync("/health"));
        Assert.Equal("Healthy", await client.GetStringAsync("/health/live"));
        using var ready = await client.GetAsync("/health/ready");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, ready.StatusCode);

        using var dependencies = await client.GetAsync("/health/dependencies");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, dependencies.StatusCode);
        var body = await dependencies.Content.ReadAsStringAsync();
        Assert.DoesNotContain("PRIVATE_DETAILS", body);
        using var json = JsonDocument.Parse(body);
        var statuses = json.RootElement.GetProperty("dependencies");
        Assert.Equal("Unhealthy", statuses.GetProperty("broker").GetString());
        Assert.Equal("Disabled", statuses.GetProperty("database").GetString());
    }
}
