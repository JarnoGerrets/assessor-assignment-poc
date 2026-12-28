import assert from 'node:assert/strict';

export async function validateNavigation({ cdp, evaluate, waitFor, screenshot, key, navigate }) {
  const size = (width, height) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const click = selector => evaluate(`document.querySelector('${selector}').click()`);
  const route = hash => evaluate(`location.hash = '${hash}'`);
  const overview = '.session-row-link';
  const roster = '.participants';
  const id = 'fb000000-0000-4000-8000-000000000002';
  const deep = '#toetsmomenten/' + id;
  const screen = async (selector, title, hash) => {
    await waitFor(`document.querySelector('${selector}') && location.hash === '${hash}' &&
      document.querySelector('#page').getAttribute('aria-busy') === 'false'`);
    const active = title === 'Toewijzingen' ? 'toetsmomenten' : title.toLowerCase();
    assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('[aria-current=page]'), a => a.dataset.page)`), [active]);
    assert.equal(await evaluate('document.title'), title + ' | Windesheim Beoordelaarstoewijzing');
    assert.equal(await evaluate("document.querySelector('#headtitle').textContent"), title);
    assert.equal(await evaluate("document.body.innerText.includes('Pagina in voorbereiding')"), false);
  };
  const s02 = () => screen(overview, 'Toetsmomenten', '#toetsmomenten');
  const s03 = (selector = roster) => screen(selector, 'Toewijzingen', deep);
  const shot = async name => {
    for (const [width, height] of [[1366, 768], [1536, 864], [1920, 1080]]) {
      await size(width, height);
      assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'));
      await screenshot('nav-' + name + '-' + width + '.png');
    }
  };
  await navigate('/?adapter=examples&navigation');
  await screen('.dashboard-metrics', 'Dashboard', '');
  await shot('dashboard');
  await click('[data-page=beoordelaars]');
  await screen('.assessors', 'Beoordelaars', '#beoordelaars');
  await shot('assessors');
  const length = await evaluate('history.length');
  await route('#toewijzingen');
  await s02();
  assert.equal(await evaluate('history.length'), length + 1);
  assert.match(await evaluate("document.querySelector('#announce').textContent"), /^Toetsmomenten geladen/);
  await evaluate('history.back()');
  await screen('.assessors', 'Beoordelaars', '#beoordelaars');
  await evaluate('history.forward()');
  await s02();
  await shot('sessions');
  await evaluate("history.replaceState(null, '', '#toewijzingen')");
  await cdp('Page.reload');
  await s02();
  assert.equal(await evaluate('history.length'), length + 1);

  await evaluate(`document.querySelector('#session-search').value = 'DEMO-BULK';
    document.querySelector('#session-selection').value = 'active';
    document.querySelector('#session-search').form.requestSubmit()`);
  await waitFor("document.querySelectorAll('.session-row-link').length === 1");
  await evaluate("document.querySelector('.session-row-link').focus()");
  await key('Enter', 'Enter', 13);
  await s03();
  assert.match(await evaluate("document.querySelector('#announce').textContent"), /^Toewijzingen geladen/);
  await shot('participants');
  await click('[data-page=toetsmomenten]');
  await s02();
  assert.equal(await evaluate("document.querySelector('#session-search').value"), 'DEMO-BULK');
  assert.equal(await evaluate("document.querySelector('#session-selection').value"), 'active');
  await evaluate('history.back()');
  await s03();
  await click('.participant-table tbody button');
  await s03('.details-current');
  await shot('details');
  await click('.participation-details .back-button');
  await s03();
  await click('.participant-table tbody input');
  for (const action of ['replace', 'terminate']) {
    await click('[data-action=' + action + ']');
    await s03('dialog[open] #change-reason');
    await key('Escape', 'Escape', 27);
    await waitFor("!document.querySelector('dialog[open]')");
  }
  await click('.participant-table tbody input');

  await click('#assign-remaining');
  await s03('.bulk-assessors input');
  await click('.bulk-assessors input');
  await s03('.bulk-roster summary');
  await shot('group');
  await evaluate('history.forward()');
  await s02();
  assert.equal(await evaluate("document.querySelectorAll('dialog[open]').length"), 0);
  await navigate('/?adapter=examples&bookmark' + deep);
  await s03();
  assert.match(await evaluate("document.querySelector('.participants').textContent"), /DEMO-BULK/);
  await click('.participant-table tbody tr:nth-child(7) input');
  await click('[data-action=assign]');
  await s03('#assignment-assessor option:nth-child(2)');
  await route('#toewijzingen');
  await s02();
  assert.equal(await evaluate("document.querySelectorAll('dialog[open]').length"), 0);
  await evaluate('history.back()');
  await s03();
  assert.equal(await evaluate("document.querySelectorAll('tbody input:checked').length"), 0);
  await click('.participant-table tbody tr:nth-child(7) input');
  await click('[data-action=assign]');
  await s03('#assignment-assessor option:nth-child(2)');
  await evaluate(`const choice = document.querySelector('#assignment-assessor');
    choice.selectedIndex = 1; choice.dispatchEvent(new Event('change'))`);
  await click('dialog [type=submit]');
  await s03('#result-title');
  await click('[data-page=toetsmomenten]');
  await s02();
  await route('#toetsmomenten/invalid');
  await screen(overview, 'Toetsmomenten', '#toetsmomenten/invalid');
  await route('#unknown');
  await screen('.dashboard-metrics', 'Dashboard', '#unknown');
  await size(1440, 1000);
  console.log('PASS: navigation, history, legacy link, direct S03, filters, S04-S08 and invalid routes');
}
