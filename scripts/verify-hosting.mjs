import { parseArgs } from 'node:util';

const { values: { origin, network } } = parseArgs({
  options: { origin: { type: 'string' }, network: { type: 'string' } },
});
if (!origin || !network || !/^[a-zA-Z0-9_-]+$/.test(network) ||
    !/^https?:\/\//.test(origin) || new URL(origin).origin !== origin) {
  throw new Error('Usage: verify-hosting.mjs --origin <canonical HTTP(S) origin> --network <network name>');
}

const publicFiles = ['/agent-manifest.json', '/' + network + '.network.json', '/links.json', '/agent-mcp.json',
  '/.well-known/nsdeploy.json', '/.well-known/nsdeploy-agent.json'];
const bridge = '/bridge/action-bridge.html';
const worker = '/runtime/sandbox-worker.js';
const missing = '/__carerelay_missing_page__';

async function check(path) {
  const response = await fetch(origin + path, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
  const errors = [];
  const header = name => response.headers.get(name);
  const requireHeader = (name, expected) => {
    if (header(name) !== expected) errors.push(name + ' must be ' + expected);
  };
  const status = path === missing ? 404 : 200;
  if (response.status !== status) errors.push('expected HTTP ' + status + ', got ' + response.status);
  const mime = header('content-type')?.split(';')[0].trim().toLowerCase();
  if (publicFiles.includes(path)) {
    requireHeader('Access-Control-Allow-Origin', '*');
    if (mime !== 'application/json') errors.push('expected JSON MIME');
    if (response.status === 200 && mime === 'application/json') {
      const value = await response.json();
      if (!value || typeof value !== 'object') errors.push('expected JSON object');
    }
  } else if (path === worker) {
    if (!['application/javascript', 'text/javascript'].includes(mime)) errors.push('expected JavaScript MIME');
  } else if (mime !== 'text/html') errors.push('expected HTML MIME');
  if (!response.bodyUsed) await response.body?.cancel();

  requireHeader('Referrer-Policy', 'no-referrer');
  requireHeader('X-Content-Type-Options', 'nosniff');
  if (header('Cross-Origin-Opener-Policy')?.split(';')[0].trim() === 'same-origin') {
    errors.push('COOP same-origin can break the popup handshake');
  }
  const policies = (header('Content-Security-Policy') ?? '').split(',').map(policy =>
    policy.split(';').map(part => part.trim().toLowerCase().replace(/\s+/g, ' ')));
  function directive(name, value) {
    if (!policies.some(parts => parts.find(part => part.split(' ')[0] === name) === name + ' ' + value)) {
      errors.push('missing CSP ' + name + ' ' + value);
    }
  }
  if (path === bridge) {
    if (header('X-Frame-Options') !== null || policies.flat().some(part => /^frame-ancestors\b/.test(part))) {
      errors.push('bridge must permit framing');
    }
  } else {
    requireHeader('X-Frame-Options', 'DENY');
    directive('frame-ancestors', "'none'");
  }
  if (path === worker) {
    directive('default-src', "'none'");
    directive('script-src', 'blob:');
    directive('connect-src', "'none'");
    directive('worker-src', "'none'");
  }
  if (errors.length) throw new Error(errors.join(', '));
}

for (const path of [...publicFiles, bridge, '/', '/index.html', missing, worker]) {
  try {
    await check(path);
    console.log('PASS', path);
  } catch (error) {
    console.error('FAIL', path, error.message, error.cause?.code ?? '');
    process.exitCode = 1;
  }
}
