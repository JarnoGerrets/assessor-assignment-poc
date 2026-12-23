using System.Net;
using System.Text;
using System.Text.Json;
using AssessorAssignment.Api.Sources;
using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Sources;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace AssessorAssignment.Tests.Sources;

public sealed class SourceClientTests
{
    private static readonly Guid Domain = Guid.NewGuid();

    [Theory]
    [InlineData(400, SourceFailure.InvalidRequest)]
    [InlineData(403, SourceFailure.Forbidden)]
    [InlineData(404, SourceFailure.NotFound)]
    [InlineData(422, SourceFailure.InconsistentData)]
    [InlineData(429, SourceFailure.Unavailable)]
    [InlineData(500, SourceFailure.Unavailable)]
    [InlineData(503, SourceFailure.Unavailable)]
    [InlineData(504, SourceFailure.Timeout)]
    [InlineData(204, SourceFailure.InvalidResponse)]
    [InlineData(302, SourceFailure.InvalidResponse)]
    public async Task HttpFailuresNeverBecomeEmptyResultsOrExposeResponseContent(int status, SourceFailure failure)
    {
        using var http = Client((_, _) => Task.FromResult(new HttpResponseMessage((HttpStatusCode)status)
        {
            Content = new StringContent("private upstream detail")
        }));
        var error = await Assert.ThrowsAsync<SourceException>(() => new StudentSourceClient(http).GetSessionsAsync(Domain, default));
        Assert.Equal(failure, error.Failure);
        Assert.Equal((HttpStatusCode)status, error.StatusCode);
        Assert.DoesNotContain("private", error.ToString());
    }

    [Theory]
    [InlineData("invalid JSON")]
    [InlineData("null")]
    [InlineData("[null]")]
    [InlineData("[{}]")]
    [InlineData("{}")]
    [InlineData("[]", "text/html")]
    public async Task MalformedPayloadIsNotAnEmptyList(string body, string mediaType = "application/json")
    {
        using var http = Client((_, _) => Json(body, mediaType));
        var error = await Assert.ThrowsAsync<SourceException>(() => new AssessorSourceClient(http).GetAssessorsAsync(Domain, default));
        Assert.Equal(SourceFailure.InvalidResponse, error.Failure);
    }

    [Fact]
    public async Task Missing_key_coverage_is_a_failure_instead_of_an_empty_scope()
    {
        var key = new SessionLinkKey(SessionLinkKind.Student, Guid.NewGuid());
        using var http = Client((_, _) => Json("""{"items":[],"notFound":[]}"""));
        var error = await Assert.ThrowsAsync<SourceException>(() =>
            new StudentSourceClient(http).LookupSessionLinksAsync(Domain, [key], default));
        Assert.Equal(SourceFailure.InconsistentData, error.Failure);
    }

    [Fact]
    public async Task RepeatedReadsReachTheSourceAndNeverFallBackAfterFailure()
    {
        var requests = 0;
        using var http = Client((request, _) =>
        {
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Equal($"/prefix/api/domains/{Domain}/sessions", request.RequestUri!.AbsolutePath);
            return ++requests == 1 ? Json("[]") : throw new HttpRequestException("private");
        });
        var client = new StudentSourceClient(http);
        Assert.Empty(await client.GetSessionsAsync(Domain, default));
        var error = await Assert.ThrowsAsync<SourceException>(() => client.GetSessionsAsync(Domain, default));
        Assert.Equal(SourceFailure.Unavailable, error.Failure);
        Assert.DoesNotContain("private", error.ToString());
        Assert.Equal(2, requests);
    }

    [Fact]
    public async Task ThreeHundredKeysUseOnePostAndDeserializeExplicitNegativeResults()
    {
        var keys = Enumerable.Range(0, 300).Select(_ => new QualificationKey(Guid.NewGuid(), Guid.NewGuid())).ToArray();
        var requests = 0;
        using var http = Client(async (request, token) =>
        {
            requests++;
            Assert.Equal(HttpMethod.Post, request.Method);
            Assert.Equal($"/prefix/api/domains/{Domain}/qualifications/lookup", request.RequestUri!.AbsolutePath);
            var body = await request.Content!.ReadAsStringAsync(token);
            Assert.Equal(JsonSerializer.Serialize(new { keys }, JsonSerializerOptions.Web), body);
            var items = keys.Select(k => new QualificationFacts(Domain, k, true, k == keys[0] ? null : false)).ToArray();
            return await Json(JsonSerializer.Serialize(new LookupResponse<QualificationKey, QualificationFacts>(items, []),
                JsonSerializerOptions.Web));
        });
        var result = await new AssessorSourceClient(http).LookupQualificationsAsync(Domain, keys, default);
        Assert.Equal(1, requests);
        Assert.Equal(300, result.Items.Length);
        Assert.Null(result.Items[0].IsQualified);
        Assert.False(result.Items[1].IsQualified);
    }

    [Fact]
    public async Task WrongDomainAndPartialOrDuplicateRepliesAreInconsistent()
    {
        var id = Guid.NewGuid();
        var row = new AssessorFacts(Domain, id, "number", "first", "last", true);
        LookupResponse<Guid, AssessorFacts>[] replies =
        [
            new([], []),
            new([row], [id]),
            new([row, row], []),
            new([row with { DomainId = Guid.NewGuid() }], []),
            new([], [Guid.NewGuid()])
        ];
        foreach (var reply in replies)
        {
            using var http = Client((_, _) => Json(JsonSerializer.Serialize(reply, JsonSerializerOptions.Web)));
            var error = await Assert.ThrowsAsync<SourceException>(() =>
                new AssessorSourceClient(http).LookupAssessorsAsync(Domain, [id], default));
            Assert.Equal(SourceFailure.InconsistentData, error.Failure);
        }
    }

    [Fact]
    public async Task MissingCertificationIsNotInterpretedAsFalse()
    {
        var row = new { domainId = Domain, assessorId = Guid.NewGuid(), employeeNumber = "123", firstName = "A", lastName = "B" };
        using var http = Client((_, _) => Json(JsonSerializer.Serialize(row)));
        var error = await Assert.ThrowsAsync<SourceException>(() =>
            new AssessorSourceClient(http).GetAssessorAsync(Domain, row.assessorId, default));
        Assert.Equal(SourceFailure.InvalidResponse, error.Failure);
    }

    [Fact]
    public async Task TimeoutAndCallerCancellationRemainDistinct()
    {
        using var timeoutHttp = Client(WaitForCancellation);
        timeoutHttp.Timeout = TimeSpan.FromMilliseconds(50);
        var error = await Assert.ThrowsAsync<SourceException>(() =>
            new StudentSourceClient(timeoutHttp).GetDomainAsync(Domain, default));
        Assert.Equal(SourceFailure.Timeout, error.Failure);

        using var caller = new CancellationTokenSource();
        using var cancelledHttp = Client(WaitForCancellation);
        var pending = new AssessorSourceClient(cancelledHttp).GetAssessorsAsync(Domain, caller.Token);
        caller.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => pending);

        static async Task<HttpResponseMessage> WaitForCancellation(HttpRequestMessage request, CancellationToken token)
        {
            await Task.Delay(Timeout.Infinite, token);
            throw new InvalidOperationException();
        }
    }

    [Theory]
    [InlineData("file:///data", "5")]
    [InlineData("http://localhost", "0")]
    [InlineData("https://example.invalid", "301")]
    public void InvalidConfigurationFailsAtRegistration(string address, string seconds)
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Sources:Student:BaseAddress"] = address,
            ["Sources:Student:TimeoutSeconds"] = seconds,
            ["Sources:Assessor:BaseAddress"] = "http://localhost",
            ["Sources:Assessor:TimeoutSeconds"] = "5"
        }).Build();
        Assert.Throws<InvalidOperationException>(() => new ServiceCollection().AddSourceClients(configuration));
    }

    private static Task<HttpResponseMessage> Json(string body, string mediaType = "application/json") =>
        Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, mediaType) });

    private static HttpClient Client(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> send) =>
        new(new Handler(send)) { BaseAddress = new Uri("https://example.invalid/prefix/") };

    private sealed class Handler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> send) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            send(request, cancellationToken);
    }
}
