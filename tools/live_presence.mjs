// LIVE_PRESENCE=1 node tools/validate_live_browser.mjs. See docs/demo/presence.md.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const sizes = [[1366, 768], [1536, 864], [1920, 1080]];
const submit = 'dialog [type=submit]';
const back = '.participants > .back-button';
const list = '.session-row-link';
const status = '.session-presence';
const bas = 'Bas heeft dit toetsmoment ook geopend.';
const jarno = 'Jarno heeft dit toetsmoment ook geopend.';
const enter = async (test, id) => {
  const prior = test.stats.presence.length;
  await test.page.evaluate(id => { location.hash = 'toetsmomenten/' + id; }, id);
  await test.page.waitForSelector('.participants');
  await test.page.waitForFunction(() => !!document.querySelector('.participants > .session-presence'));
  for (let i = 0; i < 150 && test.stats.presence.length === prior; i++) await sleep(50);
  assert.ok(test.stats.presence.length > prior);
};
const leave = async test => {
  await test.page.click(back);
  await test.page.waitForSelector(list);
};
async function expect(test, text, parent = '#page') {
  const selector = parent + ' ' + status;
  await test.page.waitForFunction(({ selector, text }) => {
    const node = document.querySelector(selector);
    return node && node.textContent === text && node.hidden === !text;
  }, { selector, text });
  assert.equal(await test.page.locator(selector).count(), 1);
}
async function choose(test, user) {
  const previous = test.stats.ready;
  await test.page.selectOption('#user', user.userId);
  await test.page.waitForSelector(list);
  assert.equal(await test.page.inputValue('#user'), user.userId);
  for (let i = 0; i < 100 && test.stats.ready === previous; i++) await sleep(50);
  assert.equal(test.stats.ready, previous + 1);
  await sleep(450);
}
async function captures(page, output, label, modal = false) {
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    if (modal) {
      const visible = await page.locator('dialog[open] .session-presence').evaluate(el => {
        const rect = el.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom < innerHeight && rect.width > 0 && el.scrollWidth <= el.clientWidth;
      });
      assert.ok(visible);
    }
    await page.screenshot({ path: join(output, 'presence-' + label + '-' + width + '.png') });
  }
  await page.setViewportSize({ width: 1366, height: 768 });
}

// A separate test client calls the public hub directly, independently of the page's router.
async function denied(page, business, sessionId) {
  const evidence = await page.evaluate(async ({ business, sessionId }) => {
    const url = '/live/assignments?userId=' + business.userId + '&displayName=Jarno&domainId=Technology';
    const hub = new signalR.HubConnectionBuilder().withUrl(url).build();
    const changes = [];
    hub.on('PresenceChanged', value => changes.push(value));
    hub.on('Ready', () => {});
    hub.on('Changed', () => {});
    await hub.start();
    try {
      const foreign = await hub.invoke('SetSession', sessionId, 1);
      const unknown = await hub.invoke('SetSession', crypto.randomUUID(), 2);
      return { foreign, unknown, changes };
    } finally { await hub.stop(); }
  }, { business, sessionId });
  assert.deepEqual(evidence, { foreign: false, unknown: false, changes: [] });
}

async function navigation(visitor, peer, id, otherId) {
  const { page, stats } = visitor;
  const joined = 'Bas en Demo Technology hebben dit toetsmoment ook geopend.';
  const peerReads = peer.stats.reads.length;
  const overview = ['/api/users', '/api/sessions'];
  const roster = '/api/sessions/' + id + '/participations';
  const active = async (target, screen) => {
    await page.locator(screen).first().waitFor();
    assert.deepEqual(await page.locator('[aria-current=page]').evaluateAll(links => links.map(a => a.dataset.page)), [target]);
  };
  const ready = stats.ready;
  const visit = async hash => page.evaluate(hash => { location.hash = hash; }, hash);
  await visit('toetsmomenten/' + otherId);
  await expect(peer, bas);
  await expect(visitor, '');
  await page.goBack();
  await expect(peer, joined);
  await page.locator('[data-page=toetsmomenten]').press('Enter');
  await active('toetsmomenten', list);
  await expect(peer, bas);
  await page.goBack();
  await expect(peer, joined);
  await page.goForward();
  await expect(peer, bas);
  await active('toetsmomenten', list);
  await page.locator(list + '[href="#toetsmomenten/' + id + '"]').press('Enter');
  await expect(peer, joined);
  stats.reads.length = 0;
  await visit('toewijzingen');
  await active('toetsmomenten', list);
  await expect(peer, bas);
  assert.equal(new URL(page.url()).hash, '#toetsmomenten');
  assert.deepEqual(stats.reads, ['/api/sessions']);
  assert.equal(stats.ready, ready);
  assert.equal(peer.stats.reads.length, peerReads);

  // Force full document loads, including F5 while the old URL is in the address bar.
  for (const hash of ['toewijzingen', 'toetsmomenten/' + id]) {
    await page.evaluate(hash => history.replaceState(null, '', '#' + hash), hash);
    stats.reads.length = 0;
    const connections = stats.ready;
    const joins = stats.presence.length;
    await page.reload();
    const legacy = hash === 'toewijzingen';
    await active('toetsmomenten', legacy ? list : '.participants');
    await expect(peer, legacy ? bas : joined);
    await sleep(450); // include the live catch-up window
    assert.equal(stats.ready, connections + 1);
    assert.deepEqual(stats.reads, legacy ? overview : ['/api/users', roster]);
    if (legacy) {
      assert.equal(new URL(page.url()).hash, '#toetsmomenten');
      assert.equal(stats.presence.length, joins);
    }
  }
  console.log('PASS live history, session switch, legacy URL, direct S03, one Ready and one business GET per load, no peer reread');
}

export async function validatePresence({ A, open, current, restart, wait, call, row, openAssign, cancel,
  largeBatch, assessor, output }) {
  const sessions = (await call('sessions')).items;
  const target = sessions.find(s => s.enrolledParticipantCount === 29 && s.status === 'scheduled');
  const id = target.sessionId;
  const other = sessions.find(s => s.sessionId !== id && s.assessment.assessmentId === target.assessment.assessmentId);
  const a = A.page;
  const people = await a.evaluate(async () => (await (await fetch('/api/users')).json()).items);
  assert.equal(people.length, 7);
  const [tech, business, , , , Bas, Jarno] = people;
  assert.deepEqual([Bas.displayName, Jarno.displayName], ['Bas', 'Jarno']);
  assert.deepEqual([Bas.domain, Jarno.domain], [tech.domain, tech.domain]);
  const B = await open(), C = await open(), D = await open(true);
  await choose(A, Jarno);
  await choose(B, Bas);
  const b = B.page;
  assert.ok(other, 'The fixture needs another session of the same assessment');
  await enter(A, id);
  await wait(() => A.stats.presence.length === 1);
  await expect(A, '');
  await captures(a, output, 'alone');
  await enter(C, other.sessionId);
  await D.page.locator(list).first().click();
  await wait(() => C.stats.presence.length === 1 && D.stats.presence.length === 1);
  await enter(B, id);
  await expect(A, bas);
  await expect(B, jarno);
  await expect(C, '');
  await expect(D, '');
  await captures(a, output, 'one');
  await denied(D.page, business, id);
  assert.equal(C.stats.presence.length, 1);
  assert.equal(D.stats.presence.length, 1);
  assert.ok(D.stats.presence.every(frame => frame.names.length === 0));
  await enter(C, id);
  await expect(A, 'Bas en Demo Technology hebben dit toetsmoment ook geopend.');
  await expect(B, 'Demo Technology en Jarno hebben dit toetsmoment ook geopend.');
  await expect(C, 'Bas en Jarno hebben dit toetsmoment ook geopend.');
  await captures(C.page, output, 'several');
  await C.page.reload();
  await expect(C, 'Bas en Jarno hebben dit toetsmoment ook geopend.');
  await navigation(C, A, id, other.sessionId);
  for (const page of ['dashboard', 'beoordelaars']) {
    await C.page.click('[data-page="' + page + '"]');
    await expect(A, bas);
    assert.equal(await C.page.locator(status).count(), 0);
    await enter(C, id);
    await expect(C, 'Bas en Jarno hebben dit toetsmoment ook geopend.');
  }
  await choose(C, Bas);
  await expect(A, bas);
  await enter(C, id);
  await expect(C, jarno);
  await choose(C, business);
  await expect(A, bas);
  assert.equal(await C.page.locator(status).count(), 0);
  console.log('PASS four independent contexts, same assessment, foreign and unknown denial, direct URL and user switch');

  const extra = [];
  for (let i = 0; i < 2; i++) {
    const tab = await A.context.newPage();
    await tab.goto(current().url + '/#toetsmomenten');
    await tab.waitForSelector(list);
    await tab.selectOption('#user', Jarno.userId);
    await tab.locator(list + '[href="#toetsmomenten/' + id + '"]').click();
    await expect({ page: tab }, bas);
    extra.push(tab);
  }
  await expect(B, jarno);
  await leave(A);
  await extra[0].close();
  await sleep(500);
  await expect(B, jarno);
  await extra[1].close();
  await expect(B, '');
  await enter(A, id);
  await expect(A, bas);
  const old = A.stats.ready;
  const negotiate = '**/live/assignments/negotiate*';
  await a.route(negotiate, route => route.abort());
  await a.evaluate(() => window.testSocket.close());
  await expect(B, '');
  await expect(A, 'Aanwezigheid tijdelijk onbekend.');
  await a.unroute(negotiate);
  await wait(() => A.stats.ready > old);
  await expect(A, bas);
  await expect(B, jarno);
  const ready = [A, B].map(t => t.stats.ready);
  await restart();
  await wait(() => [A, B].every((t, i) => t.stats.ready > ready[i]), 30000);
  await expect(A, bas);
  await expect(B, jarno);
  await a.waitForSelector('#live-warning', { state: 'hidden' });
  await sleep(700);
  console.log('PASS three Jarno tabs, last close, WebSocket loss/reconnect, API restart');

  const person = (await call('sessions/' + id + '/participations')).items.find(p => p.enrollmentStatus === 'enrolled');
  const key = person.participationId;
  await openAssign(a, key);
  await a.selectOption('#assignment-assessor', { index: 1 });
  await expect(A, bas, 'dialog');
  await captures(a, output, 'individual', true);
  assert.equal(await a.locator('#page .session-presence').isVisible(), false);
  await choose(C, tech);
  await enter(C, id);
  await expect(A, 'Bas en Demo Technology hebben dit toetsmoment ook geopend.', 'dialog');
  await C.page.click('[data-page=beoordelaars]');
  await C.page.waitForSelector('.assessors tbody tr');
  await expect(A, bas, 'dialog');
  await choose(D, tech);
  await D.page.click('[data-page=dashboard]');
  await D.page.waitForSelector('.dashboard-metrics');
  await sleep(600);
  for (const test of [C, D]) test.stats.reads.length = test.stats.presence.length = 0;
  await leave(B);
  await expect(A, '', 'dialog');
  await enter(B, id);
  await expect(A, bas, 'dialog');
  await sleep(700);
  for (const test of [C, D]) {
    assert.deepEqual(test.stats.reads, []);
    assert.deepEqual(test.stats.presence, []);
  }
  console.log('PASS multiple peers in S04, no dashboard or assessor refresh on peer changes');
  await a.click(submit);
  await a.waitForSelector('#result-title');
  await expect(B, '');
  assert.equal(await a.locator('.processing-results .session-presence').count(), 0);
  await a.click('.processing-results .back-button');
  await expect(A, bas);
  await expect(B, jarno);
  await a.check(row(key) + ' input');
  await a.click('[data-action=replace]');
  await a.check('input[value=replace]');
  await a.waitForSelector('#change-assessor:enabled');
  await a.selectOption('#change-assessor', { index: 1 });
  await a.fill('#change-reason', 'Afstemming met collega');
  await expect(A, bas, 'dialog');
  await captures(a, output, 'replace', true);
  await leave(B);
  await expect(A, '', 'dialog');
  assert.equal(await a.inputValue('#change-reason'), 'Afstemming met collega');
  await enter(B, id);
  await expect(A, bas, 'dialog');
  await a.check('input[value=correct]');
  await expect(A, bas, 'dialog');
  await cancel(a);
  await a.click('[data-action=terminate]');
  await expect(A, bas, 'dialog');
  await a.fill('#change-reason', 'Controle beëindiging');
  await captures(a, output, 'terminate', true);
  await cancel(a);
  await a.click(row(key) + ' button');
  await a.waitForSelector('.details-current');
  await expect(A, bas, '.participation-details');
  await captures(a, output, 'details');
  await a.click('.participation-details .back-button');
  await leave(A);
  await leave(B);
  await C.context.close();
  await D.context.close();
  console.log('PASS S03–S07, S08 leave and return, edits preserved');

  await largeBatch(target, null, async (rows, reads) => {
    const ready = [A, B].map(t => t.stats.ready);
    await restart();
    await wait(() => [A, B].every((t, i) => t.stats.ready > ready[i]), 30000);
    await sleep(900);
    await groupTrial({ A, B, id, rows, reads, api: current(), assessor, output, openAssign });
  });
}

// Compare the complete rendered proposal and live control state, including unsubmitted values.
async function groupTrial({ A, B, id, rows, reads, api, assessor, output, openAssign }) {
  const a = A.page, b = B.page;
  await enter(A, id);
  await a.fill('#participant-search', 'LIVE-');
  await a.selectOption('#participant-status', 'notAssigned');
  await a.click('#assign-remaining');
  const choices = a.locator('.bulk-assessors input');
  await choices.nth(0).check();
  await choices.nth(1).check();
  const totals = a.locator('.bulk-assessors .is-selected .bulk-quantity-value');
  assert.deepEqual(await totals.allTextContents(), ['150', '150']);
  await a.locator('.bulk-assessors .is-selected .bulk-increase').first().click();
  await a.click('.bulk-details summary');
  const assignments = a.locator('.bulk-participants select');
  await assignments.last().waitFor();
  assert.equal(await assignments.count(), 300);
  const chosen = await choices.nth(1).inputValue();
  const first = assignments.first();
  const manual = (await first.inputValue()) === chosen ? await choices.first().inputValue() : chosen;
  await first.selectOption(manual);
  assert.equal(await first.inputValue(), manual);
  await enter(B, id);
  await expect(A, bas, 'dialog');
  await a.locator('.assignment-dialog-body').evaluate(el => { el.scrollTop = 0; });
  await captures(a, output, 'group', true);
  await leave(B);
  await expect(A, '', 'dialog');
  await a.fill('.bulk-tools input', 'LIVE-');
  await a.waitForSelector(submit + ':enabled');
  assert.equal(await assignments.count(), 300);
  await sleep(600);
  const scroll = await a.evaluate(() => {
    const form = document.querySelector('dialog form');
    const body = form.querySelector('.assignment-dialog-body');
    const input = form.querySelector('.bulk-tools input');
    input.focus();
    input.setSelectionRange(1, 3);
    body.scrollTop += input.getBoundingClientRect().top - body.getBoundingClientRect().top - 65;
    window.readProposal = () => JSON.stringify({
      form: form.innerHTML, controls: [...document.querySelectorAll('input, select, button')].map(e =>
        [e.value, e.checked, e.disabled, e.selectedIndex]),
      ids: [...document.querySelectorAll('[data-participation-id]')].map(e => e.dataset.participationId),
      focused: document.activeElement === input, selection: [input.selectionStart, input.selectionEnd],
      scroll: [body.scrollTop, scrollY], open: form.closest('dialog').open,
    });
    window.proposal = window.readProposal();
    window.mutations = 0;
    new MutationObserver(records => window.mutations += records.length).observe(form,
      { subtree: true, childList: true, characterData: true, attributes: true });
    return body.scrollTop;
  });
  assert.ok(scroll > 0);
  const requests = [];
  const record = request => requests.push([request.method(), new URL(request.url()).pathname]);
  a.on('request', record);
  const unchanged = async text => {
    await expect(A, text, 'dialog');
    assert.ok(await a.evaluate(() => window.proposal === window.readProposal() && !window.mutations));
    assert.equal(await a.isVisible('.review-change'), false);
    assert.ok(await a.isEnabled(submit));
  };
  A.stats.changes.length = A.stats.reads.length = 0;
  const before = A.stats.presence.length;
  for (let i = 0; i < 3; i++) {
    await enter(B, id);
    await unchanged(bas);
    await leave(B);
    await unchanged('');
  }
  await sleep(700);
  await unchanged('');
  assert.equal(A.stats.presence.length - before, 6);
  assert.deepEqual(A.stats.reads, []);
  assert.deepEqual(A.stats.changes, []);
  console.log('PASS three visits, 300 proposals, quantities', await totals.allTextContents(), 'scroll', scroll,
    'six updates, zero business GETs or form mutations');

  // Isolate hub traffic from the normal GETs needed to render Bas's own roster.
  await b.evaluate(async () => {
    const url = '/live/assignments?userId=' + document.querySelector('#user').value;
    window.probe = new signalR.HubConnectionBuilder().withUrl(url).build();
    for (const event of ['Ready', 'PresenceChanged', 'Changed']) window.probe.on(event, () => {});
    await window.probe.start();
  });
  const start = reads.length, log = api.child.log.length, source = assessor.child.log.length;
  const frames = A.stats.presence.length;
  const timings = [];
  for (let visit = 1; visit <= 6; visit++) {
    const session = visit % 2 ? id : null;
    const time = performance.now();
    assert.ok(await b.evaluate(args => window.probe.invoke('SetSession', ...args), [session, visit]));
    await unchanged(session ? bas : '');
    timings.push(Math.round(performance.now() - time));
  }
  await b.evaluate(() => window.probe.stop());
  await sleep(700);
  a.off('request', record);
  assert.deepEqual(requests, []);
  assert.deepEqual(A.stats.reads, []);
  assert.deepEqual(A.stats.changes, []);
  assert.equal(A.stats.presence.length - frames, 6);
  assert.equal(reads.length - start, 3);
  assert.ok(reads.slice(start).every(path => path.endsWith('/sessions/' + id)));
  assert.doesNotMatch(assessor.child.log.slice(source), /Executing endpoint 'HTTP:/);
  assert.match(api.child.log.slice(0, log), /FROM .Assignments./i);
  assert.doesNotMatch(api.child.log.slice(log), /FROM .Assignments.|INSERT INTO|UPDATE [`"]/i);
  console.log('PASS isolated joins/leaves, three session checks, zero other source reads or assignment SQL, ms', timings);

  await enter(B, id);
  await unchanged(bas);
  await openAssign(b, rows[0].participationId);
  await b.selectOption('#assignment-assessor', { index: 1 });
  await b.click(submit);
  await b.waitForSelector('#result-title');
  await a.waitForSelector('.review-change');
  assert.equal(await a.isChecked('.review-change'), false);
  assert.ok(await a.isDisabled(submit));
  assert.equal(await a.innerText('.bulk-roster .disclosure-label'), '299 deelnemers');
  assert.ok(A.stats.changes.length > 0);
  assert.ok(A.stats.reads.some(path => path.endsWith('/participations')));
  assert.ok(A.stats.reads.some(path => path.endsWith('/candidates')));
  console.log('PASS real competing write reaches S04, scope reduced to 299 and review required');
}
