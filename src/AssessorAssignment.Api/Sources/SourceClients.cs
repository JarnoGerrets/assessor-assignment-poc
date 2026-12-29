using System.Globalization;
using AssessorAssignment.Infrastructure.Sources;

namespace AssessorAssignment.Api.Sources;

public static class SourceClients
{
    public static IServiceCollection AddSourceClients(this IServiceCollection services, IConfiguration configuration)
    {
        Register<IStudentSource, StudentSourceClient>("Student");
        Register<IAssessorSource, AssessorSourceClient>("Assessor");
        return services;

        void Register<TSource, TClient>(string name) where TSource : class where TClient : class, TSource
        {
            var section = configuration.GetRequiredSection($"Sources:{name}");
            if (!Uri.TryCreate(section["BaseAddress"], UriKind.Absolute, out var address) ||
                address.Scheme is not ("http" or "https") || address.UserInfo.Length != 0 ||
                address.Query.Length != 0 || address.Fragment.Length != 0)
                throw new InvalidOperationException($"Invalid Sources:{name}:BaseAddress.");

            if (!int.TryParse(section["TimeoutSeconds"], NumberStyles.Integer, CultureInfo.InvariantCulture, out var seconds) ||
                seconds is < 1 or > 300)
                throw new InvalidOperationException($"Invalid Sources:{name}:TimeoutSeconds.");

            Configure(services.AddHttpClient<TSource, TClient>(SetAddress));
            Configure(services.AddHttpClient($"{name}Health", SetAddress));

            void SetAddress(HttpClient client)
            {
                client.BaseAddress = new Uri(address.AbsoluteUri.TrimEnd('/') + "/");
                client.Timeout = TimeSpan.FromSeconds(seconds);
            }
        }
    }

    private static void Configure(IHttpClientBuilder builder) => builder
        .RemoveAllLoggers()
        .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false
        });
}
