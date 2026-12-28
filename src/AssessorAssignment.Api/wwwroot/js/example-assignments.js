import { bulkExample } from './example-bulk.js';

const collection = items => ({ items, totalCount: items.length });
const byId = (items, key) => new Map(items.map(item => [item[key], item]));
const named = ({ firstName, lastName }) => `${firstName} ${lastName}`;
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value) &&
  value !== '00000000-0000-0000-0000-000000000000';
const revision = value => (Number.isSafeInteger(value) && value >= 0) || (typeof value === 'bigint' && value >= 0n && value <= 9223372036854775807n);
const fields = {
  assign: ['participationId', 'assessorId', 'expectedRevision'],
  replace: ['participationId', 'replacementAssessorId', 'expectedActiveAssignmentId', 'expectedRevision', 'kind', 'reason'],
  terminate: ['participationId', 'expectedActiveAssignmentId', 'expectedRevision', 'reason'],
};
const feedbackModes = new Map([
  ['Normal', ['confirmed', null, false]],
  ['Failure', ['failed', 'externalProcessingFailed', true]],
  ['Silent', ['unconfirmed', 'feedbackTimeout', true]],
  ['Publication', ['failed', 'publicationFailed', false]],
  ['Awaiting', ['awaitingFeedback', null, false]],
]);
const outcomes = {
  created: 'De beoordelaar is toegewezen.',
  replaced: 'De beoordelaar is vervangen.',
  corrected: 'De toewijzing is gecorrigeerd.',
  terminated: 'De toewijzing is beëindigd.',
  unchanged: 'Deze beoordelaar is al toegewezen.',
  resourceNotFound: 'De deelname is niet beschikbaar.',
  duplicateParticipation: 'Deze deelname staat al in dit verzoek.',
  participationNotEnrolled: 'De student is niet ingetekend.',
  sessionCancelled: 'Dit toetsmoment is geannuleerd.',
  sessionCompleted: 'Dit toetsmoment is afgerond.',
  revisionConflict: 'De deelname is gewijzigd. Controleer de huidige toewijzing.',
  noActiveAssignment: 'Deze deelname heeft geen actieve toewijzing meer.',
  assignmentAlreadyExists: 'Er is al een beoordelaar toegewezen.',
  missingTerminationReason: 'Vul een reden in.',
  assessorNotFound: 'Deze beoordelaar is niet beschikbaar.',
  assessorNotCertified: 'Deze beoordelaar is niet gecertificeerd.',
  assessorNotQualified: 'Deze beoordelaar is niet bevoegd voor deze toets.',
  invalidReplacementCandidate: 'Kies een andere beoordelaar.',
};

function validCommand(action, body, key) {
  return uuid(key) && body && Object.keys(body).length === 1 && Array.isArray(body.items) && body.items.length > 0 &&
    body.items.every(item => {
      const required = fields[action];
      if (!item || Object.keys(item).length !== required.length || !required.every(field => Object.hasOwn(item, field))) return false;
      if (!uuid(item.participationId) || !revision(item.expectedRevision)) return false;
      if (action === 'assign') return uuid(item.assessorId);
      if (!uuid(item.expectedActiveAssignmentId) || typeof item.reason !== 'string') return false;
      return action === 'terminate' || (uuid(item.replacementAssessorId) && ['replace', 'correct'].includes(item.kind));
    });
}

/** In-memory example mode, initialized from the baseline source facts. */
export function createExampleAssignments({ sourceFacts, exampleClock }, users = [], feedback) {
  const example = bulkExample(sourceFacts);
  const demoUser = users.find(user => user.domain.domainId === example?.assessment.domainId);
  const demo = demoUser ? example : null;
  const { domains } = sourceFacts;
  const sessions = [...sourceFacts.sessions, ...(demo ? [demo.session] : [])];
  const assessments = [...sourceFacts.assessments, ...(demo ? [demo.assessment] : [])];
  const students = [...sourceFacts.students, ...(demo?.students ?? [])];
  const assessors = [...sourceFacts.assessors, ...(demo?.assessors ?? [])];
  const participations = [...sourceFacts.participations, ...(demo?.participations ?? [])];
  const qualifications = [...sourceFacts.qualifications, ...(demo?.qualifications ?? [])];
  const sessionById = byId(sessions, 'sessionId');
  const assessmentById = byId(assessments, 'assessmentId');
  const domainById = byId(domains, 'domainId');
  const assessorById = byId(assessors, 'assessorId');
  const studentRefs = students.map(row => ({ studentId: row.studentId, studentNumber: row.studentNumber, displayName: named(row) }));
  const studentById = byId(studentRefs, 'studentId');
  const states = new Map(participations.map(row => [row.participationId, {
    row, revision: 0, assignments: [], audit: [], transfer: transfer(row.participationId, 0, null, null),
  }]));
  const rowsForSession = id => [...states.values()].filter(state => state.row.sessionId === id);
  const assessmentFor = session => assessmentById.get(session.assessmentId);
  const inDomain = (session, user) => session && assessmentFor(session).domainId === user.domain.domainId;
  const active = state => {
    const last = state.assignments.at(-1);
    return last && !last.endedAt ? last : null;
  };
  const assessorRef = ({ assessorId, employeeNumber, ...names }) => ({ assessorId, employeeNumber, displayName: named(names) });
  const baselineTime = Date.parse(exampleClock);
  let time = baselineTime;

  function transfer(participationId, revision, eventId, lastUpdatedAt) {
    return { participationId, revision, eventId, lastUpdatedAt,
      status: eventId ? 'pendingPublication' : 'notApplicable',
      feedbackReceivedAt: null, errorCode: null, errorMessage: null, retryAllowed: false };
  }

  function assessorError(assessor, assessmentId) {
    if (!assessor) return 'assessorNotFound';
    if (!assessor.isCertified) return 'assessorNotCertified';
    if (!qualifications.some(row => row.assessorId === assessor.assessorId && row.assessmentId === assessmentId && row.isQualified)) {
      return 'assessorNotQualified';
    }
    return null;
  }

  function newAssignmentBlocker(state, session) {
    if (state.row.status !== 'enrolled') return 'participationNotEnrolled';
    if (session.status === 'cancelled') return 'sessionCancelled';
    if (session.status === 'completed') return 'sessionCompleted';
    return null;
  }

  function eligibility(state, session, purpose) {
    const current = active(state);
    const unavailableReason = newAssignmentBlocker(state, session) || (purpose === 'assign' ?
      (current ? 'assignmentAlreadyExists' : null) : (current ? null : 'noActiveAssignment'));
    const items = unavailableReason ? [] : assessors
      .filter(assessor => assessor.assessorId !== current?.assessor.assessorId && !assessorError(assessor, session.assessmentId))
      .map(assessorRef)
      .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.assessorId.localeCompare(b.assessorId));
    return { ...collection(items), unavailableReason };
  }

  function participation(state, session) {
    const { row, revision, transfer } = state;
    const { participationId, studentId, sessionId, status, isResit } = row;
    const current = active(state);
    const canAssign = eligibility(state, session, current ? 'replace' : 'assign').totalCount > 0;
    const availableActions = current ? (canAssign ? ['replace', 'correct', 'terminate'] : ['terminate']) : (canAssign ? ['assign'] : []);
    if (transfer.retryAllowed) availableActions.push('retryTransfer');
    let assignmentValidity = 'notAssigned';
    if (current) {
      const { assessorId } = current.assessor;
      const assessor = assessorById.get(assessorId);
      const qualification = qualifications.find(q => q.assessorId === assessorId && q.assessmentId === session.assessmentId);
      if (status !== 'enrolled') assignmentValidity = 'invalid';
      else if (assessor?.isCertified == null || qualification?.isQualified == null) assignmentValidity = 'unavailable';
      else assignmentValidity = assessor.isCertified && qualification.isQualified ? 'valid' : 'invalid';
    }
    return { participationId, studentId, sessionId, enrollmentStatus: status, isResit, student: studentById.get(studentId),
      revision, transfer, activeAssignment: current, availableActions, assignmentValidity };
  }

  function sessionSummary(session, rows) {
    const { domainId, ...assessment } = assessmentFor(session);
    const { sessionId, type, status, startsAt, deadline } = session;
    const timingKnown = type === 'scheduled' ? startsAt && !deadline : type === 'submission' && deadline && !startsAt;
    if (!timingKnown || rows.some(row => row.assignmentValidity === 'unavailable')) {
      return { sessionId, type, status, startsAt, deadline, assessment, domain: domainById.get(domainId),
        sourceInformation: 'incomplete', enrolledParticipantCount: null, validAssignmentCount: null,
        missingAssignmentCount: null, readiness: 'unavailable' };
    }
    const enrolledParticipantCount = rows.filter(row => row.enrollmentStatus === 'enrolled').length;
    const validAssignmentCount = rows.filter(row => row.assignmentValidity === 'valid').length;
    const missingAssignmentCount = enrolledParticipantCount - validAssignmentCount;
    let readiness = 'noParticipants';
    if (enrolledParticipantCount) {
      readiness = validAssignmentCount === 0 ? 'notAssigned' : (missingAssignmentCount ? 'partiallyAssigned' : 'fullyAssigned');
    }
    return { sessionId, type, status, startsAt, deadline, assessment, domain: domainById.get(domainId), sourceInformation: 'complete',
      enrolledParticipantCount, validAssignmentCount, missingAssignmentCount, readiness };
  }

  const sessionRows = session => rowsForSession(session.sessionId).map(state => participation(state, session))
    .sort((a, b) => a.student.studentNumber.localeCompare(b.student.studentNumber) || a.participationId.localeCompare(b.participationId));
  const asOf = () => time === baselineTime ? exampleClock : new Date(time).toISOString();

  function overview(user) {
    return sessions.filter(session => inDomain(session, user))
      .sort((a, b) => Date.parse(a.startsAt ?? a.deadline) - Date.parse(b.startsAt ?? b.deadline) ||
        a.sessionId.localeCompare(b.sessionId))
      .map(session => {
        const rows = sessionRows(session);
        const item = sessionSummary(session, rows);
        const active = rows.filter(r => r.activeAssignment).length;
        const workload = item.status === 'scheduled' ? item.missingAssignmentCount : 0;
        const reasons = [];
        if (workload > 0) reasons.push('missing');
        if (item.status === 'completed' && item.missingAssignmentCount > 0) reasons.push('historicalMissing');
        if (item.sourceInformation !== 'complete') reasons.push('unavailable');
        if (rows.some(r => r.assignmentValidity === 'invalid')) reasons.push('invalid');
        for (const status of ['failed', 'unconfirmed']) {
          if (rows.some(r => r.transfer.status === status)) reasons.push(status);
        }
        return { item, active, workload, reasons };
      });
  }

  function rowResult(state, rowIndex, status, code, message = code) {
    return { rowIndex,
      student: state ? studentById.get(state.row.studentId) : null,
      status, errorCode: code, message: outcomes[message], assignmentId: state ? active(state)?.assignmentId ?? null : null,
      currentRevision: state?.revision ?? null, transfer: state?.transfer ?? null };
  }

  function processRow(state, rowIndex, item, action, actor) {
    const failure = code => rowResult(state, rowIndex, 'failed', code);
    const session = sessionById.get(state.row.sessionId);
    const current = active(state);
    if (item.expectedRevision !== state.revision) return failure('revisionConflict');
    if (action !== 'assign') {
      if (!current) return failure('noActiveAssignment');
      if (item.expectedActiveAssignmentId.toLowerCase() !== current.assignmentId) return failure('revisionConflict');
      if (!item.reason.trim()) return failure('missingTerminationReason');
    }
    let assessor;
    if (action !== 'terminate') {
      const assessorId = (action === 'assign' ? item.assessorId : item.replacementAssessorId).toLowerCase();
      assessor = assessorById.get(assessorId);
      const blocker = newAssignmentBlocker(state, session) || assessorError(assessor, session.assessmentId);
      if (blocker) return failure(blocker);
      if (action === 'assign' && current) return current.assessor.assessorId === assessorId ?
        rowResult(state, rowIndex, 'unchanged', null, 'unchanged') : failure('assignmentAlreadyExists');
      if (assessorId === current?.assessor.assessorId) return failure('invalidReplacementCandidate');
    }

    time += 1000;
    const occurredAt = asOf();
    const { participationId } = state.row;
    const replacement = assessor ? { assignmentId: crypto.randomUUID(), participationId, assessor: assessorRef(assessor),
      startedAt: occurredAt, assignedBy: actor, endedAt: null, endedBy: null, endReason: null } : null;
    const reason = action === 'assign' ? null : item.reason.trim();
    const auditAction = { assign: 'created', terminate: 'terminated', replace: item.kind === 'correct' ? 'corrected' : 'replaced' }[action];
    const audit = {
      auditId: crypto.randomUUID(), assignmentId: (replacement ?? current).assignmentId,
      action: auditAction, actor, occurredAt, reason, sourceEventId: null,
    };
    const nextRevision = state.revision + 1;
    const nextTransfer = transfer(participationId, nextRevision, crypto.randomUUID(), occurredAt);
    if (current) state.assignments[state.assignments.length - 1] = {
      ...current, endedAt: occurredAt, endedBy: actor, endReason: reason,
    };
    if (replacement) state.assignments.push(replacement);
    state.audit.push(audit);
    state.revision = nextRevision;
    state.transfer = nextTransfer;
    // Explicit demo modes simulate a consumer. The default fixture stays pending.
    const mode = feedback === 'Mixed' ? ['Normal', 'Failure', 'Silent', 'Publication', 'Awaiting'][rowIndex % 5] : feedback;
    const outcome = feedbackModes.get(mode);
    if (outcome) {
      const [status, errorCode, retryAllowed] = outcome;
      Object.assign(nextTransfer, { status, errorCode, retryAllowed,
        feedbackReceivedAt: ['Normal', 'Failure'].includes(mode) ? occurredAt : null });
    }
    return rowResult(state, rowIndex, 'processed', null, auditAction);
  }

  if (demo) {
    const { userId, displayName } = demoUser;
    const actor = { type: 'demoUser', userId, displayName };
    time -= demo.seeded.length * 1000;
    for (const [index, item] of demo.seeded.entries()) processRow(states.get(item.participationId), index, item, 'assign', actor);
  }

  return {
    assessorOverview(user, q) {
      const counts = new Map();
      for (const state of states.values()) {
        const id = active(state)?.assessor.assessorId;
        if (id && inDomain(sessionById.get(state.row.sessionId), user)) {
          counts.set(id, (counts.get(id) ?? 0) + 1);
        }
      }
      const search = q.trim().toLowerCase();
      const scoped = assessments.filter(a => a.domainId === user.domain.domainId)
        .sort((a, b) => a.code.localeCompare(b.code) || a.assessmentId.localeCompare(b.assessmentId));
      const items = [];
      for (const assessor of assessors) {
        const profile = assessorRef(assessor);
        if (![profile.displayName, profile.employeeNumber].some(value => value.toLowerCase().includes(search))) continue;
        const qualified = new Map();
        for (const { assessmentId, code, name } of scoped) {
          if (!assessorError(assessor, assessmentId) && !qualified.has(code.toLowerCase())) {
            qualified.set(code.toLowerCase(), { assessmentId, code, name });
          }
        }
        if (qualified.size) items.push({ ...profile, isCertified: assessor.isCertified,
          qualifiedAssessments: [...qualified.values()], activeAssignmentCount: counts.get(profile.assessorId) ?? 0 });
      }
      items.sort((a, b) => a.displayName.localeCompare(b.displayName) || a.assessorId.localeCompare(b.assessorId));
      return { ...collection(items), asOf: asOf() };
    },
    dashboard(user) {
      const entries = overview(user);
      if (!entries.length) return null;
      const items = entries.map(e => e.item);
      const complete = items.every(item => item.sourceInformation === 'complete');
      return { domain: user.domain, asOf: asOf(), sourceInformation: complete ? 'complete' : 'incomplete', sessionCount: items.length,
        activeAssignmentCount: entries.reduce((total, e) => total + e.active, 0),
        validAssignmentCount: complete ? items.reduce((total, item) => total + item.validAssignmentCount, 0) : null,
        missingAssignmentCount: entries.some(e => e.workload == null) ? null : entries.reduce((total, e) => total + e.workload, 0),
        attentionSessionCount: entries.filter(e => e.reasons.length).length,
        upcomingSessions: items.filter(s => s.status === 'scheduled' && s.sourceInformation === 'complete' &&
          Date.parse(s.type === 'submission' ? s.deadline : s.startsAt) > time).slice(0, 3) };
    },
    sessions(user, selection) {
      const entries = overview(user);
      const items = entries.filter(e => !selection || (selection === 'active' ? e.active :
        selection === 'missing' ? e.workload > 0 : e.reasons.length))
        .map(e => selection === 'attention' ? { ...e.item, attentionReasons: e.reasons } : e.item);
      if (!entries.length && selection) return null;
      return { ...collection(items), asOf: asOf() };
    },
    participations(id, user) {
      const session = sessionById.get(id.toLowerCase());
      if (!inDomain(session, user)) return null;
      const items = sessionRows(session);
      return { session: sessionSummary(session, items), ...collection(items), asOf: asOf() };
    },
    details(id, user) {
      const state = states.get(id.toLowerCase());
      const session = sessionById.get(state?.row.sessionId);
      if (!inDomain(session, user)) return null;
      return { session: sessionSummary(session, sessionRows(session)), participation: participation(state, session), asOf: asOf() };
    },
    history(id, user) {
      const state = states.get(id.toLowerCase());
      if (!inDomain(sessionById.get(state?.row.sessionId), user)) return null;
      const { row, revision, assignments, audit } = state;
      return { participationId: row.participationId, student: studentById.get(row.studentId), revision, assignments, audit };
    },
    candidates(id, purpose, user) {
      const state = states.get(id.toLowerCase());
      const session = sessionById.get(state?.row.sessionId);
      if (!inDomain(session, user)) return null;
      return { participationId: id, purpose, currentRevision: state.revision, activeAssignmentId: active(state)?.assignmentId ?? null,
        ...eligibility(state, session, purpose) };
    },
    retry(id, body, key, user) {
      const state = states.get(id.toLowerCase());
      if (!inDomain(sessionById.get(state?.row.sessionId), user) || !uuid(key) || !uuid(body?.originalEventId) ||
          !revision(body.expectedRevision) || Object.keys(body).length !== 2) return null;
      if (state.revision !== body.expectedRevision) return { code: 'revisionConflict' };
      const { eventId, participationId } = state.transfer;
      if (eventId !== body.originalEventId || !state.transfer.retryAllowed) return { code: 'transferRetryNotAllowed' };
      time += 1000;
      const pending = transfer(participationId, state.revision, eventId, asOf());
      // The next read observes successful feedback for the same event.
      state.transfer = { ...pending, status: 'confirmed', feedbackReceivedAt: asOf() };
      return pending;
    },
    command(action, body, key, user) {
      if (!validCommand(action, body, key)) return null;
      const actor = { type: 'demoUser', userId: user.userId, displayName: user.displayName };
      const seen = new Set();
      const summary = { totalSubmitted: body.items.length, processedCount: 0, unchangedCount: 0, skippedCount: 0, failedCount: 0 };
      const results = body.items.map((item, index) => {
        const id = item.participationId.toLowerCase();
        const state = states.get(id);
        const scoped = inDomain(sessionById.get(state?.row.sessionId), user) ? state : null;
        const result = seen.has(id) ? rowResult(scoped, index, 'skipped', 'duplicateParticipation') :
          (scoped ? processRow(scoped, index, item, action, actor) : rowResult(null, index, 'failed', 'resourceNotFound'));
        seen.add(id);
        summary[`${result.status}Count`]++;
        return { ...result, participationId: item.participationId };
      });
      return { requestId: key, summary, results };
    },
  };
}
