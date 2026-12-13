import { catalog } from './site-actions.js';
import { DESK_ORIGIN } from './config.js';
import { byId, el, button, fixedTasks, mountAssistant, offline } from './lib/web.js';
import { device, listReceipts, lookup, receiptUpdates, reviewDetails, localActions } from './visits.js';
import { downloadButton, refusal, summary } from './visit-ui.js';

export const DIALOGS = { confirm_visit: { title: 'Review simulated visit', confirm: 'Confirm simulated intent' } };

export async function review(items) {
  if (items.length !== 1 || items[0].origin !== location.origin || items[0].action !== 'confirm_visit')
    throw new Error('Review one Directory visit at a time.');
  const selection = await reviewDetails(catalog, items[0].arguments);
  if (!selection.ok) throw new Error(refusal(selection.reason));
  const dialog = byId('review');
  if (dialog.open) return false;
  byId('review-title').textContent = DIALOGS.confirm_visit.title;
  byId('approve').textContent = DIALOGS.confirm_visit.confirm;
  byId('details').replaceChildren(summary(selection, location.origin));
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.onclose = () => resolve(dialog.returnValue === 'confirm');
    dialog.showModal();
  });
}

let writable = false;
let revision = 0;
const accessLabel = { ANY: 'Access unspecified', STEP_FREE: 'Step-free', LIFT: 'Lift available' };
async function render() {
  const current = ++revision;
  const args = { service: byId('service').value, access: byId('access').value };
  const search = lookup(catalog, writable ? device.versions : () => ({}));
  let result;
  try { result = await search.execute(args); }
  catch {
    writable = false;
    byId('problem').textContent = 'Device storage unavailable. Showing the public snapshot only.';
    return render();
  }
  if (current !== revision) return;
  const grid = byId('services');
  grid.replaceChildren();
  byId('count').textContent = result.items.length + (result.items.length === 1 ? ' matching service' : ' matching services');
  for (const item of result.items) {
    const card = el('article');
    const service = catalog.find(s => s.serviceId === item.serviceId);
    card.append(el('div', service.borough, 'eyebrow'), el('h3', item.label), el('span', accessLabel[item.access], 'badge'));
    for (const slot of item.slots) {
      const args = { serviceId: item.serviceId, slotId: slot.slotId, expectedVersion: slot.version };
      const pick = button(slot.label, () => startVisit(args, pick));
      pick.append(el('small', 'Review visit →  v' + slot.version));
      pick.disabled = !writable;
      card.append(pick);
    }
    grid.append(card);
  }
}

async function startVisit(args, pick) {
  byId('problem').textContent = '';
  pick.disabled = true;
  try {
    if (!await review([{ origin: location.origin, action: 'confirm_visit', arguments: args }])) return;
    const [, confirm] = localActions(catalog);
    const result = await confirm.execute(args, { requestId: crypto.randomUUID() });
    if (!result.ok) throw new Error(refusal(result.reason));
  } catch (error) {
    byId('problem').textContent = error.message;
    await render();
  } finally { pick.disabled = false; }
}

async function refreshReceipts() {
  const list = byId('receipts');
  let receipts;
  try { receipts = await listReceipts(); }
  catch {
    list.textContent = 'Cannot read receipts. Open Directory in the browser used to sign, with device storage enabled.';
    return;
  }
  list.replaceChildren();
  if (!receipts.length) list.textContent = 'No signed receipts saved yet.';
  for (const receipt of receipts) {
    const { slotId, issuedAt, version } = receipt.payload;
    const row = el('div', undefined, 'row');
    row.append(el('span', slotId + ' · v' + version + ' · ' + new Date(issuedAt).toLocaleString()), downloadButton(receipt));
    list.append(row);
  }
}

function refreshDevice() {
  refreshReceipts();
  if (writable) render();
}

async function start() {
  byId('desk').href = DESK_ORIGIN + '/#verify';
  byId('service').onchange = byId('access').onchange = render;
  window.addEventListener('visit-signed', ({ detail }) => {
    const panel = byId('receipt');
    panel.hidden = false;
    const save = downloadButton(detail);
    panel.replaceChildren(el('h2', 'Simulated intent signed'), el('p', detail.payload.slotId + ' · New version ' + detail.payload.version), save);
    save.focus();
    refreshDevice();
  });
  window.addEventListener('focus', refreshDevice);
  receiptUpdates?.addEventListener('message', refreshDevice);
  refreshReceipts();
  await render();
  try {
    const { kid } = await device.identity();
    writable = true;
    byId('kid').textContent = kid;
    byId('copy').disabled = false;
    byId('copy').onclick = async () => {
      try {
        await navigator.clipboard.writeText(kid);
        byId('copied').textContent = 'Copied';
      } catch { byId('copied').textContent = 'Select the fingerprint and copy it manually.'; }
    };
    await render();
  } catch {
    byId('kid').textContent = 'Signing unavailable';
    byId('problem').textContent = 'Open the configured secure Directory with IndexedDB enabled to sign visits.';
  }
  import('./runtime/index.js').then(({ boot }) => mountAssistant(boot, import.meta.url, engine => {
    engine.onActionConfirm = review;
    fixedTasks(engine, [
      ['Find day programs', 'FIND DAY ANY'],
      ['Find respite care', 'FIND RESPITE ANY'],
      ['Find transportation', 'FIND TRANSIT ANY'],
      ['Simulate a day visit with lift access', 'VISIT DAY LIFT'],
    ]);
  })).catch(offline);
}
if (typeof document !== 'undefined') start();
