using System.Security.Cryptography;
using System.Text;

namespace SimulationData;

public static class Identifiers
{
    public static Guid Create(string key)
    {
        var bytes = SHA256.HashData(
            Encoding.UTF8.GetBytes($"assessor-poc:{key}")
        );

        return new Guid(bytes.AsSpan(0, 16));
    }
}
