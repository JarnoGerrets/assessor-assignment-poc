namespace AssessorAssignment.Api.Access;

public static class DemoUserDirectory
{
    private static readonly IReadOnlyList<DemoUser> Users = Array.AsReadOnly<DemoUser>(
    [
        new DemoUser(
            Guid.Parse("9f651752-0e86-5514-a4d0-a59b9357e9c3"),
            "Demo Technology",
            new DomainRef(Guid.Parse("448cea16-2697-7880-da31-9b05a4d8cd78"), "Technology")),

        new DemoUser(
            Guid.Parse("4ebcf281-dd97-5d80-a700-921b346341bc"),
            "Demo Business",
            new DomainRef(Guid.Parse("e810907c-e47e-5f48-06cc-c4d7eb104cb7"), "Business")),

        new DemoUser(
            Guid.Parse("7a12ac2c-7b55-51c2-befa-edbcde8744eb"),
            "Demo Healthcare",
            new DomainRef(Guid.Parse("62727f59-3370-9470-1d30-04e35410b6eb"), "Healthcare")),

        new DemoUser(
            Guid.Parse("dcf7ff00-f1ec-5797-af5a-36956562cf7d"),
            "Demo Education",
            new DomainRef(Guid.Parse("6cb467c7-4833-430a-9279-4634088e36ce"), "Education")),

        new DemoUser(
            Guid.Parse("46261f07-3869-5dc6-a84a-28308812dde9"),
            "Demo Social Sciences",
            new DomainRef(Guid.Parse("67cdea15-3387-2182-e844-cf8f86b62a70"), "Social Sciences"))
    ]);

    private static readonly IReadOnlyList<DemoUser> WithColleagues = Array.AsReadOnly<DemoUser>(
    [
        .. Users,
        new(Guid.Parse("08f5aa9a-e502-4bc8-ac7c-87520d213e4d"), "Bas", Users[0].Domain),
        new(Guid.Parse("26351a88-5a79-4383-8db7-306ea1a1b838"), "Jarno", Users[0].Domain)
    ]);

    public static IReadOnlyList<DemoUser> GetAll(IConfiguration? configuration = null) =>
        configuration?.GetValue<bool>("Demo:TechnologyColleagues") == true ? WithColleagues : Users;

    // Historical actors remain identifiable if the optional users are later disabled.
    public static DemoUser? FindActor(Guid userId) => WithColleagues.FirstOrDefault(user => user.UserId == userId);
}
