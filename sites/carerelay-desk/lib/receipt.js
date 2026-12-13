const curve = { name: 'ECDSA', namedCurve: 'P-256' };
const algorithm = { name: 'ECDSA', hash: 'SHA-256' };
const fields = ['v', 'issuer', 'kind', 'id', 'serviceId', 'slotId', 'expectedVersion', 'version', 'issuedAt', 'kid'];
const kind = 'SIMULATED_VISIT_INTENT';

function encode(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decode(value, length) {
  if (typeof value !== 'string' || !/^[\w-]+$/.test(value) || value.length !== Math.ceil(length * 4 / 3)) {
    throw new TypeError('Invalid base64url length or alphabet');
  }
  const bytes = Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
  if (encode(bytes) !== value) throw new TypeError('Non-canonical base64url');
  return bytes;
}

export function generateSigningKeyPair(extractable = false) {
  return globalThis.crypto.subtle.generateKey(curve, extractable, ['sign', 'verify']);
}

export async function exportSpkiBase64Url(publicKey) {
  return encode(await globalThis.crypto.subtle.exportKey('spki', publicKey));
}

export async function computeKid(spkiBytes) {
  return encode(await globalThis.crypto.subtle.digest('SHA-256', spkiBytes));
}

function exactKeys(obj, names) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) ||
      Reflect.ownKeys(obj).length !== names.length || !names.every(name => Object.hasOwn(obj, name))) {
    throw new TypeError('Unexpected receipt fields');
  }
}

function validId(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}$/i.test(value);
}

export function canonicalPayloadBytes(p) {
  exactKeys(p, fields);
  const url = new URL(p.issuer);
  if (p.v !== 1 || p.kind !== kind || url.origin !== p.issuer || !['https:', 'http:'].includes(url.protocol) ||
      typeof p.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(p.id) ||
      !validId(p.serviceId) || !validId(p.slotId) ||
      !Number.isInteger(p.expectedVersion) || p.expectedVersion < 1 || p.expectedVersion > 2147483647 ||
      p.version !== p.expectedVersion + 1 || typeof p.issuedAt !== 'string' ||
      new Date(p.issuedAt).toISOString() !== p.issuedAt) {
    throw new TypeError('Invalid receipt payload');
  }
  decode(p.kid, 32);
  return new TextEncoder().encode(JSON.stringify(fields.map(field => p[field])));
}

export async function signVisitReceipt({
  privateKey, spkiBase64Url, issuer, serviceId, slotId, expectedVersion, issuedAt = new Date().toISOString(),
}) {
  // Web Crypto exports uncompressed P-256 points in a 91-byte SPKI.
  const kid = await computeKid(decode(spkiBase64Url, 91));
  const payload = {
    v: 1, issuer, kind, id: globalThis.crypto.randomUUID(), serviceId, slotId,
    expectedVersion, version: expectedVersion + 1, issuedAt, kid,
  };
  const signature = await globalThis.crypto.subtle.sign(algorithm, privateKey, canonicalPayloadBytes(payload));
  if (signature.byteLength !== 64) throw new TypeError('Expected a raw P-256 signature');
  return { payload, spki: spkiBase64Url, signature: encode(signature) };
}

export async function verifyReceipt(receipt, { expectedIssuer, pinnedKid } = {}) {
  const invalid = { ok: false, reason: 'INVALID' };
  try {
    exactKeys(receipt, ['payload', 'spki', 'signature']);
    const payload = structuredClone(receipt.payload);
    const data = canonicalPayloadBytes(payload);
    const spki = decode(receipt.spki, 91);
    const signature = decode(receipt.signature, 64);
    if (expectedIssuer !== undefined && expectedIssuer !== payload.issuer) {
      return { ok: false, reason: 'ISSUER_MISMATCH' };
    }
    const kid = await computeKid(spki);
    if (kid !== payload.kid || (pinnedKid !== undefined && pinnedKid !== kid)) {
      return { ok: false, reason: 'KID_MISMATCH' };
    }
    const key = await globalThis.crypto.subtle.importKey('spki', spki, curve, false, ['verify']);
    if (!await globalThis.crypto.subtle.verify(algorithm, key, signature, data)) return invalid;
    return { ok: true, trustState: pinnedKid === undefined ? 'UNPINNED' : 'PAIRED_DEVICE', kid, payload };
  } catch {
    return invalid;
  }
}
