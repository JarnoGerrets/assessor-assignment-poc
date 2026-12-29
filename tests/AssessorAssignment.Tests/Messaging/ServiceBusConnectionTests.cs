using AssessorAssignment.ServiceBus;
using Microsoft.Extensions.Configuration;

namespace AssessorAssignment.Tests.Messaging;

public sealed class ServiceBusConnectionTests
{
    private const string NamespaceKey = "ServiceBus:FullyQualifiedNamespace";
    private const string ClientIdKey = "ServiceBus:ManagedIdentityClientId";
    private const string ConnectionStringKey = "SERVICE_BUS_CONNECTION_STRING";
    private const string ExampleHost = "assessor-poc-example.servicebus.windows.net";
    private const string Emulator = "Endpoint=sb://localhost:5673;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;";

    [Fact]
    public void EmptySettingsSelectHttpOnlyUnlessMessagingIsRequired()
    {
        var configuration = Settings((ConnectionStringKey, " "), (NamespaceKey, ""), (ClientIdKey, null));

        Assert.Null(ServiceBusConnection.Read(configuration));
        var error = Assert.Throws<InvalidOperationException>(() => ServiceBusConnection.Required(configuration));
        Assert.Contains(ConnectionStringKey, error.Message);
        Assert.Contains(NamespaceKey, error.Message);
    }

    [Fact]
    public async Task LegacyConnectionStringCreatesEmulatorClient()
    {
        var connection = ServiceBusConnection.Required(Settings((ConnectionStringKey, Emulator)));
        await using var client = connection.CreateClient();

        Assert.Equal("localhost", client.FullyQualifiedNamespace);
        await using var sender = client.CreateSender("student-events");
        Assert.Equal("student-events", sender.EntityPath);
    }

    [Fact]
    public async Task SingleTopicPublisherKeepsItsEntityScopedConnectionString()
    {
        var configuration = Settings((ConnectionStringKey, Emulator + "EntityPath=student-events;"));
        var connection = ServiceBusConnection.Required(configuration, "student-events");
        await using var client = connection.CreateClient();
        await using var sender = client.CreateSender("student-events");

        Assert.Equal("student-events", sender.EntityPath);
        Assert.Throws<InvalidOperationException>(() => ServiceBusConnection.Required(configuration, "assessor-events"));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("11111111-2222-3333-4444-555555555555")]
    public async Task ValidManagedIdentitySettingsConstructClientWithoutContactingAzure(string? clientId)
    {
        var connection = ServiceBusConnection.Required(Settings((NamespaceKey, ExampleHost), (ClientIdKey, clientId)));
        await using var client = connection.CreateClient();

        Assert.Equal(ExampleHost, client.FullyQualifiedNamespace);
    }

    [Theory]
    [InlineData("https://assessor-poc-example.servicebus.windows.net")]
    [InlineData("assessor-poc-example.servicebus.windows.net:5671")]
    [InlineData("assessor-poc-example.servicebus.windows.net/assignments")]
    [InlineData("localhost")]
    public void RejectsInvalidNamespaces(string namespaceHost)
    {
        var error = Assert.Throws<InvalidOperationException>(() => ServiceBusConnection.Read(Settings((NamespaceKey, namespaceHost))));

        Assert.Contains(NamespaceKey, error.Message);
        Assert.DoesNotContain(namespaceHost, error.Message);
    }

    [Theory]
    [InlineData("not-a-client-id")]
    [InlineData("00000000-0000-0000-0000-000000000000")]
    public void RejectsInvalidManagedIdentityClientIds(string clientId)
    {
        var error = Assert.Throws<InvalidOperationException>(() => ServiceBusConnection.Read(Settings((NamespaceKey, ExampleHost), (ClientIdKey, clientId))));

        Assert.Contains(ClientIdKey, error.Message);
        Assert.DoesNotContain(clientId, error.Message);
    }

    [Fact]
    public void RejectsConflictingModesAndIdentityWithoutNamespace()
    {
        const string clientId = "11111111-2222-3333-4444-555555555555";
        foreach (var configuration in new[]
        {
            Settings((ConnectionStringKey, Emulator), (NamespaceKey, ExampleHost)),
            Settings((ConnectionStringKey, Emulator), (ClientIdKey, clientId)),
            Settings((ClientIdKey, clientId))
        })
        {
            var error = Assert.Throws<InvalidOperationException>(() => ServiceBusConnection.Read(configuration));

            Assert.Contains(NamespaceKey, error.Message);
            Assert.DoesNotContain(Emulator, error.ToString());
            Assert.DoesNotContain(clientId, error.ToString());
        }
    }

    [Theory]
    [InlineData("private-input-with-no-connection-string-structure")]
    [InlineData("Endpoint=sb://example;SharedAccessKeyName=key-name;")]
    [InlineData("Endpoint=sb://localhost:5673;SharedAccessSignature=private-invalid-sas-signature;")]
    [InlineData(Emulator + "EntityPath=student-events;")]
    public void RejectsInvalidConnectionStringsWithoutEchoingTheInput(string connectionString)
    {
        var error = Assert.Throws<InvalidOperationException>(() => ServiceBusConnection.Read(Settings((ConnectionStringKey, connectionString))));

        Assert.Contains(ConnectionStringKey, error.Message);
        Assert.DoesNotContain(connectionString, error.ToString());
        Assert.Null(error.InnerException);
    }

    private static IConfiguration Settings(params (string Key, string? Value)[] entries) =>
        new ConfigurationBuilder().AddInMemoryCollection(entries.ToDictionary(entry => entry.Key, entry => entry.Value)).Build();
}
