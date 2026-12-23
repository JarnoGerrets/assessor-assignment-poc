# Student listener

StudentListener consumes student-events on assignment-service. StudentMessageHandler checks the v1 envelope and five payload contracts. Metadata changes for a domain, student or assessment have no assignment rule. A participation change targets one ParticipationId. A session change checks the current state and counts enrolled active assignments for that session. Cancellation alone has no termination rule.

See [shared settlement, recovery, migration and revalidation](phase-3.md), [targeted withdrawals](demo/mutations.md) and [isolated validation](service-bus-setup.md). The historical source import and pending dependency queue ended in phase 3.
