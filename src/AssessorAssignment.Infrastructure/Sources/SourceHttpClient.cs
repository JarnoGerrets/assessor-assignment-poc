using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AssessorAssignment.Contracts.Sources;

namespace AssessorAssignment.Infrastructure.Sources;

public abstract class SourceHttpClient(HttpClient http)
{
    private static readonly JsonSerializerOptions Json = CreateOptions();

    private static JsonSerializerOptions CreateOptions()
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        SourceHttp.Configure(options);
        return options;
    }

    protected static void Require(bool consistent)
    {
        if (!consistent)
            throw new SourceException(SourceFailure.InconsistentData);
    }

    protected static void ValidateList<T>(T[] items, Func<T, Guid> id, Action<T> validate)
    {
        var seen = new HashSet<Guid>();
        foreach (var item in items)
        {
            ValidateItem(item, validate);
            Require(seen.Add(id(item)));
        }
    }

    private static void ValidateItem<T>(T item, Action<T> validate)
    {
        if (item is null)
            throw new SourceException(SourceFailure.InvalidResponse);
        validate(item);
    }

    protected Task<T> GetAsync<T>(Guid domain, string path, Action<T> validate, CancellationToken token) =>
        SendAsync<T>(new HttpRequestMessage(HttpMethod.Get, $"api/domains/{domain:D}{path}"), validate, token);

    protected Task<LookupResponse<TKey, T>> LookupAsync<TKey, T>(Guid domain, string resource, TKey[] keys,
        Func<T, TKey> keyOf, Action<T> validate, CancellationToken token)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, $"api/domains/{domain:D}/{resource}/lookup")
        {
            Content = JsonContent.Create(new LookupRequest<TKey>(keys), options: Json)
        };

        return SendAsync<LookupResponse<TKey, T>>(request, response =>
        {
            var remaining = keys.ToHashSet();
            foreach (var item in response.Items)
            {
                ValidateItem(item, validate);
                Require(remaining.Remove(keyOf(item)));
            }
            foreach (var key in response.NotFound)
                Require(key is not null && remaining.Remove(key));
            Require(remaining.Count == 0);
        }, token);
    }

    private async Task<T> SendAsync<T>(HttpRequestMessage request, Action<T> validate, CancellationToken token)
    {
        try
        {
            using var message = request;
            // Buffer the body inside HttpClient's timeout as well as the headers.
            using var response = await http.SendAsync(message, HttpCompletionOption.ResponseContentRead, token);
            if (response.StatusCode != HttpStatusCode.OK)
                throw new SourceException((int)response.StatusCode switch
                {
                    400 or 415 => SourceFailure.InvalidRequest,
                    403 => SourceFailure.Forbidden,
                    404 => SourceFailure.NotFound,
                    422 => SourceFailure.InconsistentData,
                    408 or 504 => SourceFailure.Timeout,
                    429 or >= 500 => SourceFailure.Unavailable,
                    _ => SourceFailure.InvalidResponse
                }, response.StatusCode);

            if (!string.Equals(response.Content.Headers.ContentType?.MediaType, "application/json", StringComparison.OrdinalIgnoreCase))
                throw new SourceException(SourceFailure.InvalidResponse);

            var data = await response.Content.ReadFromJsonAsync<T>(Json, token);
            if (data is null)
                throw new SourceException(SourceFailure.InvalidResponse);
            validate(data);
            return data;
        }
        catch (OperationCanceledException) when (!token.IsCancellationRequested)
        {
            throw new SourceException(SourceFailure.Timeout);
        }
        catch (Exception ex) when (ex is HttpRequestException or IOException)
        {
            token.ThrowIfCancellationRequested();
            throw new SourceException(SourceFailure.Unavailable);
        }
        catch (Exception ex) when (ex is JsonException or NotSupportedException or InvalidOperationException)
        {
            throw new SourceException(SourceFailure.InvalidResponse);
        }
    }
}
