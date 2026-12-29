using Azure.Identity;
using Azure.Messaging.ServiceBus;
using Microsoft.Extensions.Configuration;

namespace AssessorAssignment.ServiceBus;

public sealed class ServiceBusConnection
{
    private const string ConnectionStringKey = "SERVICE_BUS_CONNECTION_STRING";
    private const string NamespaceKey = "ServiceBus:FullyQualifiedNamespace";
    private const string ClientIdKey = "ServiceBus:ManagedIdentityClientId";

    private readonly string? connectionString;
    private readonly string? namespaceHost;
    private readonly ManagedIdentityId? managedIdentity;

    private ServiceBusConnection(string connectionString) => this.connectionString = connectionString;

    private ServiceBusConnection(string namespaceHost, ManagedIdentityId managedIdentity)
    {
        this.namespaceHost = namespaceHost;
        this.managedIdentity = managedIdentity;
    }

    public static ServiceBusConnection Required(IConfiguration configuration, string? singleTopic = null) => Read(configuration, singleTopic)
        ?? throw new InvalidOperationException($"Configure {ConnectionStringKey} or {NamespaceKey} to enable Service Bus.");

    public static ServiceBusConnection? Read(IConfiguration configuration, string? singleTopic = null)
    {
        var connectionString = ReadValue(configuration, ConnectionStringKey);
        var namespaceHost = ReadValue(configuration, NamespaceKey);
        var clientId = ReadValue(configuration, ClientIdKey);

        if (connectionString is not null)
        {
            if (namespaceHost is not null || clientId is not null)
                throw new InvalidOperationException($"{ConnectionStringKey} cannot be combined with {NamespaceKey} or {ClientIdKey}.");
            return FromConnectionString(connectionString, singleTopic);
        }

        if (namespaceHost is null)
        {
            if (clientId is not null)
                throw new InvalidOperationException($"{ClientIdKey} requires {NamespaceKey}.");
            return null;
        }

        if (Uri.CheckHostName(namespaceHost) != UriHostNameType.Dns || !namespaceHost.Contains('.') || namespaceHost.EndsWith('.'))
            throw new InvalidOperationException($"{NamespaceKey} must be a fully qualified DNS name with no scheme, port or path.");

        var identity = ManagedIdentityId.SystemAssigned;
        if (clientId is not null)
        {
            if (!Guid.TryParseExact(clientId, "D", out var parsed) || parsed == Guid.Empty)
                throw new InvalidOperationException($"{ClientIdKey} must be the client ID GUID of a user-assigned managed identity.");
            identity = ManagedIdentityId.FromUserAssignedClientId(parsed.ToString());
        }

        return new ServiceBusConnection(namespaceHost, identity);
    }

    public static ServiceBusConnection FromConnectionString(string connectionString, string? singleTopic = null)
    {
        ServiceBusConnectionStringProperties properties;
        try
        {
            properties = ServiceBusConnectionStringProperties.Parse(connectionString);
        }
        catch (Exception ex) when (ex is ArgumentException or FormatException)
        {
            throw new InvalidOperationException($"{ConnectionStringKey} is invalid.");
        }

        if (!string.IsNullOrEmpty(properties.EntityPath) &&
            !string.Equals(properties.EntityPath, singleTopic, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException($"{ConnectionStringKey} specifies an EntityPath incompatible with this component.");

        var hasKeyName = !string.IsNullOrWhiteSpace(properties.SharedAccessKeyName);
        var hasKey = !string.IsNullOrWhiteSpace(properties.SharedAccessKey);
        var hasSignature = !string.IsNullOrWhiteSpace(properties.SharedAccessSignature);
        if (properties.Endpoint is null || hasKeyName != hasKey || hasSignature == hasKey)
            throw new InvalidOperationException($"{ConnectionStringKey} must specify a namespace endpoint and exactly one SAS credential.");

        var connection = new ServiceBusConnection(connectionString);
        if (hasSignature)
        {
            // The SDK validates the complete signature when constructing the client.
            // Construction and disposal before opening a link do not contact the broker.
            connection.CreateClient().DisposeAsync().AsTask().GetAwaiter().GetResult();
        }
        return connection;
    }

    public ServiceBusClient CreateClient()
    {
        if (connectionString is null)
            return new ServiceBusClient(namespaceHost!, new ManagedIdentityCredential(managedIdentity!));

        try
        {
            return new ServiceBusClient(connectionString);
        }
        catch (Exception ex) when (ex is ArgumentException or FormatException or InvalidOperationException)
        {
            throw new InvalidOperationException($"{ConnectionStringKey} is invalid.");
        }
    }

    private static string? ReadValue(IConfiguration configuration, string key)
    {
        var value = configuration[key];
        return string.IsNullOrWhiteSpace(value) ? null : value.Trim();
    }
}
