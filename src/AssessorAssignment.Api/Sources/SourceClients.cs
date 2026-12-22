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

            var seconds = section.GetValue<int>("TimeoutSeconds");
            if (seconds is < 1 or > 300)
                throw new InvalidOperationException($"Invalid Sources:{name}:TimeoutSeconds.");

            services.AddHttpClient<TSource, TClient>(client =>
            {
                client.BaseAddress = new Uri(address.AbsoluteUri.TrimEnd('/') + "/");
                client.Timeout = TimeSpan.FromSeconds(seconds);
            })
            .RemoveAllLoggers()
            .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler
            {
                AllowAutoRedirect = false,
                UseCookies = false
            });
        }
    }
}
