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

import { device, listReceipts, localActions, commitIfCurrent } from '../visits.js';
import { DIALOGS } from '../site.js';
import { generateSigningKeyPair, exportSpkiBase64Url, verifyReceipt } from '../lib/receipt.js';
import { catalog } from '../site-actions.js';
import { DESK_ORIGIN, ACCESS_ORIGIN } from '../config.js';

const visit = { serviceId: catalog[0].serviceId, slotId: catalog[0].slots[0].slotId, expectedVersion: 1 };

// Only persistence is isolated here. Use the production selection, signing and commit checks.
async function fixture() {
  let versions = {};
  const receipts = new Map();
  const keys = await generateSigningKeyPair();
  const spkiBase64Url = await exportSpkiBase64Url(keys.publicKey);
  const [find, confirm] = localActions(catalog, {
    versions: () => versions,
    identity: () => ({ privateKey: keys.privateKey, spkiBase64Url }),
    commit(id, receipt, initial) {
      return commitIfCurrent(versions, receipts.has(id), receipt, initial, (updated, signed) => {
        versions = updated;
        receipts.set(id, signed);
      });
    },
  });
  return { find, confirm: (args, requestId) => confirm.execute(args, { requestId }), receipts };
}

test('public directory filters and rejects extra data', async () => {
  const search = remote.find_services;
  assert.deepEqual(search.callerOrigins, ['*']);
  const filter = { service: 'RESPITE', access: 'STEP_FREE' };
  const result = await search.execute(filter);
  assert.deepEqual(await page.find_services.execute(filter), result);
  assert.ok(result.simulation && result.items.length);
  assert.ok(result.items.every(item => item.access === filter.access && item.serviceId.startsWith('respite-')));
  assert.equal((await search.execute({ ...filter, name: 'extra' })).ok, false);
  assert.equal((await search.execute({ ...filter, access: 'bad' })).ok, false);
});
test('only local confirm_visit and Desk top-level request_visit allow writes', async () => {
  assert.deepEqual(Object.keys(page), ['find_services', 'confirm_visit']);
  assert.equal(page.confirm_visit.effect, 'irreversible');
  assert.ok(DIALOGS.confirm_visit);
  assert.deepEqual(Object.keys(remote), ['find_services', 'request_visit']);
  const action = remote.request_visit;
  assert.equal(action.effect, 'irreversible');
  assert.equal(action.availability, 'bridge');
  assert.deepEqual(action.callerOrigins, [DESK_ORIGIN]);
  assert.equal(action.confirmsInWindow, true);
  for (const callerOrigin of ['https://other.invalid', DESK_ORIGIN])
    assert.equal((await action.execute(visit, { callerOrigin, requestId: 'id' })).reason, 'FORBIDDEN');
});
test('invalid pair, invalid request and future version do not write', async () => {
  const { confirm, receipts } = await fixture();
  assert.equal((await confirm({ ...visit, serviceId: catalog[1].serviceId }, 'a')).reason, 'INVALID_PAIR');
  assert.equal((await confirm(visit, '')).reason, 'INVALID_REQUEST');
  assert.equal((await confirm({ ...visit, expectedVersion: 2 }, 'a')).reason, 'STALE_VERSION');
  assert.equal(receipts.size, 0);
});
test('confirmation increments version once and rejects replays even with a fresh version', async () => {
  const { find, confirm, receipts } = await fixture();
  const results = await Promise.all([confirm(visit, 'a'), confirm(visit, 'b')]);
  assert.deepEqual(results.map(r => r.ok).sort(), [false, true]);
  assert.equal(results.find(r => !r.ok).reason, 'STALE_VERSION');
  const current = await find.execute({ service: 'DAY', access: 'ANY' });
  assert.equal(current.items[0].slots[0].version, 2);
  const [used] = receipts.keys();
  assert.equal((await confirm({ ...visit, expectedVersion: 2 }, used)).reason, 'STALE_VERSION');
  assert.equal((await confirm(visit, 'c')).reason, 'STALE_VERSION');
  assert.equal(receipts.size, 1);
});
test('P-256 receipt verifies with the device fingerprint and fails after a one-byte change', async () => {
  const { confirm } = await fixture();
  const { receipt } = await confirm(visit, 'signed');
  assert.equal(receipt.payload.kind, 'SIMULATED_VISIT_INTENT');
  assert.equal((await verifyReceipt(receipt, { expectedIssuer: ACCESS_ORIGIN, pinnedKid: receipt.payload.kid })).trustState, 'PAIRED_DEVICE');
  receipt.payload.slotId = receipt.payload.slotId.slice(0, -1) + '2';
  assert.equal((await verifyReceipt(receipt)).reason, 'INVALID');
});

test('cancel permanently disarms the popup, even for a saved confirm handler', async t => {
  const versions = {};
  const identity = t.mock.method(device, 'identity', () => { throw Error('signing attempted'); });
  const commit = t.mock.method(device, 'commit', () => { versions[visit.slotId] = 2; });
  t.mock.method(device, 'versions', () => versions);
  const buttons = [];
  function element(tag) {
    const node = { children: [], append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; }, focus() {} };
    if (tag === 'button') buttons.push(node);
    return node;
  }
  const win = new EventTarget();
  win.top = win.self = win;
  win.opener = {};
  globalThis.window = win;
  globalThis.location = { origin: ACCESS_ORIGIN };
  globalThis.document = { createElement: element, head: element(), body: element() };
  t.after(() => { delete globalThis.window; delete globalThis.location; delete globalThis.document; });
  const pending = remote.request_visit.execute(visit, { callerOrigin: DESK_ORIGIN, requestId: 'cancel' });
  await new Promise(resolve => setImmediate(resolve));
  const [cancel, confirm] = buttons;
  const lateConfirm = confirm.onclick;
  cancel.onclick();
  assert.equal((await pending).reason, 'CANCELLED');
  await lateConfirm();
  assert.equal(identity.mock.callCount(), 0);
  assert.equal(commit.mock.callCount(), 0);
  assert.equal(versions[visit.slotId] ?? 1, 1);
  assert.ok(cancel.disabled && confirm.disabled);
  const actions = document.body.children[0].children.at(-1);
  assert.match(actions.children[0].textContent, /cancelled/i);
  assert.ok(buttons.every(b => !actions.children.includes(b)));
});

test('device recovery reads only request records, newest signed receipt first', async t => {
  const records = ['2026-12-12', '2026-12-13'].map(date => ({ payload: { issuedAt: date + 'T00:00:00.000Z' } }));
  const db = { transaction(name, mode) {
    assert.equal(name, 'device');
    assert.equal(mode, 'readonly');
    const tx = { objectStore: () => ({ getAll(range) {
      assert.deepEqual(range, ['request/', 'request0', false, true]);
      return { result: [...records] };
    } }) };
    queueMicrotask(() => tx.oncomplete());
    return tx;
  } };
  globalThis.window = { top: null, self: null };
  globalThis.location = { origin: ACCESS_ORIGIN };
  globalThis.isSecureContext = true;
  globalThis.IDBKeyRange = { bound: (...args) => args };
  globalThis.indexedDB = { open() {
    const req = { result: db };
    queueMicrotask(() => req.onsuccess());
    return req;
  } };
  t.after(() => {
    for (const key of ['window', 'location', 'isSecureContext', 'IDBKeyRange', 'indexedDB']) delete globalThis[key];
  });
  assert.deepEqual(await listReceipts(), [records[1], records[0]]);
});
