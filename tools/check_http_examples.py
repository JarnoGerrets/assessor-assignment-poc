# Original POC-01 consistency checker, made portable and extended for review findings.
import json
import re
import uuid
from collections import Counter
from datetime import datetime
from pathlib import Path

if not __debug__:
    raise RuntimeError('Run validation without Python optimization; assertions are required.')

repo = Path(__file__).resolve().parents[1]
root = repo / 'docs/examples'
def unique(pairs):
    d = {}
    for k, v in pairs:
        assert k not in d, ('Duplicate JSON key', k)
        d[k] = v
    return d
files = {p.name: json.loads(p.read_text(encoding='utf-8'), object_pairs_hook=unique) for p in root.glob('*.json')}
m = files['scenarios.json']
def valid_id(value):
    assert str(uuid.UUID(value)) == value and uuid.UUID(value).int != 0
def time(value):
    result = datetime.fromisoformat(value.replace('Z', '+00:00'))
    assert result.tzinfo is not None
    return result
timestamp_keys = {'startsAt', 'deadline', 'asOf', 'exampleClock', 'startedAt', 'endedAt', 'lastUpdatedAt', 'feedbackReceivedAt', 'occurredAt', 'receivedAt', 'processedAt'}
def walk(node):
    if isinstance(node, dict):
        for key, value in node.items():
            if key.endswith('Id') and value is not None:
                valid_id(value)
            if key in timestamp_keys and value is not None:
                time(value)
            if key in {'revision', 'expectedRevision', 'currentRevision'} and value is not None:
                assert type(value) is int and 0 <= value <= 9223372036854775807
            walk(value)
    elif isinstance(node, list):
        for value in node:
            walk(value)
for value in files.values():
    walk(value)
# Wire spelling is exact camelCase even though .NET Web binding accepts case-insensitive names.
wire_enums = {
    'type': {'scheduled', 'submission', 'demoUser', 'system'},
    'status': {'scheduled', 'cancelled', 'completed', 'processed', 'unchanged', 'skipped', 'failed', 'notApplicable', 'pendingPublication', 'awaitingFeedback', 'confirmed', 'unconfirmed'},
    'sourceInformation': {'complete', 'incomplete'},
    'readiness': {'fullyAssigned', 'partiallyAssigned', 'notAssigned', 'noParticipants', 'unavailable'},
    'enrollmentStatus': {'enrolled', 'withdrawn'},
    'assignmentValidity': {'valid', 'invalid', 'notAssigned', 'unavailable'},
    'purpose': {'assign', 'replace', 'correct'},
    'kind': {'replace', 'correct'},
}
def check_wire_spelling(node, path):
    if isinstance(node, dict):
        for key, value in node.items():
            assert re.fullmatch(r'[a-z][A-Za-z0-9]*', key), ('Non-camelCase HTTP property', path, key)
            if key in wire_enums:
                assert value in wire_enums[key], ('Noncanonical wire enum', path, key, value)
            if key == 'availableActions':
                assert all(action in {'assign', 'replace', 'correct', 'terminate', 'retryTransfer'} for action in value)
            check_wire_spelling(value, path + '.' + key)
    elif isinstance(node, list):
        for i, value in enumerate(node):
            check_wire_spelling(value, path + '[' + str(i) + ']')
for name, value in files.items():
    if name != 'scenarios.json':
        check_wire_spelling(value, name)
facts = m['sourceFacts']
domains = {v['domainId']: v for v in facts['domains']}
students = {v['studentId']: v for v in facts['students']}
sessions = {v['sessionId']: v for v in facts['sessions']}
assessments = {v['assessmentId']: v for v in facts['assessments']}
assessors = {v['assessorId']: v for v in facts['assessors']}
participations = {v['participationId']: v for v in facts['participations']}
for a in assessments.values():
    assert a['domainId'] in domains
for s in sessions.values():
    assert s['assessmentId'] in assessments
    assert (s['startsAt'] is not None) != (s['deadline'] is not None)
for part in participations.values():
    assert part['studentId'] in students and part['sessionId'] in sessions
    assert 'domainId' not in part
assert all('domainId' not in s for s in students.values())
for q in facts['qualifications']:
    assert q['assessorId'] in assessors and q['assessmentId'] in assessments
assert len({(q['assessorId'], q['assessmentId']) for q in facts['qualifications']}) == len(facts['qualifications'])
for name in {e['responseFile'] for e in m['exchanges'] if e['responseType'] == 'ParticipationsResponse'}:
    response = files[name]
    sid = response['session']['sessionId']
    assert len(response['items']) == response['totalCount']
    assert sum(x['enrollmentStatus'] == 'enrolled' for x in response['items']) == response['session']['enrolledParticipantCount']
    assert {x['participationId'] for x in response['items']} == {x['participationId'] for x in participations.values() if x['sessionId'] == sid}, ('Incomplete participation collection', name)
    for part in response['items']:
        source = participations[part['participationId']]
        assert part['sessionId'] == sid == source['sessionId']
        assert part['studentId'] == source['studentId'] == part['student']['studentId']
        assert part['isResit'] == source['isResit']
resit = next(x for x in participations.values() if x['isResit'])
earlier = next(x for x in participations.values() if x['studentId'] == resit['studentId'] and x['sessionId'] != resit['sessionId'])
assert earlier['participationId'] != resit['participationId']
assert time(sessions[earlier['sessionId']]['startsAt']) < time(sessions[resit['sessionId']]['startsAt'])
assert sessions[earlier['sessionId']]['assessmentId'] == sessions[resit['sessionId']]['assessmentId']
referenced = {'scenarios.json'}
for exchange in m['exchanges']:
    response = files[exchange['responseFile']]
    referenced.add(exchange['responseFile'])
    request = files[exchange['requestFile']] if exchange['requestFile'] else None
    if request is not None:
        referenced.add(exchange['requestFile'])
        valid_id(exchange['headers']['Idempotency-Key'])
    if exchange['responseType'] == 'CommandResult':
        assert response['requestId'] == exchange['headers']['Idempotency-Key']
        assert len(request['items']) == len(response['results']) == response['summary']['totalSubmitted']
        counts = Counter(x['status'] for x in response['results'])
        for state in ['processed', 'unchanged', 'skipped', 'failed']:
            assert response['summary'][state + 'Count'] == counts[state]
        assert sum(counts.values()) == response['summary']['totalSubmitted']
        for idx, (req, row) in enumerate(zip(request['items'], response['results'])):
            assert row['rowIndex'] == idx and row['participationId'] == req['participationId']
            if row['status'] == 'processed':
                assert row['currentRevision'] == req['expectedRevision'] + 1 and row['errorCode'] is None
            if row['status'] == 'unchanged':
                assert row['currentRevision'] == req['expectedRevision'] and row['errorCode'] is None
            if row['errorCode'] == 'resourceNotFound':
                assert all(row[k] is None for k in ['student', 'assignmentId', 'currentRevision', 'transfer'])
            else:
                assert row['student']['studentId'] == participations[row['participationId']]['studentId']
                assert row['transfer']['participationId'] == row['participationId']
                assert row['transfer']['revision'] == row['currentRevision']
            if row['status'] in {'failed', 'skipped'}:
                assert row['errorCode'] and row['message']
assert referenced == set(files), ('Uncatalogued files', set(files) - referenced)
bulk = files['bulk-result.json']
assert [x['status'] for x in bulk['results']] == ['processed', 'processed', 'failed']
assert bulk['results'][2]['errorCode'] == 'assessorNotQualified'
mutation = m['mutations']['bulk']['data']
assert mutation['isQualified'] is False
assert files['bulk-request.json']['items'][2]['assessorId'] == mutation['assessorId']
assert files['bulk-recovery-request.json']['items'][0]['participationId'] == bulk['results'][2]['participationId']
assert files['bulk-recovery-result.json']['requestId'] != bulk['requestId']
base_sessions = files['sessions-response.json']['items']
for s in base_sessions:
    assert sum(x['sessionId'] == s['sessionId'] and x['status'] == 'enrolled' for x in participations.values()) == s['enrolledParticipantCount']
for name in ['sessions-response.json', 'sessions-after-bulk-response.json', 'sessions-fully-assigned-response.json', 'sessions-incomplete-response.json']:
    response = files[name]
    for s in response['items']:
        if s['sourceInformation'] == 'incomplete':
            assert s['readiness'] == 'unavailable'
            assert all(s[k] is None for k in ['enrolledParticipantCount', 'validAssignmentCount', 'missingAssignmentCount'])
        else:
            e, v = s['enrolledParticipantCount'], s['validAssignmentCount']
            assert s['missingAssignmentCount'] == e-v
            expected = 'noParticipants' if e == 0 else 'notAssigned' if v == 0 else 'fullyAssigned' if v == e else 'partiallyAssigned'
            assert s['readiness'] == expected
dash = files['dashboard-response.json']
post_bulk = files['sessions-after-bulk-response.json']['items']
assert dash['sessionCount'] == len(post_bulk)
assert dash['validAssignmentCount'] == sum(x['validAssignmentCount'] for x in post_bulk) == 2
assert dash['missingAssignmentCount'] == sum(x['missingAssignmentCount'] for x in post_bulk if x['status'] == 'scheduled') == 2
assert dash['activeAssignmentCount'] == sum(x['activeAssignmentCount'] for x in files['assessors-response.json']['items']) == 2
assert dash['attentionSessionCount'] == sum(x['status'] == 'scheduled' and x['missingAssignmentCount'] > 0 for x in post_bulk) == 2
assert dash['upcomingSessions'] == post_bulk
dates = [time(x['startsAt'] or x['deadline']) for x in dash['upcomingSessions']]
assert dates == sorted(dates) and all(t > time(dash['asOf']) for t in dates)
closed = files['dashboard-completed-response.json']
_, submission, resit = post_bulk
assert closed == dict(dash, asOf='2026-12-22T10:00:00Z', missingAssignmentCount=1, attentionSessionCount=1,
                      upcomingSessions=[submission, resit])
assert files['sessions-missing-response.json'] == dict(items=[resit], totalCount=1, asOf=closed['asOf'])
assert files['sessions-attention-response.json'] == dict(items=[
    dict(resit, attentionReasons=['missing'])], totalCount=closed['attentionSessionCount'], asOf=closed['asOf'])
for a in files['assessors-response.json']['items']:
    assert a['isCertified'] and len({x['assessmentId'] for x in a['qualifiedAssessments']}) == len(a['qualifiedAssessments'])
    assert a['assessorId'] != mutation['assessorId']
candidates = files['replacement-candidates-response.json']
original_assessor = files['assignment-request.json']['items'][0]['assessorId']
assert candidates['activeAssignmentId'] == files['assignment-result.json']['results'][0]['assignmentId']
assert all(x['assessorId'] != original_assessor for x in candidates['items'])
history = files['history-response.json']
old, new = history['assignments']
assert old['assignmentId'] != new['assignmentId'] and old['endedAt'] == new['startedAt']
assert old['participationId'] == new['participationId'] == history['participationId']
assert all(x['endedAt'] is not None for x in history['assignments'])
assert [x['action'] for x in history['audit']] == ['created', 'replaced', 'terminated']
detail = files['participation-details-response.json']['participation']
assert detail['activeAssignment'] is None and detail['revision'] == history['revision'] == 3
assert files['resit-participations-response.json']['items'][0]['revision'] == 0
events = {}
revision_events = {}
for obj in files.values():
    def check_transfers(node):
        if isinstance(node, dict):
            if 'eventId' in node and 'retryAllowed' in node:
                state = node['status']
                if state == 'notApplicable':
                    assert node['revision'] == 0 and node['eventId'] is None
                else:
                    assert node['revision'] > 0 and node['eventId'] is not None
                    pair = (node['participationId'], node['revision'])
                    assert events.setdefault(node['eventId'], pair) == pair
                    assert revision_events.setdefault(pair, node['eventId']) == node['eventId'], ('More than one event for a revision', pair)
                assert node['retryAllowed'] == (state in {'failed', 'unconfirmed'})
                if state in {'pendingPublication', 'awaitingFeedback', 'confirmed', 'notApplicable'}:
                    assert node['errorCode'] is None
            for value in node.values():
                check_transfers(value)
        elif isinstance(node, list):
            for value in node:
                check_transfers(value)
    check_transfers(obj)
retry = files['transfer-retry-response.json']
pending = files['transfer-pending-response.json']
assert (retry['eventId'], retry['revision']) == (pending['eventId'], pending['revision'])
assert retry['status'] == 'pendingPublication' and retry['feedbackReceivedAt'] is None
# All unfiltered reads must retain every resource in the requesting user's scope.
users = {u['userId']: u for u in files['users-response.json']['items']}
def domain_for_participation(pid):
    return assessments[sessions[participations[pid]['sessionId']]['assessmentId']]['domainId']
for exchange in m['exchanges']:
    response = files[exchange['responseFile']]
    if exchange['responseType'] == 'SessionsResponse':
        expected_domain = users[exchange['headers']['X-Demo-User-Id']]['domain']['domainId']
        expected_ids = {v['sessionId'] for v in sessions.values() if assessments[v['assessmentId']]['domainId'] == expected_domain}
        if '?' in exchange['route']:
            assert exchange['scenario'] == 'afterCompletion'
            selected = {'/api/sessions?selection=missing': [resit], '/api/sessions?selection=attention': [resit]}
            filtered_ids = {s['sessionId'] for s in selected[exchange['route']]}
            assert filtered_ids <= expected_ids
            expected_ids = filtered_ids
        assert response['totalCount'] == len(response['items']) == len(expected_ids), ('Incomplete scoped session collection', exchange['name'])
        assert {v['sessionId'] for v in response['items']} == expected_ids, exchange['name']
        for item in response['items']:
            assert item['domain']['domainId'] == expected_domain
    if exchange['responseType'] == 'ParticipationsResponse':
        expected_domain = users[exchange['headers']['X-Demo-User-Id']]['domain']['domainId']
        assert response['session']['domain']['domainId'] == expected_domain
        assert all(domain_for_participation(x['participationId']) == expected_domain for x in response['items'])
incomplete = files['sessions-incomplete-response.json']['items']
assert len(incomplete) == len(base_sessions) == 3
assert incomplete[0]['sourceInformation'] == 'incomplete'
assert incomplete[1:] == base_sessions[1:], 'Unaffected scoped sessions must stay complete and unchanged'

# Existing cross-domain participation shares StudentId but never authorization.
foreign_request = files['out-of-domain-request.json']['items'][0]
foreign_pid = foreign_request['participationId']
local_pid = files['assignment-request.json']['items'][0]['participationId']
assert foreign_pid in participations
assert participations[foreign_pid]['studentId'] == participations[local_pid]['studentId']
assert domain_for_participation(foreign_pid) != domain_for_participation(local_pid)
foreign_read = files['business-participations-response.json']
assert foreign_read['items'][0]['participationId'] == foreign_pid
assert files['out-of-domain-result.json']['results'][0]['errorCode'] == 'resourceNotFound'
foreign_gets = [e for e in m['exchanges'] if e['method'] == 'GET' and e['route'].startswith('/api/participations/' + foreign_pid)]
assert len(foreign_gets) == 4
for e in foreign_gets:
    assert e['responseStatus'] == 404
    assert files[e['responseFile']] == files['resource-not-found-response.json']
    assert users[e['headers']['X-Demo-User-Id']]['domain']['domainId'] != domain_for_participation(foreign_pid)
foreign_retry = next(e for e in m['exchanges'] if e['method'] == 'POST' and e['route'] == '/api/participations/' + foreign_pid + '/transfer/retry')
assert foreign_retry['responseStatus'] == 404 and foreign_retry['responseFile'] == 'resource-not-found-response.json'

# Failed replacement and repeated commands preserve the actual original history/event.
created = files['assignment-result.json']['results'][0]
preserved_history = files['assignment-preserved-history-response.json']
preserved_detail = files['assignment-preserved-details-response.json']['participation']
failed = files['replacement-failed-result.json']['results'][0]
failed_request = files['replacement-failed-request.json']['items'][0]
assert failed_request['replacementAssessorId'] == mutation['assessorId']
assert failed_request['expectedActiveAssignmentId'] == created['assignmentId']
assert failed_request['expectedRevision'] == created['currentRevision'] == 1
assert failed['status'] == 'failed' and failed['errorCode'] == 'assessorNotQualified'
for key in ['assignmentId', 'currentRevision', 'transfer']:
    assert failed[key] == created[key], ('Failed replacement changed original state', key)
assert len(preserved_history['assignments']) == len(preserved_history['audit']) == 1
assert preserved_history['audit'][0] == files['history-response.json']['audit'][0]
active = preserved_history['assignments'][0]
assert active == preserved_detail['activeAssignment']
assert active['assignmentId'] == created['assignmentId'] and active['endedAt'] is None
assert active['endedBy'] is None and active['endReason'] is None
assert preserved_detail['assignmentValidity'] == 'valid'
assert preserved_detail['revision'] == preserved_history['revision'] == created['currentRevision']
assert preserved_detail['transfer'] == created['transfer']
original_assessor_id = active['assessor']['assessorId']
assert assessors[original_assessor_id]['isCertified']
original_assessment_id = sessions[participations[local_pid]['sessionId']]['assessmentId']
assert any(q['assessorId'] == original_assessor_id and q['assessmentId'] == original_assessment_id and q['isQualified'] for q in facts['qualifications'])
repeated = next(e for e in m['exchanges'] if e['name'] == 'Repeat processed command after restart')
original = next(e for e in m['exchanges'] if e['name'] == 'Individual create')
assert repeated['headers'] == original['headers'] and repeated['requestFile'] == original['requestFile']
repeat_result = files[repeated['responseFile']]
assert repeat_result['summary']['processedCount'] == 0
assert repeat_result['results'][0]['errorCode'] == 'revisionConflict'
for key in ['assignmentId', 'currentRevision', 'transfer']:
    assert repeat_result['results'][0][key] == created[key], ('Repeated request changed state', key)

# Interrupted bulk recovery uses authoritative persisted rows, not saved HTTP replies.
interruption = m['interruptedBulk']
initial_rows = files[interruption['originalRequestFile']]['items']
read_rows = {x['participationId']: x for x in files[interruption['stateFile']]['items']}
recovery_rows = files[interruption['recoveryRequestFile']]['items']
recovery_result = files[interruption['recoveryResultFile']]
final_rows = {x['participationId']: x for x in files[interruption['finalStateFile']]['items']}
assert interruption['responseLost'] is True
committed = {initial_rows[i]['participationId'] for i in interruption['committedRowIndexes']}
outstanding = {initial_rows[i]['participationId'] for i in interruption['outstandingRowIndexes']}
assert committed.isdisjoint(outstanding) and committed | outstanding == {r['participationId'] for r in initial_rows}
assert {r['participationId'] for r in recovery_rows} == outstanding
assert recovery_result['requestId'] != interruption['originalKey']
assert all(row['status'] == 'processed' for row in recovery_result['results'])
for pid in committed:
    assert read_rows[pid] == final_rows[pid], ('Committed row changed during recovery', pid)
    assert read_rows[pid]['revision'] == 1 and read_rows[pid]['activeAssignment']['assignmentId'] == created['assignmentId']
    assert read_rows[pid]['transfer'] == created['transfer']
for row in recovery_rows:
    pid = row['participationId']
    assert read_rows[pid]['activeAssignment'] is None
    assert row['expectedRevision'] == read_rows[pid]['revision'] == 0
    assert final_rows[pid]['revision'] == 1
    assert final_rows[pid]['activeAssignment']['assessor']['assessorId'] == row['assessorId']
    assert final_rows[pid]['activeAssignment']['participationId'] == pid
    assert time(final_rows[pid]['activeAssignment']['startedAt']) > time(files[interruption['stateFile']]['asOf'])
assert len({final_rows[pid]['activeAssignment']['assignmentId'] for pid in committed | outstanding}) == 3
assert len({final_rows[pid]['transfer']['eventId'] for pid in committed | outstanding}) == 3

# Check the sequential precedence example, including unchanged timestamps after ignored feedback.
# This is a fixture assertion of the documented rules, not a production feedback handler.
current = files['transfer-pending-response.json']
seen_envelopes = set()
feedback_bodies = {}
for step in m['feedbackSequence']:
    expected = files[step['expectedTransferFile']]
    if 'currentTransferFile' in step:
        current = files[step['currentTransferFile']]
        assert current['revision'] > 1
    elif 'requestFile' in step:
        request = files[step['requestFile']]
        assert current['status'] in {'failed', 'unconfirmed'} and current['retryAllowed']
        assert (request['originalEventId'], request['expectedRevision']) == (current['eventId'], current['revision'])
        assert (expected['eventId'], expected['revision']) == (current['eventId'], current['revision'])
        assert expected['status'] == 'pendingPublication' and expected['feedbackReceivedAt'] is None
        current = expected
    else:
        envelope = step['feedback']; data = envelope['data']
        assert feedback_bodies.setdefault(envelope['eventId'], envelope) == envelope, ('Duplicate envelope identity has different data', step['name'])
        matches = (data['originalEventId'], data['participationId'], data['revision']) == (current['eventId'], current['participationId'], current['revision'])
        applicable = matches and envelope['eventId'] not in seen_envelopes and current['status'] != 'confirmed'
        assert step['applied'] == applicable, ('Feedback applicability', step['name'])
        seen_envelopes.add(envelope['eventId'])
        assert time(data['processedAt']) <= time(step['receivedAt'])
        if applicable:
            assert expected['status'] == ('confirmed' if data['status'] == 'succeeded' else 'failed')
            assert expected['feedbackReceivedAt'] == step['receivedAt']
            assert expected['lastUpdatedAt'] == step['receivedAt']
            assert expected['participationId'] == current['participationId'] and expected['revision'] == current['revision']
            current = expected
    assert expected == current, ('Ignored feedback must not change any transfer field', step['name'])
assert current == files['transfer-replaced-pending-response.json']

doc_path = repo / 'docs/contracts/http-api.md'
doc = doc_path.read_text(encoding='utf-8')
for link in re.findall(r'\]\(([^)#]+)(?:#[^)]*)?\)', doc):
    if '://' not in link:
        assert (doc_path.parent / link).exists(), ('Broken local link', link)
assert '<!--' not in doc
assert all(f'FO-AC{x:02}' in doc for x in range(1, 11))
print(f'PASS: {len(files)} JSON files parse with unique keys; {len(m["exchanges"])} exchanges fully catalogued; UUID/time/reference, source, readiness/count, revision, redaction, candidate, history, transfer, scope, repeated-command, interrupted-recovery, feedback-precedence and local-link checks passed.')
