import { generateSigningKeyPair, exportSpkiBase64Url, signVisitReceipt, verifyReceipt } from './lib/receipt.js';
import { ACCESS_ORIGIN } from './config.js';
import { byId } from './lib/web.js';

export async function sampleReceipt(catalog) {
  const { publicKey, privateKey } = await generateSigningKeyPair();
  const { serviceId, slots: [slot] } = catalog[0];
  return signVisitReceipt({ privateKey, spkiBase64Url: await exportSpkiBase64Url(publicKey),
    issuer: ACCESS_ORIGIN, serviceId, slotId: slot.slotId, expectedVersion: slot.version });
}

export function flipByte(receipt) {
  const bytes = Uint8Array.from(atob(receipt.signature.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
  if (bytes.length !== 64) throw new Error('Invalid signature length');
  bytes[10] ^= 1;
  return { ...receipt, signature: btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '') };
}

export function setupVerification(catalog) {
  const json = byId('json');
  const pin = byId('pin');
  const status = byId('validity');
  let sampleKid;
  let revision = 0;
  function show(text, style = '') {
    status.className = style ? 'badge ' + style : '';
    status.textContent = text;
  }
  async function verify(tamper = false) {
    const current = ++revision;
    try {
      if (json.value.length > 65536) throw new Error();
      let receipt = JSON.parse(json.value);
      if (tamper) {
        receipt = flipByte(receipt);
        json.value = JSON.stringify(receipt, null, 2);
      }
      const result = await verifyReceipt(receipt, { expectedIssuer: ACCESS_ORIGIN, pinnedKid: pin.value.trim() || undefined });
      if (current !== revision) return;
      if (!result.ok) {
        const detail = result.reason === 'INVALID' ? 'Signature mismatch (tampered or invalid)' : result.reason;
        return show('INVALID · ' + detail, 'error');
      }
      const sample = result.kid === sampleKid;
      show('VALID (' + (sample ? 'UNPINNED' : result.trustState) + ') · ' +
        (sample ? 'Local sample only · ' : '') + result.payload.slotId, 'ELIGIBLE');
    } catch { show('INVALID · Check the signed JSON.', 'error'); }
  }
  byId('check').onclick = () => verify();
  byId('tamper').onclick = () => verify(true);
  json.oninput = pin.oninput = () => { revision++; show('Changed · Verify again'); };
  byId('sample').onclick = async () => {
    const current = ++revision;
    try {
      const receipt = await sampleReceipt(catalog);
      if (current !== revision) return;
      sampleKid = receipt.payload.kid;
      pin.value = '';
      byId('file').value = '';
      if (byId('file-name')) byId('file-name').textContent = 'Local sample generated';
      json.value = JSON.stringify(receipt, null, 2);
      await verify();
    } catch { show('Sample unavailable. Use a secure browser with Web Crypto.', 'error'); }
  };
  byId('file').onchange = async event => {
    const [file] = event.target.files;
    if (!file) return;
    if (byId('file-name')) byId('file-name').textContent = file.name;
    const current = ++revision;
    json.value = '';
    if (file.size > 65536) return show('INVALID · Maximum file size is 64 KiB.', 'error');
    try {
      const text = await file.text();
      if (current !== revision) return;
      json.value = text;
      await verify();
    } catch { show('Cannot read this file.', 'error'); }
  };
}
