import { assignmentDialog, studentLabel } from './assignment-dialog.js';
import { readRoster } from './roster-read.js';
import { statusLabel, transferStatus } from './assignment-status.js';
import { element } from './components.js';
import { explanations, observeRoster, retrySelected, trackTransfer } from './transfer.js';

const format = new Intl.DateTimeFormat('nl-NL', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Europe/Amsterdam' });

function button(text, action) {
  const control = element('button', text);
  control.type = 'button';
  control.onclick = action;
  return control;
}

// Each screen owns its selection and requests, including transitions within one hash route.
export function transferView({ screen, rows, session, client, scope, group, onRoster, attempts, focusFallback }) {
  const identity = item => studentLabel(item.student, attempts?.get(item.participationId));
  const entries = new Map(rows.map(row => [row, trackTransfer(row)]));
  const items = [...entries.values()];
  const controller = new AbortController();
  const signal = AbortSignal.any([scope.signal, controller.signal]);
  screen.dispose = () => controller.abort();
  let reading, initialRead, busy = false, review, summaryKey;
  let historyRequested = false;
  const panel = element('div', null, 'transfer-panel');
  const summary = element('div', null, 'transfer-summary');
  summary.setAttribute('role', 'status');
  const tools = element('div', null, 'transfer-tools');
  const notice = element('span', null, 'transfer-notice');
  notice.setAttribute('role', 'status');
  notice.tabIndex = -1;
  const select = button('Alle herstelbare selecteren', () => selectAll(true));
  const clear = button('Selectie wissen', () => selectAll(false));
  const count = element('span');
  count.setAttribute('aria-live', 'polite');
  const retry = button('Opnieuw aanbieden', confirmRetry);
  const check = button('Status controleren', () => refresh().catch(showFailure));
  retry.dataset.action = 'retryTransfer';
  check.dataset.action = 'checkTransfer';
  if (group) tools.append(select, clear, count);
  tools.append(retry);
  if (group && items.length) panel.append(summary);
  panel.append(tools, notice, check);

  function selectAll(checked) {
    for (const item of items) {
      item.selected = checked && item.allowed;
      if (item.checkbox) item.checkbox.checked = item.selected;
    }
    update();
  }

  function cell(row) {
    const item = entries.get(row);
    if (!item) return statusLabel('Geen nieuwe overdracht');
    item.cell = element('span', null, 'result-transfer');
    item.badge = element('span');
    item.cell.append(item.badge);
    if (!group) item.cell.setAttribute('role', 'status');
    item.reason = element('small');
    item.outcomeText = element('small', null, 'transfer-outcome');
    item.cell.append(item.reason, item.outcomeText);
    draw(item);
    return item.cell;
  }

  function draw(item) {
    const { kind, current, outcome, allowed } = item;
    if (item.checkbox) item.checkbox.setAttribute('aria-label', 'Selecteer overdracht van ' + identity(item));
    const key = [kind, current?.lastUpdatedAt, allowed, outcome, busy].join('|');
    if (!item.cell || item.key === key) return;
    item.key = key;
    item.badge.replaceChildren(transferStatus(kind));
    if (!group && current?.lastUpdatedAt && Number.isFinite(Date.parse(current.lastUpdatedAt))) {
      const time = element('time', format.format(new Date(current.lastUpdatedAt)));
      time.dateTime = current.lastUpdatedAt;
      item.badge.append(time);
    }
    item.reason.textContent = explanations[kind] ?? '';
    item.outcomeText.textContent = outcome;
    if (group && client && allowed && !item.checkbox) {
      const box = element('input');
      box.type = 'checkbox';
      box.setAttribute('aria-label', 'Selecteer overdracht van ' + identity(item));
      box.onchange = () => {
        item.selected = box.checked && item.allowed;
        update();
      };
      item.cell.prepend(box);
      item.checkbox = box;
    }
    if (item.checkbox) {
      item.checkbox.checked = item.selected;
      item.checkbox.disabled = busy || !allowed;
      item.checkbox.hidden = !allowed;
    }
  }

  const selection = () => items.filter(item => item.allowed && (!group || item.selected));
  function update() {
    const active = document.activeElement;
    const available = items.filter(item => item.allowed).length;
    const selected = selection().length;
    tools.hidden = !available || !client || busy;
    count.textContent = `${selected} van ${available} geselecteerd`;
    select.disabled = selected === available;
    clear.disabled = retry.disabled = !selected;
    check.hidden = !client || busy || !items.some(item => item.kind === 'unavailable');
    panel.hidden = !summary.parentNode && tools.hidden && check.hidden && !notice.textContent;
    // A second Enter during submission must not activate Back and leave the result.
    if (busy && active === retry) notice.focus({ preventScroll: true });
    else if (!busy && (active === notice || (active === retry && (tools.hidden || retry.disabled)) ||
        (active === check && check.hidden))) {
      (active === notice && !tools.hidden && !retry.disabled ? retry : focusFallback)?.focus();
    }
    review?.update();
    if (!group) return;
    const counts = new Map();
    for (const { kind } of items) counts.set(kind, (counts.get(kind) ?? 0) + 1);
    const key = JSON.stringify([...counts]);
    if (summaryKey === key) return;
    summaryKey = key;
    summary.replaceChildren(element('strong', 'Externe overdracht'));
    for (const [kind, total] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
      const label = transferStatus(kind);
      label.prepend(total + ' ');
      summary.append(label);
    }
  }

  function confirmRetry() {
    if (busy || signal.aborted || document.querySelector('dialog[open]')) return;
    const original = selection();
    if (!original.length) return;
    // Native close events are queued. Retire a closed dialog synchronously
    // before another review can own the same controls and live updates.
    review?.release();
    // Never reinstate a removed row in this confirmation, even after a second failure.
    let remaining = original;
    for (const item of original) item.selected = true;
    const { dialog, fields, status, onConfirm, confirm, cancel } = assignmentDialog({
      title: 'Overdracht opnieuw aanbieden?', titleId: 'transfer-title', session,
      confirmText: 'Opnieuw aanbieden', inlineContext: true,
    });
    fields.append(element('p', 'Alleen de bestaande registratie wordt opnieuw aan de toetsapplicatie aangeboden. De registratie blijft behouden. Er wordt geen nieuwe beoordelaar toegewezen.'));
    const list = element('ul', null, 'transfer-review');
    if (original.length > 6) list.tabIndex = 0;
    const names = original.map(() => element('li'));
    list.append(...names);
    fields.append(list);
    function updateReview() {
      remaining = remaining.filter(item => item.allowed && item.selected);
      const total = remaining.length;
      const included = new Set(remaining);
      original.forEach((item, index) => {
        names[index].hidden = !included.has(item);
        names[index].textContent = included.has(item) ? identity(item) : '';
      });
      if (!total && document.activeElement === confirm) cancel.focus();
      confirm.disabled = !total;
      status.textContent = (total < original.length ? 'De selectie is gewijzigd. ' : '') +
        (total ? `${total} ${total === 1 ? 'overdracht' : 'overdrachten'} geselecteerd.` : 'Geen herstelbare overdrachten meer.');
    }
    review = { update: updateReview, release };
    updateReview();
    cancel.onclick = () => dialog.close();
    const invalidate = () => {
      remaining = [];
      updateReview();
    };
    signal.addEventListener('abort', invalidate, { once: true });
    dialog.onclose = release;
    function release() {
      dialog.onclose = null;
      signal.removeEventListener('abort', invalidate);
      review = null;
      dialog.remove();
      if (!scope.signal.aborted && document.activeElement === document.body) {
        const back = screen.isConnected ? focusFallback : document.querySelector('.participation-details .back-button');
        const target = screen.isConnected && !tools.hidden && !retry.disabled ? retry : back;
        (busy && screen.isConnected ? notice : target)?.focus();
      }
    }
    onConfirm(() => {
      if (busy || !dialog.open || signal.aborted) return;
      const chosen = remaining;
      if (!chosen.length) return;
      dialog.close();
      run(chosen);
    });
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  }

  function showFailure() {
    if (signal.aborted) return;
    notice.textContent = 'Actualiseren is mislukt. Controleer de status opnieuw.';
    panel.hidden = check.hidden = false;
  }

  async function run(chosen) {
    busy = true;
    reading?.abort();
    notice.textContent = `0 van ${chosen.length} gecontroleerd…`;
    items.forEach(draw);
    update();
    try {
      await retrySelected(chosen, client, signal, (item, done) => {
        draw(item);
        notice.textContent = `${done} van ${chosen.length} gecontroleerd…`;
      });
      signal.throwIfAborted();
      notice.textContent = group ? `${chosen.length} gecontroleerd · zie resultaten per deelnemer` : '';
    } catch {
      if (!signal.aborted) showFailure();
      return;
    } finally {
      busy = false;
      if (!signal.aborted) {
        items.forEach(draw);
        update();
      }
    }
    await refresh().catch(showFailure);
  }

  async function refresh(options) {
    // A retry or a newer roster read can interrupt this one. Keep the profile
    // hint until a roster actually reaches the details screen.
    if (options?.refreshHistory) historyRequested = true;
    if (busy || signal.aborted) return false;
    clearTimeout(initialRead);
    reading?.abort();
    reading = new AbortController();
    const requestSignal = AbortSignal.any([signal, reading.signal]);
    const pending = client.getParticipations(session.sessionId, {}, { signal: requestSignal });
    let roster;
    try {
      roster = await readRoster(scope.signal, pending);
      if (!roster) return false;
      requestSignal.throwIfAborted();
      if (roster.session?.sessionId !== session.sessionId || roster.session.domain?.domainId !== scope.user.domain.domainId ||
          roster.items?.length !== roster.totalCount) throw new Error();
    } catch (error) {
      if (requestSignal.aborted) return false;
      if ([401, 403, 404].includes(error.status)) {
        observeRoster(items, { items: [] });
        items.forEach(draw);
        update();
      }
      throw error;
    }
    const dialog = document.querySelector('dialog[open]');
    if (dialog?.dataset.submitted) return false;
    if (!check.hidden) notice.textContent = '';
    // Let a replacement capture focus before transfer controls can disappear.
    onRoster?.(roster, historyRequested ? { ...options, refreshHistory: true } : options);
    historyRequested = false;
    if (!signal.aborted) {
      observeRoster(items, roster);
      items.forEach(draw);
      update();
    }
    if (dialog?.open) await dialog.refreshLive?.(roster);
  }

  if (client && items.length) {
    screen.refreshLive = refresh;
    // The dispatcher flushes at least every 2.4 s during a sustained burst.
    if (items.length >= 100) screen.liveDelay = 2600;
    // Publication or feedback can precede the command response.
    if (!onRoster && client.mode === 'http') {
      // Let the first live read cover this gap when it arrives promptly.
      initialRead = setTimeout(() => {
        if (!screen.returningToParticipants) refresh().catch(showFailure);
      }, screen.liveDelay ?? 900);
      signal.addEventListener('abort', () => clearTimeout(initialRead), { once: true });
    }
  }
  update();
  return { cell, panel, signal };
}
