import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { distribute, keepQuantities } from '../../src/AssessorAssignment.Api/wwwroot/js/distribute.js';

function xorshift32(seed) {
  return limit => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return Math.floor((seed >>> 0) * limit / 2 ** 32);
  };
}

// Enumerate every allowed combination, including leaving an automatic row open.
function optimum(options, existing) {
  const loads = new Map(existing);
  let maximum = -1;
  let minimum = Infinity;
  function visit(row, assigned) {
    if (row === options.length) {
      const cost = [...loads.values()].reduce((sum, load) => sum + load ** 2, 0);
      if (assigned > maximum || (assigned === maximum && cost < minimum)) {
        maximum = assigned;
        minimum = cost;
      }
      return;
    }
    for (const id of options[row]) {
      if (id === null) visit(row + 1, assigned);
      else {
        const previous = loads.get(id);
        loads.set(id, previous + 1);
        visit(row + 1, assigned + 1);
        loads.set(id, previous);
      }
    }
  }
  visit(0, 0);
  return [maximum, minimum];
}

test('10,000 seeded distributions match exhaustive coverage and squared final loads', t => {
  const random = xorshift32(0x52c0ffee);
  const fingerprint = createHash('sha256');
  let combinations = 0;
  for (let sample = 1; sample <= 10_000; sample++) {
    const ids = [...'abcd'].slice(0, 1 + random(4));
    const existing = new Map(ids.map(id => [id, random(6)]));
    const eligibility = new Map();
    const manual = new Map();
    const options = Array.from({ length: 1 + random(7) }, (_, index) => {
      const row = String(index);
      const candidates = ids.filter(() => random(3) !== 0);
      eligibility.set(row, new Set(candidates));
      if (candidates.length && random(4) === 0) {
        const fixed = candidates[random(candidates.length)];
        manual.set(row, fixed);
        return [fixed];
      }
      return [null, ...candidates];
    });
    combinations += options.reduce((total, choices) => total * choices.length, 1);
    const context = JSON.stringify({ sample, existing: [...existing], options });
    const expected = optimum(options, existing);
    const result = distribute(eligibility, new Set(ids), new Map(existing), new Map(manual));
    for (const [row, id] of result) assert.ok(eligibility.get(row)?.has(id), context);
    for (const [row, id] of manual) assert.equal(result.get(row), id, context);
    const chosen = [...result.values()];
    const totals = ids.map(id => existing.get(id) + chosen.filter(choice => choice === id).length);
    assert.deepEqual([result.size, totals.reduce((sum, n) => sum + n ** 2, 0)], expected, context);
    fingerprint.update(JSON.stringify([...result]));
  }
  t.diagnostic(`${combinations} combinations checked`);
  // Exact ordered proposals, including ties, on integrated baseline 0c7c4a1.
  assert.equal(fingerprint.digest('hex'), '4b1696a4f68e18717dd4baa29cc7ba29595652654221651fbefb3f1ac25fc30c');
});

test('the first assessor receives the remainder regardless of input order', () => {
  const ids = [...'abcd'];
  const rows = Array.from({ length: 22 }, (_, i) => String(i));
  const existing = new Map([['a', 2], ['b', 5]]);
  const run = (order, candidates) => distribute(new Map(order.map(row => [row, new Set(candidates)])),
    new Set(candidates), existing);
  const proposal = run(rows, ids);
  assert.equal(proposal.size, 22);
  assert.deepEqual(ids.map(id => (existing.get(id) ?? 0) + [...proposal.values()].filter(x => x === id).length),
    [8, 7, 7, 7]);
  assert.deepEqual([...run(rows.toReversed(), ids.toReversed())], [...proposal]);
  assert.deepEqual([...existing], [['a', 2], ['b', 5]]);
});

test('fixed quantities accept exactly the feasible targets with a manual choice and restricted rows', t => {
  const ids = [...'abc'];
  const selected = new Set(ids);
  const eligibility = new Map(['ab', 'ab', 'bc', 'c'].map((choices, i) => [String(i), new Set(choices)]));
  const manual = new Map([['0', 'a']]);
  const existing = new Map([['c', 5]]);
  const proposal = distribute(eligibility, selected, existing, manual);
  // Row 0 is fixed to a, row 3 only allows c. Rows 1 and 2 have two choices each.
  const allowed = ['aabc', 'aacc', 'abbc', 'abcc'];
  const targets = [undefined, 0, 1, 2, 3, 4];
  let accepted = 0;
  for (const a of targets) for (const b of targets) for (const c of targets) {
    const fixed = new Map(ids.map((id, i) => [id, [a, b, c][i]]).filter(([, n]) => n !== undefined));
    const feasible = allowed.filter(plan => [...fixed].every(([id, n]) => [...plan].filter(x => x === id).length === n));
    const result = keepQuantities(proposal, eligibility, selected, existing, manual, fixed);
    const context = JSON.stringify([...fixed]);
    if (!feasible.length) assert.equal(result, null, context);
    else {
      accepted++;
      assert.equal(result?.size, 4, context);
      assert.ok(feasible.includes([...eligibility.keys()].map(row => result.get(row)).join('')), context);
    }
  }
  t.diagnostic(`${accepted} feasible targets out of ${targets.length ** 3}`);
});
