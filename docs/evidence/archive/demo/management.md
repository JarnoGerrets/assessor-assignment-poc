# Assignment management and partial bulk processing (POC-23)

> Historical record. See the [evidence index](../../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/demo/management.md).

## Purpose

This walkthrough verifies individual assignment management and partial bulk
processing through the central API, the browser interface and MariaDB.

The validation covers the following demonstration scenarios.

| Scenario | Description |
|---|---|
| D03 | Replace an assessor, reject an invalid replacement and terminate an assignment |
| D04 | Process a group of participants, preserve successful assignments and recover failed rows |

Related requirements are FO-AC03, FO-AC04, FO-AC06, FO-AC08 and FO-AC10.

Related implementation and documentation:

- [Issue #35](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/35)
- [Pull request #100](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/100)
- [Management integration tests](../../../../tests/AssessorAssignment.Tests/Api/AssignmentTests.Management.cs)
- [HTTP API contracts](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/http-api.md)
- [Frontend behaviour](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/frontend.md)
- [First assignment walkthrough](first-run.md)
- [Source mutations](mutations.md)
- [Assignment exchange and feedback](exchange.md)

## 1. Validation scope

The automated integration tests verify persistence, business rules,
assignment revisions, history, audit records and outbox messages.

The joint browser walkthrough verifies the interaction between the
implemented screens, the running source applications, the central API
and MariaDB.

These checks have separate evidence and completion states.

## 2. Automated integration tests

### Environment

| Component | Configuration |
|---|---|
| Framework | .NET 10 |
| Test framework | xUnit |
| Database | Isolated MariaDB |
| Source data | Controlled integration-test fixtures |
| Configuration | Release |
| Feature revision | `1380dfa` |
| Integrated main revision | `d653a6a` |

The integration tests use isolated databases and controlled source facts.
They do not require changes to the development database.

### Reproduce the tests

Run the following commands from the repository root with Docker Desktop
running and the local database configuration available.

```powershell
. .\infrastructure\database.ps1

docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait

dotnet build AssessorAssignment.sln -c Release

dotnet test AssessorAssignment.sln -c Release --no-build --filter "FullyQualifiedName~AssignmentTests.Management_"
```

Run the complete regression suite separately.

```powershell
dotnet test AssessorAssignment.sln -c Release --no-build
```

### Observed automated results

The following results were obtained from the local merge of the feature
revision and the main revision listed above.

| Check | Expected | Observed | Result |
|---|---|---|---|
| Invalid replacement | Existing assignment remains active | Existing assignment preserved | Passed |
| Valid replacement | New assignment and revision 2 | New assignment and revision 2 | Passed |
| Termination | No active assignment and revision 3 | No active assignment and revision 3 | Passed |
| Assignment history | Two historical relationships | Two historical relationships | Passed |
| Audit trail | Three audit entries | Three audit entries | Passed |
| Outbox | Three messages | Three messages | Passed |
| Bulk group of 3 | Two successful rows and one failed row | Two successful rows and one failed row | Passed |
| Bulk group of 20 | Nineteen successful rows and one failed row | Nineteen successful rows and one failed row | Passed |
| Targeted recovery | Only the failed row is resubmitted | Successful rows retain their IDs and revisions | Passed |
| Management integration tests | All three cases pass | 3 passed, 0 failed | Passed |
| Complete .NET regression suite | No failed or skipped tests | 346 passed, 0 failed, 0 skipped | Passed |

The complete regression run retained the existing xUnit2031 warning in
DatasetIntegrityTests.cs.

## 3. Joint browser walkthrough

### Prerequisites

Use the [repository startup instructions](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/README.md) to start the
development environment.

The following components must be available.

- Student source application
- Assessor source application
- Central assignment API
- Development MariaDB database
- Browser interface using the HTTP adapter

Use the isolated messaging environment when testing automatic source
changes and external feedback. Local persistence and external processing
are separate outcomes.

Use synthetic data and a dedicated development environment. Record the
initial state before executing write operations.

Do not reuse the automated test database for manual acceptance.

### Run information

Complete this table before starting the joint walkthrough.

| Field | Value |
|---|---|
| Date | Pending |
| Tested commit | Pending |
| Operator | Pending |
| Independent reviewer | Pending |
| Browser | Pending |
| Selected demo user | Demo Technology |
| Database environment | Pending |
| Messaging configuration | Pending |
| Initial assignment counts | Pending |

### Screens under test

| Screen | Function |
|---|---|
| S02 | Select an assessment session |
| S03 | Inspect participants and select assignment actions |
| S04 | Create individual and bulk assignments |
| S05 | Replace or correct an existing assignment |
| S06 | Inspect assignment details and history |
| S07 | Terminate an assignment |
| S08 | Inspect processing results and available recovery actions |

## 4. D03 – Individual assignment management

### Proposed test data

Use the following synthetic records when the initial state permits it.

| Property | Value |
|---|---|
| Domain | Technology |
| Assessment | ASM-001 Java Programming |
| Session | 4 January 2027, 10:00 Europe/Amsterdam |
| Participant | STU-0002 |
| Initial assessor | EMP-0001 |
| Replacement assessor | EMP-0002 |
| Unqualified assessor | EMP-0003 |

Verify that the participation is enrolled and has no active assignment
before starting. Record any substituted records and their initial revisions.

### D03.1 – Create the initial assignment

1. Open S02 and select the scheduled Java Programming session.
2. Select the participant in S03.
3. Open S04 and select the initial assessor.
4. Confirm the assignment.
5. Inspect the result in S08.
6. Open S06 and record the assignment ID and revision.

Expected outcome:

- Exactly one active assignment exists.
- The selected assessor is displayed.
- The initial revision is 1 for a fresh participation.
- History contains the creation action.

### D03.2 – Reject an invalid replacement

1. Open the replacement action in S05.
2. Verify that an unqualified assessor cannot be selected as an eligible candidate.
3. Use the controlled API rejection scenario to verify server-side enforcement.
4. Inspect the current assignment and history in S06.
5. Refresh the browser and compare the result with the API and database.

The automated management test reproduces this rejection by changing the
replacement assessor's qualification before submitting the command.

Expected outcome:

- The invalid replacement is rejected.
- The existing assignment remains active.
- Its assignment ID and revision remain unchanged.
- No replacement relationship is created.
- No additional assignment event is recorded for the rejected action.

Record candidate filtering and server-side rejection separately.

### D03.3 – Replace the assessor

1. Open S05 for the existing assignment.
2. Select the eligible replacement assessor.
3. Choose replacement and enter a reason.
4. Confirm the action.
5. Inspect S08 and open S06.

Expected outcome:

- The original assignment is ended.
- A new assignment is created with a different assignment ID.
- Exactly one active relationship remains.
- The revision increases to 2 for the fresh scenario.
- The original end time matches the replacement start time.
- The replacement reason is retained.

### D03.4 – Terminate without replacement

1. Select the active relationship.
2. Open S07.
3. Enter a termination reason and confirm.
4. Inspect S08.
5. Open S06 and refresh the browser.

Expected outcome:

- No active assignment remains.
- Both relationships are available in history.
- The revision increases to 3 for the fresh scenario.
- The participant can receive a new assignment if still eligible.
- The audit trail contains creation, replacement and termination.

### D03 results

| Check | Expected | Actual | Evidence | Status |
|---|---|---|---|---|
| Initial creation | One active relationship | Pending | Pending | Open |
| Candidate filtering | Unqualified assessor excluded | Pending | Pending | Open |
| Invalid replacement | Original assignment preserved | Pending | Pending | Open |
| Valid replacement | One new active assignment | Pending | Pending | Open |
| History | Correct sequence and reasons | Pending | Pending | Open |
| Termination | No active assignment | Pending | Pending | Open |
| Refresh | Browser, API and database agree | Pending | Pending | Open |

## 5. D04 – Partial bulk processing

### Proposed test groups

Prepare the groups before submitting any bulk commands.

| Group | Proposed session | Selected participants |
|---|---|---:|
| Small | ASM-001 Java Programming, scheduled January session | 3 |
| Large | ASM-002 Database Design, first scheduled session | 20 |

The original simulation dataset contains nine enrolled participants in
the scheduled January Java Programming session and 29 enrolled
participants in the first Database Design session.

Select enrolled participants who have no active assignment and are
eligible for assignment. Use disjoint records where existing assignments
would interfere with the test.

Record the actual participation IDs, initial revisions, selected assessors
and initial session counts before execution.

### D04.1 – Prepare the selection

1. Open the intended assessment session in S02.
2. Select the required participants in S03.
3. Open the bulk assignment dialog.
4. Verify the number of selected participants.
5. Inspect eligible assessors and the proposed distribution.
6. Check the confirmation summary before submission.

Expected outcome:

- Only the selected participants are included.
- Ineligible candidates cannot be chosen through the normal interface.
- The confirmation accurately represents the intended group.

### D04.2 – Verify partial processing

Use a controlled mixed-validity API request or a reproducible source
change that leaves exactly one submitted row invalid.

The automated integration test uses a qualification failure for one row.
The running browser may prevent an invalid submission before it reaches
the API. Record that behaviour separately.

Do not count client-side prevention as proof of partial server-side
processing.

Expected outcome for a submitted mixed-validity group:

| Selected | Processed | Failed |
|---:|---:|---:|
| 3 | 2 | 1 |
| 20 | 19 | 1 |

Verify that successful assignments remain persisted and that the failed
participation remains unchanged.

Record local processing failures separately from external transfer
failures. An external rejection does not undo a successful local write.

### D04.3 – Recover the failed row

1. Identify the failed participation and its error.
2. Record the assignment IDs and revisions of successful rows.
3. Resolve the cause of the failure.
4. Select only the failed participation for recovery.
5. Reload current eligibility and revision information.
6. Confirm the corrected command with a new idempotency key.
7. Refresh the browser and compare the final state.

Expected outcome:

- Only one participation is resubmitted.
- The corrected row is processed successfully.
- Previously successful assignment IDs remain unchanged.
- Previously successful revisions remain unchanged.
- No duplicate active relationships are created.
- The final selected group contains 3 or 20 valid assignments.

Session-wide totals may include participants outside the selected group.
Compare the changes against the recorded baseline.

### D04 results

| Check | Expected | Actual | Evidence | Status |
|---|---|---|---|---|
| Small group | Three selected | Pending | Pending | Open |
| Small partial result | Two processed, one failed | Pending | Pending | Open |
| Small recovery | Only the failed row retried | Pending | Pending | Open |
| Large group | Twenty selected | Pending | Pending | Open |
| Large partial result | Nineteen processed, one failed | Pending | Pending | Open |
| Large recovery | Only the failed row retried | Pending | Pending | Open |
| Existing assignments | IDs and revisions preserved | Pending | Pending | Open |
| Refresh | Browser, API and database agree | Pending | Pending | Open |

### Design decision OB-05

Partial bulk processing remains a provisional design decision.

Each submitted participation is processed independently. A failed
participation does not roll back successfully processed participants.

Recovery targets only failed participations using current information.
Final acceptance of this behaviour remains subject to functional
validation.

## 6. Cross-layer verification

Use the same demo identity, session ID and participation IDs throughout
each comparison.

### Browser

Refresh S03 and inspect S06 after each relevant operation.

Record:

- Current assessor
- Assignment status
- Assignment history
- Available actions
- Local processing result
- External transfer status, if available

### Central API

Inspect the following endpoints using the selected demo user's
`X-Demo-User-Id` header.

| Endpoint | Verification |
|---|---|
| `GET /api/sessions/{id}/participations` | Assignment counts and active relationships |
| `GET /api/participations/{id}` | Current assignment, revision and actions |
| `GET /api/participations/{id}/history` | Relationship history and audit trail |

For write operations inspect the individual command results as well as
the HTTP response status.

### MariaDB

Use read-only queries against the development database.

Replace the placeholder with the recorded participation ID.

```sql
SET @participationId = '<participation-id>';

SELECT *
FROM Assignments
WHERE ParticipationId = @participationId;

SELECT *
FROM AssignmentRevisions
WHERE ParticipationId = @participationId;

SELECT audit.*
FROM AssignmentAuditLogs AS audit
INNER JOIN Assignments AS assignment
    ON assignment.Id = audit.AssignmentId
WHERE assignment.ParticipationId = @participationId;

SELECT *
FROM OutboxMessages
WHERE ParticipationId = @participationId;
```

Compare the database records with the corresponding API response and
browser state. Use the same participation when checking separate attempts
for a student.

Record discrepancies before repeating an operation.

## 7. Acceptance summary

| Requirement | Verification | Manual status |
|---|---|---|
| FO-AC03 | Replacement, termination and relationship history | Pending |
| FO-AC04 | Partial processing and targeted recovery | Pending |
| FO-AC06 | Eligibility, revision checks and retry safety | Pending |
| FO-AC08 | Ended relationships and audit trail | Pending |
| FO-AC10 | Group selection and processing counts | Pending |

### Remaining acceptance work

- [ ] Record the tested commit and initial dataset.
- [ ] Complete D03 with both operators.
- [ ] Complete D04 with the small and large groups.
- [ ] Compare browser, API and MariaDB after refresh.
- [ ] Record actual results, evidence and deviations.
- [ ] Record the independent review.
- [ ] Review the provisional OB-05 decision.

Keep private stakeholder feedback, credentials and non-synthetic
personal information outside the repository.