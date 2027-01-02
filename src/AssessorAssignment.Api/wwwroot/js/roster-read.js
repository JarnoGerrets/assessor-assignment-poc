// A dialog may open after a live read started, including from Details or Results.
// The route signal scopes concurrent reads and is replaced on a user change.
const pendingReads = new WeakMap();

export function observeRosterRead(dialog, signal) {
  const pending = pendingReads.get(signal);
  if (pending) dialog.awaitRoster?.(pending);
}

export async function readRoster(signal, pending) {
  pendingReads.set(signal, pending);
  document.querySelector('dialog[open]')?.awaitRoster?.(pending);
  try {
    const roster = await pending;
    return pendingReads.get(signal) === pending && !signal.aborted ? roster : null;
  } finally {
    if (pendingReads.get(signal) === pending) pendingReads.delete(signal);
  }
}

export function validateRoster({ session, items, totalCount }, sessionId, domainId) {
  if (session?.sessionId !== sessionId || (domainId && session.domain?.domainId !== domainId) ||
      !Array.isArray(items) || totalCount !== items.length ||
      new Set(items.map(row => row.participationId?.toLowerCase())).size !== items.length ||
      items.some(row => !row.participationId || row.sessionId !== sessionId)) throw new Error('De deelnemerslijst heeft een ongeldig formaat.');
}
