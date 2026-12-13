import test from 'node:test';
import assert from 'node:assert/strict';
import { ActionRegistry } from '../runtime/actions.js';
import { registerActions } from '../site-actions.js';
import { registerActions as bridge } from '../bridge/bridge-actions.js';

function collect(register) {
  const registry = new ActionRegistry();
  register({ register: definition => registry.register({ base: 'https://test.invalid', network: 'test' }, definition) });
  return Object.fromEntries([...registry.entries.values()].map(action => [action.name, action]));
}
const page = collect(registerActions);
const remote = collect(bridge);

test('every public program includes thresholds and official provenance', () => {
  const action = page.get_program_rules;
  assert.equal(action.inputSchema.properties.program.enum.length, 5);
  for (const program of action.inputSchema.properties.program.enum) {
    const rule = action.execute({ program });
    assert.equal(rule.id, program);
    assert.ok(rule.ok && rule.thresholds && rule.effective_period && rule.required_documents.length);
    assert.ok(rule.official_sources.every(s => new URL(s.url).hostname.endsWith('.gov')));
    assert.deepEqual(remote.get_program_rules.execute({ program }), rule);
  }
});
for (const [scenario, verdict] of Object.entries({ PACE_54: 'INELIGIBLE', PACE_55: 'ELIGIBLE', PACE_PENDING: 'BORDERLINE' })) {
  test(scenario, () => {
    for (const actions of [page, remote]) {
      const result = actions.screen_case.execute({ scenario });
      assert.equal(result.verdict, verdict);
      assert.ok(result.ok && result.synthetic);
    }
  });
}
test('invalid and extra arguments never select a case or program', () => {
  for (const args of [null, {}, { program: 'unknown' }, { program: 'pace', name: 'x' }])
    assert.equal(page.get_program_rules.execute(args).ok, false);
  for (const args of [{ scenario: '__proto__' }, { scenario: 'PACE_55', age: 1 }])
    assert.equal(remote.screen_case.execute(args).ok, false);
});
test('bridge shares exactly the two public reads', () => {
  assert.deepEqual(Object.keys(remote), ['get_program_rules', 'screen_case']);
  for (const action of Object.values(remote)) {
    assert.equal(action.availability, 'bridge');
    assert.equal(action.effect, 'read');
    assert.deepEqual(action.callerOrigins, ['*']);
  }
});

test('fixed task controls lock free input and send only the bound command', async t => {
  const { fixedTasks } = await import('../lib/web.js');
  const bar = {};
  const nodes = { 'ns-input': {}, 'ns-send': {}, 'ns-msgs': { append() {} },
    tasks: { children: [], append(item) { this.children.push(item); } } };
  globalThis.document = { getElementById: key => nodes[key], querySelector: selector => {
    assert.equal(selector, '#agent-app .ns-inputbar');
    return bar;
  }, createElement: () => ({}) };
  t.after(() => { delete globalThis.document; });
  const calls = [];
  const engine = { byokKey: 'test', async runTurn(...args) { calls.push(args); return { text: 'done' }; } };
  fixedTasks(engine, [['View rules', 'RULES pace'], ['Simulate', 'VISIT DAY LIFT']]);
  assert.ok(bar.inert && bar.hidden && nodes['ns-input'].disabled && nodes['ns-send'].disabled);
  for (const task of nodes.tasks.children) {
    task.textContent = 'tampered';
    await task.onclick();
  }
  assert.deepEqual(calls, [['RULES pace', {}], ['VISIT DAY LIFT', {}]]);
});
