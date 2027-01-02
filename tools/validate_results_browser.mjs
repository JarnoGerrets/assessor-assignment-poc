import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runPreview } from './browser_preview.mjs';

await runPreview('results', async ({ cdp, output, origin, runtimeErrors, networkRequests, mark }) => {
  const evaluate = async expression => {
    const result = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const waitFor = async expression => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate(expression)) return;
      await delay(50);
    }
    throw new Error(`Timed out: ${expression}; ${await evaluate("document.querySelector('#page')?.textContent")}`);
  };
  const navigate = async path => {
    mark(path);
    await cdp('Page.navigate', { url: `${origin}${path}` });
    await waitFor(`location.href === ${JSON.stringify(origin + path)} && document.readyState === 'complete'`);
  };
  const screenshot = async name => {
    mark(name);
    const { cssContentSize } = await cdp('Page.getLayoutMetrics');
    const { data } = await cdp('Page.captureScreenshot', { format: 'png',
      ...(name.startsWith('s03-') ? { captureBeyondViewport: true, clip: { x: 0, y: 0, width: cssContentSize.width, height: cssContentSize.height, scale: 1 } } : {}) });
    await writeFile(join(output, name), Buffer.from(data, 'base64'));
  };
  const key = async (value, code, virtualKey) => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: value, code, windowsVirtualKeyCode: virtualKey });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: value, code, windowsVirtualKeyCode: virtualKey });
  };
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Network.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });


  await navigate('/?adapter=examples&tools=s08#toetsmomenten/8d727e93-6e53-5f3a-b3c8-d17fab40a6b6');
  await waitFor(`document.querySelector('#result-example')`);
  for (const [name, count] of [['bulk-result',3], ['redacted-result',1], ['awaiting',0], ['transfer-failed',0]]) {
    await evaluate(`document.querySelector('.result-examples summary').click(); document.querySelector('#result-example').value=${JSON.stringify(name)};document.querySelector('#result-example').nextElementSibling.click()`);
    await waitFor(`document.querySelector('.processing-results')`);
    assert.equal(await evaluate(`document.querySelectorAll('tbody tr').length`),count);
    assert.ok(await evaluate(`!!document.querySelector('.processing-results [role=status]')`));
    if (name === 'bulk-result') {
      assert.equal(await evaluate(`document.querySelectorAll('tbody input:not(:disabled)').length`),1);
      assert.equal(await evaluate(`document.querySelector('.result-actions').hidden`),true);
      await evaluate(`document.querySelector('tbody input:not(:disabled)').click()`);
      assert.equal(await evaluate(`document.querySelector('.result-actions').hidden`),false);
      assert.equal(await evaluate(`document.querySelector('.result-actions button').disabled`),false);
      assert.match(await evaluate(`document.querySelector('[data-failed]').textContent`),/niet meer bevoegd/);
      assert.equal(await evaluate(`document.querySelector('.result-disclosure').open`),false);
      for (const [width, height] of [[1366, 768], [1920, 1080]]) {
        await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        assert.equal(await evaluate(`{
          const back = document.querySelector('.processing-results > .back-button').getBoundingClientRect();
          const panel = document.querySelector('.processing-results > .result-panel').getBoundingClientRect();
          const gap = panel.top - back.bottom;
          document.documentElement.scrollWidth <= innerWidth && back.bottom < innerHeight &&
            back.left === panel.left && gap >= 16 && gap <= 20;
        }`),true);
      }
      await screenshot('poc20-after-s08-mixed-1920.png');
      await evaluate(`document.querySelector('.result-disclosure summary').focus()`);
      await key(' ', 'Space', 32);
      assert.equal(await evaluate(`document.querySelector('.result-disclosure').open`),true);
      await waitFor(`getComputedStyle(document.querySelector('.result-disclosure summary svg:last-child')).transform === 'matrix(-1, 0, 0, -1, 0, 0)'`);
      assert.equal(await evaluate(`{
        const summary = document.querySelector('.result-disclosure summary');
        summary.matches(':focus-visible') && summary.querySelectorAll('svg[aria-hidden=true]').length === 2 &&
          getComputedStyle(summary).listStyleType === 'none';
      }`), true);
      for (const [width, height] of [[1366, 768], [1920, 1080]]) {
        await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await screenshot(`poc22-disclosure-s08-${width}.png`);
      }
    }
    if (name === 'redacted-result') {
      assert.equal(await evaluate(`document.querySelectorAll('tbody input:not(:disabled)').length`),0);
      assert.match(await evaluate(`document.querySelector('tbody').textContent`),/Afgeschermd/);
      assert.equal(await evaluate(`document.querySelector('#result-title').textContent`),'Verwerking mislukt');
      assert.equal(await evaluate(`document.querySelector('.result-actions')`),null);
    }
    if (name === 'awaiting' || name === 'transfer-failed') {
      assert.equal(await evaluate(`document.querySelector('#result-title').textContent`),'Toewijzing verwerkt');
      const transfer = name === 'awaiting' ? 'Wacht op bevestiging' : 'Verwerking mislukt';
      assert.match(await evaluate(`document.querySelector('.result-facts').textContent`),new RegExp(transfer));
      const tone = name === 'awaiting' ? 'waiting' : 'negative';
      assert.equal(await evaluate(`document.querySelector('.result-facts .tone-${tone}').textContent`),transfer);
      assert.ok(await evaluate(`document.querySelector('.result-heading .tone-positive')`));
      assert.equal(await evaluate(`document.querySelectorAll('tbody input:not(:disabled)').length`),0);
    }
    await screenshot('s08-'+name+'.png');
    await evaluate(`document.querySelector('.processing-results .back-button').click()`);
    await waitFor(`document.querySelector('#result-example')`);
  }
  await evaluate(`(async () => {
    const { renderResults } = await import('/js/results.js');
    const { createContext } = await import('/js/context.js');
    const response = await fetch('/examples/duplicate-result.json');
    const result = await response.json();
    const screen = renderResults({ result, context: createContext() });
    document.querySelector('.participants').replaceWith(screen);
  })()`);
  assert.equal(await evaluate(`document.querySelector('#result-title').textContent`),'Geen nieuwe toewijzingen geregistreerd');
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.processing-results tbody tr'), row => row.cells[1].textContent)`),
    ['Ongewijzigd', 'Overgeslagen']);
  assert.equal(await evaluate(`document.querySelector('.result-actions')`),null);
  assert.equal(networkRequests.filter(r=>r.method==='POST').length,0);
  await key('Tab','Tab',9);
  assert.ok(await evaluate(`document.activeElement !== document.body`));

  // Exercise the real S03/S04 client boundary, independently of the read-only S08 gallery.
  await evaluate(`(async () => {
    const { createClient, createHttpAdapter } = await import('/js/client.js');
    const { createContext } = await import('/js/context.js');
    const { loadParticipants } = await import('/js/participants.js');
    const example = async name => (await fetch('/examples/' + name + '.json')).json();
    const roster = await example('participations-response');
    const user = (await example('users-response')).items[0];
    const candidates = await example('candidates-response');
    const success = await example('assignment-result');
    const failure = await example('assignment-stale-result');
    window.startResultProbe = async mode => {
      const context = createContext('participants', roster.session.sessionId);
      context.switchUser(user);
      const calls = window.resultCalls = [];
      const client = createClient({ context, adapter: createHttpAdapter({ fetchImpl: async (path, options) => {
        calls.push(options.method);
        if (path.endsWith('/candidates')) return Response.json(candidates);
        if (options.method === 'POST') {
          if (mode === 'disconnect') throw new TypeError('Connection lost');
          const result = structuredClone(mode === 'foreign success' ? success : failure);
          result.requestId = options.headers.get('Idempotency-Key');
          const [row] = result.results;
          row.student.displayName = 'Onbekende proefpersoon';
          row.transfer.participationId = row.participationId = roster.items[1].participationId;
          return Response.json(result);
        }
        if (mode === 'disconnect' && calls.length === 4) return Response.json({}, { status: 503 });
        if (mode === 'disconnect' && calls.length === 5) return Response.json({ ...roster, totalCount: 0 });
        return Response.json(roster);
      } }) });
      const screen = await loadParticipants({ client, context, initialSelection: [roster.items[0].participationId] });
      document.querySelector('#page').replaceChildren(screen);
      screen.querySelector('[data-action=assign]').click();
    };
  })()`);
  for (const mode of ['disconnect', 'foreign success', 'foreign failure']) {
    await evaluate(`startResultProbe(${JSON.stringify(mode)})`);
    await waitFor(`document.querySelector('#assignment-assessor option:nth-child(2)')`);
    await evaluate(`{
      const choice = document.querySelector('#assignment-assessor');
      choice.selectedIndex = 1;
      choice.dispatchEvent(new Event('change'));
      document.querySelector('dialog .primary').click();
    }`);
    await waitFor(`!document.querySelector('dialog')`);
    if (mode === 'disconnect') {
      for (const count of [4, 5]) {
        await waitFor(`resultCalls.length === ${count} && document.querySelector('#page [role=alert]') &&
          document.querySelector('#page button:not(:disabled)')`);
        const error = await evaluate(`document.querySelector('#page').textContent`);
        assert.match(error, /Uitkomst niet bevestigd.*Laden mislukt/s);
        assert.doesNotMatch(error, /opnieuw opgehaald/);
        await evaluate(`document.querySelector('#page button').click()`);
      }
    }
    await waitFor(`document.querySelector('.participants')`);
    const content = await evaluate(`document.querySelector('#page').textContent`);
    assert.match(content, /Uitkomst niet bevestigd.*opnieuw opgehaald/s);
    assert.doesNotMatch(content, /Onbekende proefpersoon|succesvol toegewezen|opnieuw beoordelen/);
    assert.equal(await evaluate(`document.querySelector('.processing-results, .result-actions')`), null);
    const expected = ['GET', 'GET', 'POST', 'GET'];
    if (mode === 'disconnect') expected.push('GET', 'GET');
    assert.deepEqual(await evaluate('resultCalls'), expected);
    console.log('PASS', mode, expected.join(' '), 'S03, outcome unconfirmed, roster refreshed');
  }
  assert.deepEqual(runtimeErrors, []);
  console.log('PASS: S08 mixed results, reasons, failed-only selection, redaction, external states, return GET without POST, announcement, keyboard');
});
