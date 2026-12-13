import test from 'node:test';
import { TraceBus } from '../runtime/trace.js';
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

import { buildAllowedRoutes, wrapRuntimeConsent } from '../lib/guard/index.js';
import { ROUTE_OPTIONS, ACCESS_ORIGIN, BENEFITS_ORIGIN } from '../config.js';
import { DEMO_PRESETS } from '../lib/fixtures.js';
import { PUBLIC_SERVICES } from '../lib/directory.js';
import { sampleReceipt, flipByte } from '../verification.js';
import { verifyReceipt } from '../lib/receipt.js';

test('public guide covers the NY snapshot without accepting profile parameters', () => {
  const guide = page.get_public_guide.execute({});
  assert.ok(guide.ok && guide.disclaimer);
  assert.equal(guide.scope, 'NY');
  assert.deepEqual(guide.programIds, ROUTE_OPTIONS.programs);
  assert.deepEqual(guide.services, ['DAY', 'RESPITE', 'TRANSIT']);
  assert.equal(page.get_public_guide.execute({ profile: {} }).ok, false);
});
test('local screening requires a private profile and returns only a panel pointer', () => {
  const action = page.screen_local;
  assert.deepEqual(action.slyData, { reads: ['profile'], writes: [] });
  const args = { program: 'pace' };
  assert.deepEqual(action.execute(args), { ok: false, reason: 'PROFILE_REQUIRED' });
  for (const profile of DEMO_PRESETS) {
    const context = { slyData: { profile } };
    assert.deepEqual(action.execute(args, context), { ok: true, state: 'CHECK_LOCAL_PANEL', program: 'pace' });
    assert.equal(action.execute({ program: profile.name }, context).ok, false);
  }
});
test('bridge exposes public guide only', () => {
  assert.deepEqual(Object.keys(remote), ['get_public_guide']);
  assert.equal(remote.get_public_guide.effect, 'read');
  assert.deepEqual(remote.get_public_guide.callerOrigins, ['*']);
  assert.equal(remote.get_public_guide.availability, 'bridge');
  assert.deepEqual(remote.get_public_guide.execute({}), page.get_public_guide.execute({}));
});
test('runtime clears Always and asks separately for each allowed command', async () => {
  const routes = buildAllowedRoutes(ROUTE_OPTIONS);
  const host = new URL(BENEFITS_ORIGIN).host;
  const engine = { consent: new Map([[host, 'always']]) };
  const cards = [];
  const dispose = wrapRuntimeConsent(engine, { routes, ask(info) { cards.push(info); return 'allow'; } });
  assert.equal(engine.consent.size, 0);
  const request = (requestText, peerOrigin = host) => engine.onConsent({ kind: 'network', peerOrigin, requestText });
  assert.equal(await request('CASE PACE_54'), 'allow');
  assert.equal(await request('FIND RESPITE STEP_FREE', new URL(ACCESS_ORIGIN).host), 'allow');
  assert.equal(cards[0].origin, BENEFITS_ORIGIN);
  for (const text of ['CASE PACE_54 Mira Example', 'RULES pace 212-555-0101', 'RULES pace $1900', 'FIND DAY ANY'])
    assert.equal(await request(text), 'decline');
  assert.equal(await request('RULES pace', 'unlisted.invalid'), 'decline');
  assert.equal(cards.length, 2);
  dispose();
  assert.equal(await request('RULES pace'), 'decline');
});
test('sample verifies unpinned and tamper changes exactly one signature byte', async () => {
  const sample = await sampleReceipt(PUBLIC_SERVICES);
  assert.equal((await verifyReceipt(sample, { expectedIssuer: ACCESS_ORIGIN })).trustState, 'UNPINNED');
  const bad = flipByte(sample);
  const bytes = Buffer.from(sample.signature, 'base64url');
  bytes[10] ^= 1;
  assert.deepEqual(Buffer.from(bad.signature, 'base64url'), bytes);
  assert.equal((await verifyReceipt(bad)).reason, 'INVALID');
});

test('Desk uses this turn’s structured Directory writes, never model text or successful reads', async () => {
  const { installWriteTrace, runDeskTurn } = await import('../site.js');
  const actions = new ActionRegistry();
  const trace = new TraceBus();
  const scope = { base: ACCESS_ORIGIN, network: 'careaccess_directory' };
  let outcome;
  const inputSchema = { type: 'object', properties: {} };
  const read = actions.register(scope, { name: 'find_services', description: 'lookup', effect: 'read', inputSchema, execute: () => ({ ok: true }) });
  const write = actions.register(scope, { name: 'request_visit', description: 'simulate', effect: 'irreversible', inputSchema,
    execute() { if (outcome === 'unknown') throw Error('timeout'); return { ok: outcome === 'success', private: 'omit-me' }; } });
  const execute = (action, allow = true) => actions.execute(actions.prepare({ kind: 'action', action, arguments: {} }), () => allow, 'test');
  const engine = { actions, trace, async runTurn(command, opts) {
    assert.deepEqual(opts, {});
    await execute(read);
    if (outcome === 'duplicate') {
      const plan = actions.prepare({ kind: 'action', action: write, arguments: {} });
      let count = 0;
      plan[0].entry.execute = () => ({ ok: ++count === 1 });
      await actions.execute([...plan, ...plan], () => true, 'duplicate');
    } else if (outcome !== 'missing') await execute(write, outcome !== 'cancelled');
    if (outcome === 'mixed') trace.note('bridge', { status: 'succeeded', result: { ok: true } });
    return { text: 'ACTION CONFIRMED' };
  } };
  installWriteTrace(engine);
  const reports = [];
  for (outcome of ['success', 'missing', 'cancelled', 'unknown', 'refused', 'mixed', 'duplicate'])
    await runDeskTurn(engine, 'VISIT DAY ANY', () => assert.fail('public task read profile'), value => reports.push(value));
  assert.deepEqual(reports, [true, false, false, false, false, false, false]);
  assert.doesNotMatch(JSON.stringify(trace.export()), /omit-me/);
});

test('only local PACE gets a private clone, discarded after the turn', async () => {
  const { runDeskTurn } = await import('../site.js');
  const profile = DEMO_PRESETS[0];
  let captured;
  const engine = { trace: new TraceBus(), async runTurn(command, options) {
    captured = options;
    if (command.startsWith('Check')) {
      assert.deepEqual(options.slyData.profile, profile);
      assert.notEqual(options.slyData.profile, profile);
    } else assert.deepEqual(options, {});
    return { text: 'done' };
  } };
  for (const cmd of ['Check PACE in my local panel.', 'Show the public care guide.', 'RULES pace', 'CASE PACE_54', 'FIND DAY ANY']) {
    await runDeskTurn(engine, cmd, () => profile, () => assert.fail('read raised a write status'));
    assert.equal(captured.slyData?.profile, undefined);
  }
});
