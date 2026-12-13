import { ACCESS_ORIGIN } from './config.js';
import { findServices, validateVisitSelection } from './lib/directory.js';
import { generateSigningKeyPair, exportSpkiBase64Url, computeKid, signVisitReceipt } from './lib/receipt.js';
import { choice, exact, schema } from './lib/web.js';

const services = ['DAY', 'RESPITE', 'TRANSIT'];
const accesses = ['ANY', 'STEP_FREE', 'LIFT'];
const fields = ['serviceId', 'slotId', 'expectedVersion'];
const stale = { ok: false, reason: 'STALE_VERSION' };

export function lookup(catalog, versions, scope = {}) {
  return {
    name: 'find_services', description: 'Find simulated services and slot versions. Confirm current versions on the Directory page.',
    effect: 'read', ...scope, inputSchema: schema({ service: choice(services), access: choice(accesses) }),
    async execute(args) {
      if (!exact(args, ['service', 'access']) || !services.includes(args.service) || !accesses.includes(args.access))
        return { ok: false, reason: 'INVALID_FILTER' };
      const current = await versions();
      const items = findServices(catalog, args).map(({ serviceId, label, sourceUrl, access, slots }) => ({
        serviceId, label, sourceUrl, access, slots: slots.map(slot => ({ ...slot, version: current[slot.slotId] ?? slot.version })),
      }));
      return { ok: true, items, simulation: true };
    },
  };
}

export function visitSchema(catalog) {
  const ids = catalog.map(item => item.serviceId);
  const slots = catalog.flatMap(item => item.slots.map(slot => slot.slotId));
  if (![ids, slots].every(list => list.length && list.every(Boolean) && new Set(list).size === list.length))
    throw new Error('Missing or duplicate service or slot ID');
  return schema({ serviceId: choice(ids), slotId: choice(slots),
    expectedVersion: { type: 'integer', minimum: 1, maximum: 2147483647 } });
}

export async function reviewDetails(catalog, args, store = device) {
  if (!exact(args, fields)) return { ok: false, reason: 'INVALID_PAIR' };
  return validateVisitSelection(catalog, { ...args, currentVersions: await store.versions() });
}

export function validRequest(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9:_-]{1,200}$/.test(id);
}

export async function confirmVisit(catalog, args, context, store = device) {
  const requestId = context?.requestId;
  if (!validRequest(requestId)) return { ok: false, reason: 'INVALID_REQUEST' };
  const selection = await reviewDetails(catalog, args, store);
  if (!selection.ok) return selection;
  if (context.signal?.aborted) return { ok: false, reason: 'CANCELLED' };
  const { privateKey, spkiBase64Url } = await store.identity();
  if (context.signal?.aborted) return { ok: false, reason: 'CANCELLED' };
  // Crypto must finish before starting the IDB transaction, which auto-closes across awaits.
  const receipt = await signVisitReceipt({ privateKey, spkiBase64Url, issuer: ACCESS_ORIGIN,
    serviceId: selection.service.serviceId, slotId: selection.slot.slotId, expectedVersion: selection.slot.version });
  if (context.signal?.aborted) return { ok: false, reason: 'CANCELLED' };
  const initial = selection.service.slots.find(slot => slot.slotId === selection.slot.slotId).version;
  const result = await store.commit(requestId, receipt, initial);
  if (result.ok && store === device) receiptUpdates?.postMessage('signed');
  return result;
}

export function commitIfCurrent(versions, duplicate, receipt, initial, save) {
  const { slotId, expectedVersion, version } = receipt.payload;
  if (duplicate || (versions[slotId] ?? initial) !== expectedVersion) return stale;
  save({ ...versions, [slotId]: version }, receipt);
  return { ok: true, receipt };
}

export const receiptUpdates = typeof window !== 'undefined' && window.top === window.self &&
  typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('careaccess-visits') : null;

let connection;
function database() {
  if (!globalThis.isSecureContext || !globalThis.indexedDB || !globalThis.crypto?.subtle ||
      window.top !== window.self || location.origin !== ACCESS_ORIGIN)
    throw new Error('Open the configured Directory in a secure top-level window with local storage enabled.');
  return connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('careaccess-visits', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('device');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function listReceipts() {
  const db = await database();
  const receipts = await new Promise((resolve, reject) => {
    const tx = db.transaction('device', 'readonly');
    const range = IDBKeyRange.bound('request/', 'request0', false, true);
    const read = tx.objectStore('device').getAll(range);
    tx.oncomplete = () => resolve(read.result);
    tx.onabort = () => reject(tx.error ?? new Error('Receipt lookup aborted'));
  });
  return receipts.sort((a, b) => b.payload.issuedAt.localeCompare(a.payload.issuedAt));
}

async function transaction(mode, keys, apply) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('device', mode);
    const store = tx.objectStore('device');
    const reads = keys.map(key => store.get(key));
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error ?? new Error('Device transaction aborted'));
    // Requests on one object store complete in queue order.
    reads.at(-1).onsuccess = () => {
      try { result = apply(store, ...reads.map(read => read.result)); }
      catch (error) { tx.abort(); reject(error); }
    };
  });
}

export const device = {
  versions: () => transaction('readonly', ['versions'], (_, versions) => versions ?? {}),
  async identity() {
    const existing = await transaction('readonly', ['identity'], (_, key) => key);
    if (existing) return existing;
    const { privateKey, publicKey } = await generateSigningKeyPair();
    const spkiBase64Url = await exportSpkiBase64Url(publicKey);
    const kid = await computeKid(await crypto.subtle.exportKey('spki', publicKey));
    const identity = { privateKey, spkiBase64Url, kid };
    return transaction('readwrite', ['identity'], (store, concurrent) => {
      if (concurrent) return concurrent;
      store.add(identity, 'identity');
      return identity;
    });
  },
  commit(requestId, receipt, initial) {
    const key = 'request/' + requestId;
    return transaction('readwrite', ['versions', key], (store, versions, prior) =>
      commitIfCurrent(versions ?? {}, prior, receipt, initial, (updated, signed) => {
        store.add(signed, key);
        store.put(updated, 'versions');
      }));
  },
};

export function localActions(catalog, store = device) {
  const versions = store === device && typeof window === 'undefined' ? () => ({}) : store.versions;
  return [lookup(catalog, versions), {
    name: 'confirm_visit', effect: 'irreversible', inputSchema: visitSchema(catalog),
    description: 'After local review, sign a simulated visit intent for a selected slot. No actual booking.',
    async execute(args, context) {
      const result = await confirmVisit(catalog, args, context, store);
      if (result.ok && typeof window !== 'undefined')
        window.dispatchEvent(new CustomEvent('visit-signed', { detail: result.receipt }));
      return result;
    },
  }];
}
