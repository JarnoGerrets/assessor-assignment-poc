# Student listener

> Historical record. See the [evidence index](../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/student-listener.md).

StudentListener consumes student-events on assignment-service. StudentMessageHandler checks the v1 envelope and five payload contracts. Metadata changes for a domain, student or assessment have no assignment rule. A participation change targets one ParticipationId. A session change checks the current state and counts enrolled active assignments for that session. Cancellation alone has no termination rule.

See [shared settlement, recovery, migration and revalidation](phase-3.md), [targeted withdrawals](demo/mutations.md) and [isolated validation](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/service-bus-setup.md). The historical source import and pending dependency queue ended in phase 3.
