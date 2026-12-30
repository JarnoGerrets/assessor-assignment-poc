import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import { transferLabels } from '../../src/AssessorAssignment.Api/wwwroot/js/assignment-status.js';
import { failureLabels } from '../../src/AssessorAssignment.Api/wwwroot/js/assignment-messages.js';
import {confirmedAssessors, createRecoverySelection} from '../../src/AssessorAssignment.Api/wwwroot/js/results.js';
const fixture=async name=>JSON.parse(await readFile(new URL(`../../docs/examples/${name}.json`,import.meta.url)));
test('mixed operation preserves agreed summary and only failed IDs can enter recovery',async()=>{
 const result=await fixture('bulk-result'); const s=createRecoverySelection(result);
 for(const row of result.results) s.toggle(row.participationId,true);
 assert.deepEqual([...s.selected],[result.results[2].participationId]);
 assert.equal(result.summary.processedCount,2);
 s.toggle(result.results[2].participationId,false); assert.equal(s.selected.size,0);
});

test('assessor names follow both the submitted row index and participation, for processed scoped rows only', async () => {
  const { results } = await fixture('bulk-result');
  const { items } = await fixture('bulk-request');
  const command = { kind: 'assign', items, assessors: [{ next: 'Alex Example' }, { next: 'Blair Example' }, { next: 'Casey Example' }] };
  assert.deepEqual(results.map(row => confirmedAssessors(row, command)), [{ next: 'Alex Example' }, { next: 'Blair Example' }, {}]);
  assert.deepEqual(confirmedAssessors({ ...results[0], rowIndex: 1 }, command), {});
  assert.deepEqual(confirmedAssessors({ ...results[0], student: null }, command), {});
  for (const status of ['failed', 'skipped', 'unchanged']) {
    assert.deepEqual(confirmedAssessors({ ...results[0], status }, command), {});
  }
  const recovery = createRecoverySelection({ results: [...results, { ...results[0], status: 'failed' }] });
  recovery.toggle(results[0].participationId, true);
  assert.equal(recovery.selected.size, 0);
});
test('redacted IDs are never eligible for recovery; external errors do not change local success',async()=>{
 const redacted=await fixture('redacted-result'); const s=createRecoverySelection(redacted);
 s.toggle(redacted.results[0].participationId,true); assert.equal(s.selected.size,0);
 const result=await fixture('assignment-result');
 for(const state of ['pending','awaiting','confirmed','failed','unconfirmed']) {
 const transfer=await fixture(`transfer-${state}-response`);
 assert.ok(transferLabels[transfer.status]); assert.equal(result.results[0].status,'processed');
 }
});

test('S08 only offers the row with a temporary write conflict after 299 successful commits', () => {
  const results = Array.from({ length: 300 }, (_, rowIndex) => ({
    rowIndex, participationId: crypto.randomUUID(), student: { displayName: 'Student ' + (rowIndex + 1) },
    status: rowIndex === 149 ? 'failed' : 'processed',
    errorCode: rowIndex === 149 ? 'temporaryWriteConflict' : null,
  }));
  const selection = createRecoverySelection({ results });
  for (const row of results) selection.toggle(row.participationId, true);
  assert.deepEqual([...selection.allowed], [results[149].participationId]);
  assert.deepEqual([...selection.selected], [results[149].participationId]);
  assert.match(failureLabels[results[149].errorCode], /gelijktijdige verwerking.*Probeer deze deelname opnieuw/);
});
