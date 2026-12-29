using System.Globalization;
using System.Net;
using Microsoft.AspNetCore.HttpOverrides;

namespace AssessorAssignment.Api.Hosting;

internal static class HostingConfiguration
{
    public static bool ConfigureForwarding(IServiceCollection services, IConfiguration configuration)
    {
        foreach (var key in new[] { "ForwardedHeaders_Enabled", "ASPNETCORE_FORWARDEDHEADERS_ENABLED", "DOTNET_FORWARDEDHEADERS_ENABLED" })
        {
            if (bool.TryParse(configuration[key], out var unrestricted) && unrestricted)
                throw new InvalidOperationException("Configure trusted proxy addresses with ReverseProxy:KnownProxies.");
        }

        var addresses = new List<IPAddress>();
        var knownProxies = configuration.GetSection("ReverseProxy:KnownProxies");
        if (knownProxies.Value is not null)
            throw new InvalidOperationException("ReverseProxy:KnownProxies must be an indexed list of IP addresses.");
        foreach (var entry in knownProxies.GetChildren())
        {
            if (!IPAddress.TryParse(entry.Value, out var address) ||
                address.Equals(IPAddress.Any) || address.Equals(IPAddress.IPv6Any))
                throw new InvalidOperationException("ReverseProxy:KnownProxies entries must be specific IP addresses.");
            addresses.Add(address);
        }

        if (addresses.Count == 0) return false;

        services.Configure<ForwardedHeadersOptions>(options =>
        {
            options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
            options.ForwardLimit = 1;
            options.RequireHeaderSymmetry = true;
            options.KnownIPNetworks.Clear();
            options.KnownProxies.Clear();
            foreach (var address in addresses) options.KnownProxies.Add(address);
        });
        return true;
    }

    public static TimeSpan ReadFeedbackTimeout(IConfiguration configuration)
    {
        var timeout = configuration["AssignmentFeedback:TimeoutSeconds"] ?? "60";
        if (!int.TryParse(timeout, NumberStyles.Integer, CultureInfo.InvariantCulture, out var seconds) || seconds < 1)
            throw new InvalidOperationException("AssignmentFeedback:TimeoutSeconds must be a positive integer.");
        return TimeSpan.FromSeconds(seconds);
    }
}
