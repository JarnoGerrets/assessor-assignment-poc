// D06 uses only the running hosts. The two browsers stay on S08 and S06 respectively.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const employee = '72b0aaa0-c725-e98e-7994-baa900ff8162';
const control = '898fb7cc-de2e-fa9b-a537-eadb13e93cd3';
const resit = '3aab019d-61a0-d17b-28e3-996e779fb2da';
const submit = 'dialog [type=submit]';
const retry = '.transfer-tools button:last-child';
const labels = { confirmed: 'Bevestigd', failed: 'Verwerking mislukt', unconfirmed: 'Bevestiging uitgebleven' };
const cases = { Normal: 'confirmed', Failure: 'failed', Silent: 'unconfirmed' };
const one = rows => {
  assert.equal(rows.length, 1, JSON.stringify(rows));
  return rows[0];
};
// MariaDB keeps UTC ticks. Avoid rounding the 64-bit counters before subtracting the epoch.
const utc = ticks => Number((BigInt(ticks) - 621355968000000000n) / 10000n);
const activity = async consumer => {
  const response = await fetch(consumer.url + '/api/state', { signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200);
  return response.json();
};
const functional = db => [db.Assignments, db.AssignmentRevisions, db.AssignmentAuditLogs];
const visible = (page, status) => page.locator('.result-transfer .status-label')
  .filter({ hasText: labels[status] }).waitFor({ timeout: 20000 });

export async function exchange({ A, B, api, consumer, student, assessor, call, mutate, wait, row, openAssign,
  output, snapshot }) {
  const a = A.page, b = B.page;
  const report = { chromium: a.context().browser().version(), steps: [], sources: [] };
  const state = () => activity(consumer);
  const mode = async name => {
    const response = await fetch(consumer.url + '/api/mode/' + name, { method: 'POST', signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    assert.equal((await state()).mode, name);
  };
  const shot = (page, name) => page.screenshot({ path: join(output, 'exchange-' + name + '.png') });
  const sessions = (await call('sessions')).items;
  const demoDate = process.env.Demo__ReferenceDate;
  const checkDemoDate = async () => {
    if (!demoDate) return;
    const dashboard = await call('dashboard');
    assert.equal(dashboard.demoReferenceDate, demoDate);
    assert.ok(Math.abs(Date.parse(dashboard.asOf) - Date.now()) < 30000);
  };
  await checkDemoDate();
  const first = one(sessions.filter(s => s.sessionId === '237d0400-a552-528f-c5c3-b0015773b838'));
  const second = one(sessions.filter(s => s.sessionId === 'a84bdec6-4d71-0327-872f-1dfbfdd0fe4e'));
  assert.notEqual(first.assessment.assessmentId, second.assessment.assessmentId);
  const roster = async session => (await call('sessions/' + session.sessionId + '/participations')).items;
  const enrolled = (await roster(first)).filter(p => p.enrollmentStatus === 'enrolled');
  const other = one(enrolled.filter(p => p.participationId === control));
  const target = one((await roster(second)).filter(p => p.participationId === resit));
  assert.equal(other.studentId, target.studentId);
  assert.ok(target.isResit);
  const silent = one(enrolled.filter(p => p.participationId === '18f27933-f57a-c7d2-3120-cac3d1082eeb'));
  assert.equal((await state()).received, 0);
  assert.deepEqual(functional(snapshot()), [[], [], []]);

  async function visit(session, person, active = false) {
    for (const page of [a, b]) {
      await page.goto(api.url + '/#toetsmomenten');
      await page.click('.session-row-link[href="#toetsmomenten/' + session.sessionId + '"]');
      await page.waitForSelector(row(person.participationId));
    }
    await b.click(row(person.participationId) + ' button');
    await b.waitForSelector('.details-current');
    if (active) return visible(b, 'confirmed');
    await b.getByText('Geen beoordelaar toegewezen', { exact: true }).waitFor();
  }

  async function inspect(label, session, person, assignment, revision, status, result, observed, source = null) {
    const id = person.participationId;
    const history = await call('participations/' + id + '/history');
    const transfer = await call('participations/' + id + '/transfer');
    assert.equal(history.revision, revision);
    assert.equal(history.audit.length, revision);
    const recorded = one(history.assignments.filter(r => r.assignmentId === assignment));
    assert.equal(recorded.assessor.assessorId, employee);
    assert.equal(!!recorded.endedAt, !!source);
    assert.equal(transfer.participationId, id);
    assert.equal(transfer.status, status);
    assert.equal(transfer.revision, revision);
    assert.equal(transfer.retryAllowed, status !== 'confirmed');
    const db = snapshot();
    const local = one(db.Assignments.filter(r => r.Id === assignment));
    assert.equal(local.ParticipationId, id);
    assert.equal(local.AssessorId, employee);
    assert.equal(!!local.EndedAt, !!source);
    assert.equal(one(db.AssignmentRevisions.filter(r => r.ParticipationId === id)).Revision, revision);
    const audit = one(db.AssignmentAuditLogs.filter(r => r.AssignmentId === assignment &&
      r.SourceEventId === (source?.eventId ?? null)));
    assert.equal(audit.PerformedAt, source ? local.EndedAt : local.StartedAt);
    if (source) {
      assert.equal(local.EndReason, source.reason);
      assert.equal(audit.Reason, source.reason);
      assert.equal(audit.PerformedBy, 'system:source-revalidation');
    }
    const message = one(db.OutboxMessages.filter(r => r.ParticipationId === id && r.Revision === revision));
    const eventId = message.EventId;
    const envelope = JSON.parse(message.Payload);
    assert.ok(message.PublishedAt && !message.LastError);
    assert.equal(transfer.eventId, eventId);
    assert.equal(envelope.eventId, eventId);
    assert.equal(envelope.eventType, 'AssignmentStateChanged');
    assert.ok(Math.abs(Date.parse(envelope.occurredAt) - utc(audit.PerformedAt)) < 1000);
    assert.ok(Math.abs(utc(audit.PerformedAt) - observed) < 30000);
    await checkDemoDate();
    const expected = { participationId: id, studentId: person.studentId, sessionId: session.sessionId,
      activeAssignmentId: source ? null : assignment, assessorId: source ? null : employee,
      assignmentRequirementMet: !source, revision };
    assert.deepEqual(envelope.data, expected);
    const current = await state();
    const attempts = current.activity.filter(r => r.eventId === eventId);
    const latest = attempts[0];
    assert.equal(latest.participationId, id);
    assert.equal(latest.revision, revision);
    assert.equal(latest.status, result);
    const applied = current.assignments.filter(r => r.participationId === id);
    assert.deepEqual(applied, status === 'failed' ? [] : [expected]);
    const replies = db.FeedbackReceipts.filter(r => r.OriginalEventId === eventId);
    assert.ok(replies.every(r => r.ParticipationId === id && r.Revision === revision));
    const reply = replies.find(r => r.ReceivedAt === message.FeedbackReceivedAt);
    if (status === 'unconfirmed') {
      assert.equal(transfer.errorCode, 'feedbackTimeout');
      assert.equal(replies.length, 0);
      assert.equal(message.FeedbackReceivedAt, null);
      assert.equal(Date.parse(transfer.lastUpdatedAt) - utc(message.PublishedAt), 4000);
      assert.ok(observed >= Date.parse(transfer.lastUpdatedAt));
    } else {
      assert.equal(Boolean(reply.Succeeded), status === 'confirmed');
      assert.equal(Boolean(message.FeedbackError), status === 'failed');
      if (status === 'failed') assert.equal(transfer.errorCode, 'externalProcessingFailed');
    }
    const start = utc(message.RetriedAt ?? message.CreatedAt);
    const ms = { published: utc(message.PublishedAt) - start, handled: Date.parse(latest.timestamp) - start,
      feedback: reply ? utc(reply.ReceivedAt) - start : null, visible: observed - start };
    report.steps.push({ label, participationId: id, sessionId: session.sessionId,
      assessmentId: session.assessment.assessmentId, studentId: person.studentId, assessorId: employee,
      assignment, revision, auditId: audit.Id, eventId, sourceEventId: source?.eventId, reason: source?.reason,
      feedbackId: reply?.EventId, status, result, screen: labels[status], startUtc: new Date(start).toISOString(), ms });
    console.log('PASS', label, revision, status, result, ms);
    return { db, history, message, attempts, current };
  }

  async function assign(label, session, person, processing, revision = 1) {
    await mode(processing);
    await visit(session, person);
    await openAssign(a, person.participationId);
    await a.selectOption('#assignment-assessor', employee);
    B.stats.changes.length = B.stats.reads.length = 0;
    const sent = a.waitForResponse(r => r.url().endsWith('/api/assignments') && r.request().method() === 'POST');
    await a.click(submit);
    const local = one((await (await sent).json()).results);
    assert.equal(local.status, 'processed');
    assert.equal(local.currentRevision, revision);
    assert.equal(local.transfer.status, 'pendingPublication');
    const status = cases[processing];
    await Promise.all([visible(a, status), visible(b, status)]);
    const observed = Date.now();
    assert.ok(B.stats.changes.some(change => change.sessionIds.includes(session.sessionId)));
    assert.ok(B.stats.reads.includes('/api/sessions/' + session.sessionId + '/participations'));
    const result = { Normal: 'Processed', Failure: 'Failed', Silent: 'Unconfirmed' }[processing];
    const check = (name, status, result, time) =>
      inspect(name, session, person, local.assignmentId, revision, status, result, time);
    const before = await check(label, status, result, observed);
    assert.equal(before.message.EventId, local.transfer.eventId);
    assert.equal(before.attempts.length, 1);
    await shot(a, label);
    if (label === 'A') await shot(b, 'A-details');
    if (processing === 'Normal') return before;

    await mode('Normal');
    await a.click(retry);
    await a.click(submit);
    await Promise.all([visible(a, 'confirmed'), visible(b, 'confirmed')]);
    const after = await check(label + '-recovered', 'confirmed', processing === 'Silent' ? 'Ignored' : 'Processed', Date.now());
    assert.deepEqual(after.history, before.history);
    assert.deepEqual(functional(after.db), functional(before.db));
    assert.equal(after.message.Payload, before.message.Payload);
    assert.equal(after.db.OutboxMessages.length, before.db.OutboxMessages.length);
    assert.equal(after.attempts.length, 2);
    assert.equal(after.current.processed - before.current.processed, processing === 'Silent' ? 0 : 1);
    if (processing === 'Silent') assert.deepEqual(after.current.assignments, before.current.assignments);
    await shot(a, label + '-recovered');
    return after;
  }

  async function close(label, source, path, topic, kind, reason) {
    const db = snapshot();
    const id = one(db.Assignments.filter(r => r.ParticipationId === resit && !r.EndedAt)).Id;
    const revision = one(db.AssignmentRevisions.filter(r => r.ParticipationId === resit)).Revision + 1;
    const change = async enabled => {
      const event = await mutate(source, path, enabled);
      assert.equal(event.eventType, kind);
      assert.ok(api.child.log.includes('Completed ' + topic + ' message ' + event.eventId));
      report.sources.push({ label, enabled, ...event });
      return event;
    };
    B.stats.changes.length = 0;
    const event = await change(false);
    await b.getByText('Geen beoordelaar toegewezen', { exact: true }).waitFor();
    await visible(b, 'confirmed');
    const ended = await inspect(label, second, target, id, revision, 'confirmed', 'Processed', Date.now(),
      { eventId: event.eventId, reason });
    assert.ok(B.stats.changes.some(change => change.sessionIds.includes(second.sessionId)));
    const controls = data => data.Assignments.filter(r => r.Id !== id);
    assert.deepEqual(controls(ended.db), controls(db));
    assert.equal(ended.db.AssignmentAuditLogs.length, db.AssignmentAuditLogs.length + 1);
    assert.equal(ended.db.OutboxMessages.length, db.OutboxMessages.length + 1);
    for (const table of ['AssignmentAuditLogs', 'OutboxMessages', 'FeedbackReceipts']) {
      const key = table === 'AssignmentAuditLogs' ? 'Id' : 'EventId';
      for (const prior of db[table]) assert.deepEqual(one(ended.db[table].filter(r => r[key] === prior[key])), prior);
    }
    const unaffected = data => data.AssignmentRevisions.filter(r => r.ParticipationId !== resit);
    assert.deepEqual(unaffected(ended.db), unaffected(db));
    if (source === student) await b.getByText('Uitgetekend', { exact: true }).waitFor();
    await b.click('.details-history summary');
    await b.click('.details-audit summary');
    await b.locator('.details-audit').getByText(reason, { exact: true }).waitFor();
    await shot(b, label);
    const eligible = async () => (await call('participations/' + resit + '/candidates')).items
      .some(c => c.assessorId === employee);
    if (source === assessor) assert.equal(await eligible(), false);
    await change(true);
    await wait(eligible);
    assert.deepEqual(snapshot(), ended.db);
    assert.deepEqual(await state(), ended.current);
    const restored = one((await roster(second)).filter(p => p.participationId === resit));
    assert.equal(restored.enrollmentStatus, 'enrolled');
    assert.equal(restored.activeAssignment, null);
    assert.equal(restored.revision, revision);
    assert.ok(await b.getByText('Geen beoordelaar toegewezen', { exact: true }).isVisible());
    console.log('PASS', label, 'restored source, no reactivation');
  }

  const original = await assign('A', first, other, 'Normal');
  await assign('B', second, target, 'Failure');
  await assign('C', first, silent, 'Silent');
  await visit(second, target, true);
  await close('D', student, 'participations/' + resit + '/enrollment',
    'student-events', 'ParticipationUpserted', 'Participation withdrawn');
  await assign('E-start', second, target, 'Normal', 3);
  await close('E', assessor, 'assessors/' + employee + '/qualifications/' + second.assessment.assessmentId,
    'assessor-events', 'AssessorQualificationUpserted', 'Assessment qualification revoked');

  const db = snapshot();
  const current = await state();
  assert.equal(db.Assignments.filter(r => !r.EndedAt).length, 2);
  assert.deepEqual(db.AssignmentRevisions.map(r => r.Revision).sort(), [1, 1, 4]);
  assert.equal(db.FeedbackReceipts.filter(r => !r.Succeeded).length, 1);
  assert.equal(new Set(db.OutboxMessages.map(r => r.EventId)).size, 6);
  assert.deepEqual(await call('participations/' + control + '/history'), original.history);
  assert.deepEqual(one(db.OutboxMessages.filter(r => r.ParticipationId === control)), original.message);
  assert.deepEqual(one(current.assignments.filter(r => r.participationId === control)), one(original.current.assignments));
  assert.equal(new Set(report.sources.map(e => e.eventId)).size, 4);
  const { received, processed, failed, ignored, activeAssignments } = current;
  report.counts = { received, processed, failed, ignored, activeAssignments, assignments: db.Assignments.length,
    audits: db.AssignmentAuditLogs.length, messages: db.OutboxMessages.length, receipts: db.FeedbackReceipts.length };
  assert.deepEqual(report.counts, { received: 8, processed: 6, failed: 1, ignored: 1, activeAssignments: 2,
    assignments: 4, audits: 6, messages: 6, receipts: 7 });
  assert.ok(db.OutboxMessages.every(r => r.FeedbackReceivedAt && !r.FeedbackError));
  writeFileSync(join(output, 'exchange.json'), JSON.stringify(report, null, 2));
  console.log('PASS D06', report.counts);
}
