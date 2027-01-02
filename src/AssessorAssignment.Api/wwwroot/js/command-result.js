import { invalidResult } from './assignment-messages.js';

const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const sameId = (a, b) => uuid(a) && uuid(b) && a.toLowerCase() === b.toLowerCase();
const sameOptionalId = (a, b) => a == null && b == null || sameId(a, b);
const revision = value => Number.isSafeInteger(value) && value >= 0 ||
  typeof value === 'bigint' && value >= 0n && value <= 9223372036854775807n;
const text = value => typeof value === 'string' && value.trim().length > 0;

function validTransfer(transfer, participationId, currentRevision) {
  if (!sameId(transfer?.participationId, participationId) || transfer.revision !== currentRevision ||
      typeof transfer.retryAllowed !== 'boolean') return false;
  if (currentRevision === 0) {
    return transfer.status === 'notApplicable' && transfer.eventId === null && !transfer.retryAllowed;
  }
  if (!uuid(transfer.eventId)) return false;
  const { status, errorCode, retryAllowed } = transfer;
  if (status === 'failed') return retryAllowed ? errorCode === 'externalProcessingFailed' : errorCode === 'publicationFailed';
  if (status === 'unconfirmed') return retryAllowed && errorCode === 'feedbackTimeout';
  return ['pendingPublication', 'awaitingFeedback', 'confirmed'].includes(status) && !retryAllowed && errorCode == null;
}

function validProjection({ student, assignmentId, currentRevision, transfer, participationId, status, errorCode }) {
  const failedOrSkipped = status === 'failed' || status === 'skipped';
  if (errorCode === 'resourceNotFound') {
    return student === null && assignmentId === null && currentRevision === null && transfer === null;
  }
  if (assignmentId !== null && !uuid(assignmentId)) return false;
  if (currentRevision === null) {
    return status === 'skipped' && student === null && transfer === null && assignmentId === null;
  } else if (!revision(currentRevision) ||
      (transfer === null ? !failedOrSkipped : !validTransfer(transfer, participationId, currentRevision))) return false;
  if (student === null) return failedOrSkipped;
  return uuid(student?.studentId) && text(student.studentNumber) && text(student.displayName);
}

function validOutcome(row, item, action, previous) {
  const { status, errorCode, assignmentId, currentRevision } = row;
  if (previous) {
    return status === 'skipped' && errorCode === 'duplicateParticipation' &&
      currentRevision === previous.currentRevision && sameOptionalId(assignmentId, previous.assignmentId) &&
      sameOptionalId(row.transfer?.eventId, previous.transfer?.eventId) &&
      (row.student === null ? previous.student === null : sameId(row.student.studentId, previous.student?.studentId));
  }
  if (status === 'failed') return text(errorCode) && errorCode !== 'duplicateParticipation';
  if (errorCode !== null || !revision(item.expectedRevision)) return false;
  if (status === 'unchanged') {
    return action === 'assign' && !!assignmentId && currentRevision > 0 && currentRevision === item.expectedRevision;
  }
  return status === 'processed' && !sameId(assignmentId, item.expectedActiveAssignmentId) &&
    (assignmentId === null) === (action === 'terminate') &&
    BigInt(currentRevision) === BigInt(item.expectedRevision) + 1n;
}

// Only assignment POSTs have a submitted command. The read-only example gallery has none.
export function commandResult(response, requestId, action, items, students) {
  const { summary, results } = response ?? {};
  if (!sameId(response?.requestId, requestId) || !Array.isArray(items) || !items.length ||
      !Array.isArray(results) || results.length !== items.length || summary?.totalSubmitted !== items.length) {
    throw new Error(invalidResult);
  }
  const counts = { processedCount: 0, unchangedCount: 0, skippedCount: 0, failedCount: 0 };
  const seen = new Map();
  for (const [index, row] of results.entries()) {
    const item = items[index];
    if (row?.rowIndex !== index || !sameId(row.participationId, item?.participationId) ||
        !text(row.message) || !validProjection(row) ||
        (students && row.student && !sameId(row.student.studentId, students.get(item.participationId.toLowerCase()))) ||
        !validOutcome(row, item, action, seen.get(item.participationId.toLowerCase()))) throw new Error(invalidResult);
    seen.set(item.participationId.toLowerCase(), row);
    counts[`${row.status}Count`]++;
    // Roster, attempt and recovery maps use the spelling of the submitted ID.
    row.participationId = item.participationId;
    if (row.transfer) row.transfer.participationId = item.participationId;
  }
  if (Object.keys(counts).some(key => counts[key] !== summary[key])) throw new Error(invalidResult);
  return response;
}
