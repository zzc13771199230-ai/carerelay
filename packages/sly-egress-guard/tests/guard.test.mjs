import test from 'node:test';
import { TraceBus } from '../../../sites/carerelay-desk/runtime/trace.js';
import assert from 'node:assert/strict';
import { installTraceRedactor, installRedirectGuard, redactText, detectPII, validateBrief, buildAllowedRoutes, wrapRuntimeConsent, renderConsentCard } from '../index.js';

const options = {
  benefitsOrigin: 'http://localhost:8081', accessOrigin: 'http://[::1]:8082',
  programs: ['pace', 'liheap_ny_heap'], scenarios: ['PACE_54', 'PACE_55', 'PACE_PENDING'],
  services: ['DAY', 'RESPITE', 'TRANSIT'], accesses: ['ANY', 'STEP_FREE', 'LIFT'],
};
const routes = buildAllowedRoutes(options);
const b = 'localhost:8081', a = '[::1]:8082';
const info = { kind: 'network', peerOrigin: b, requestText: 'RULES pace', est: { totalTokens: 12 } };

test('PII spans use normalized offsets and never contain matched values', () => {
  for (const [kind, sample] of [
    ['email', 'test＠example.org'], ['phone', '(212) 555-0100'], ['phone', '+44 20 7946 0958'],
    ['ssn', '123-45-6789'], ['street_address', '123 West Main Street'], ['exact_amount', '＄１,８５０'],
    ['exact_amount', '1850.25 USD'], ['known_name', 'Mira (Demo)'], ['name_cue', 'my mother is Jo'],
    ['name_cue', 'my father is Jim'], ['name_cue', 'my name is Eva'],
  ]) {
    const matches = detectPII('ﬁ ' + sample, { knownNames: ['mira (demo)'] });
    assert.deepEqual(matches.find(hit => hit.kind === kind), {
      kind, start: 3, end: 3 + sample.normalize('NFKC').length,
    });
    for (const match of matches) assert.deepEqual(Object.keys(match), ['kind', 'start', 'end']);
  }
});

test('each exact command belongs to precisely one peer', () => {
  assert.equal(routes.get(b).allowed.size, 5);
  assert.equal(routes.get(a).allowed.size, 18);
  for (const [peerOrigin, { origin, allowed }] of routes) {
    for (const text of allowed) {
      assert.deepEqual(validateBrief({ peerOrigin, requestText: text }, routes), { ok: true, origin, text });
      assert.equal(validateBrief({ peerOrigin: peerOrigin === a ? b : a, requestText: text }, routes).ok, false);
    }
  }
  for (const peerOrigin of ['unknown', options.benefitsOrigin, b + '/peer', 'localhost', null]) {
    assert.equal(validateBrief({ ...info, peerOrigin }, routes).ok, false);
  }
  for (const requestText of ['RULES pace extra', 'RULES  pace', 'CASE pace', 'RULES https://peer.org']) {
    assert.equal(validateBrief({ ...info, requestText }, routes).ok, false);
  }
  assert.throws(() => buildAllowedRoutes({ ...options, accessOrigin: 'https://' + b }));
  assert.throws(() => buildAllowedRoutes({ ...options, services: ['DAY extra'] }));
});

test('rejects invalid raw input and PII even in an overbroad set', () => {
  const bad = [null, {}, 42, '', 'RULES pace ', ' RULES pace', 'RULES\npace', 'RULES\tpace',
    'RULES pa\u200bce', 'ＲULES pace', 'café', 'x\x7f', 'x'.repeat(141), '$1,850', 'test@example.org'];
  const unsafe = new Map([[b, { origin: options.benefitsOrigin, allowed: new Set(bad) }]]);
  for (const requestText of bad) assert.equal(validateBrief({ ...info, requestText }, unsafe).ok, false);
});

test('install clears Always and only an explicit approval authorizes the exact request', async () => {
  const engine = { consent: new Map([[b, 'always']]) };
  const shown = [];
  const dispose = wrapRuntimeConsent(engine, { routes, ask: card => { shown.push(card); return 'allow'; } });
  assert.equal(engine.consent.size, 0);
  for (const item of [null, { ...info, kind: 'mcp' }, { ...info, requestText: 'RULES pace x' }]) {
    assert.equal(await engine.onConsent(item), 'decline');
  }
  assert.equal(await engine.onConsent(info), 'allow');
  assert.deepEqual(shown, [{ origin: options.benefitsOrigin, text: info.requestText, purpose: 'RULES', est: info.est }]);
  engine.consent.set(b, 'always');
  const pending = engine.onConsent(info);
  dispose();
  assert.equal(engine.consent.size, 0);
  assert.equal(await pending, 'decline');
  assert.equal(await engine.onConsent(info), 'decline');
});

test('errors and ambiguous decisions fail closed', async () => {
  const engine = { consent: new Map() };
  for (const ask of [() => {}, () => 'always', () => true, () => { throw Error(); }, async () => { throw Error(); }]) {
    wrapRuntimeConsent(engine, { routes, ask });
    assert.equal(await engine.onConsent(info), 'decline');
  }
  assert.equal(await renderConsentCard(null, {}), 'decline');
});

test('isolated DOM double checks consent text, initial focus, Escape and both decisions', async () => {
  for (const choice of ['Escape', 'Decline', 'Allow']) {
    let focused;
    class Node {
      children = [];
      setAttribute() {}
      append(node) { this.children.push(node); }
      focus() { focused = this; }
      showModal() {}
      close() {}
      remove() { this.removed = true; }
    }
    const container = new Node();
    container.ownerDocument = { activeElement: container, createElement: () => new Node() };
    const answer = renderConsentCard(container, { text: '<unsafe>', origin: options.accessOrigin, purpose: 'VISIT', est: info.est });
    const [dialog] = container.children;
    assert.equal(focused.textContent, 'Decline');
    assert.ok(dialog.children.some(node => node.textContent === '<unsafe>'));
    if (choice === 'Escape') dialog.onkeydown({ key: choice });
    else dialog.children.find(node => node.textContent === choice).onclick();
    assert.equal(await answer, choice.toLowerCase() === 'allow' ? 'allow' : 'decline');
    assert.equal(focused, container);
    assert.equal(dialog.removed, true);
  }
});

test('PII never reaches stored spans, live DOM events or exported trace', () => {
  const engine = { trace: new TraceBus() };
  const { trace } = engine;
  let name = 'Mira Example';
  installTraceRedactor(engine, { getKnownNames: () => [name] });
  const live = [];
  trace.addEventListener('event', event => live.push(JSON.stringify(event.detail)));
  const args = { request: 'email alice@example.com', names: [name] };
  const id = trace.start('tool', { args });
  assert.equal(trace.events[0].args.request, 'email [REDACTED:email]');
  assert.equal(args.request, 'email alice@example.com');
  name = 'Jon Sample';
  trace.update(id, { nested: { note: name, 'alice@example.com': true } });
  trace.end(id, { result: [args.request] });
  trace.note('error', { message: name });
  trace._emit({ kind: 'tool', text: args.request });
  assert.equal(live.length, 5);
  for (const value of [live, [...trace.spans.values()], trace.events, trace.export()])
    assert.doesNotMatch(JSON.stringify(value), /alice|example\.com|Mira Example|Jon Sample/i);
  assert.equal(redactText('ﬁ Ａlice＠example.com', { knownNames: ['Alice'] }), 'fi [REDACTED:email]');
  assert.equal(
    redactText('Limit $1,836 for Mira Example (alice@example.com)', { knownNames: ['Mira Example'], excludeKinds: ['exact_amount'] }),
    'Limit $1,836 for [REDACTED:known_name] ([REDACTED:email])',
  );
});

test('redirect guard rejects raw and followed peer redirects without changing normal fetches', async () => {
  const calls = [];
  const peer = options.benefitsOrigin + '/agent-manifest.json';
  let response = { status: 200, url: peer };
  const host = { location: { origin: 'https://desk.test' }, async fetch(input, init) {
    calls.push(init);
    return response;
  } };
  installRedirectGuard(host, { allowedPeerOrigins: [options.benefitsOrigin] });
  assert.equal(await host.fetch(new Request(peer), { redirect: 'follow' }), response);
  assert.equal(calls.at(-1).redirect, 'error');
  response = { status: 302, url: peer };
  await assert.rejects(host.fetch(peer));
  response = { status: 200, url: 'https://elsewhere.test/file' };
  await assert.rejects(host.fetch(new URL(peer)));
  await assert.rejects(host.fetch('/local.json'));
  response = { status: 200, url: host.location.origin + '/local.json' };
  assert.equal(await host.fetch('/local.json'), response);
  assert.equal(calls.at(-1)?.redirect, undefined);
  response = { status: 200, url: 'https://router.test/v1/chat/completions' };
  await host.fetch(response.url, { method: 'POST' });
  assert.deepEqual(calls.at(-1), { method: 'POST' });
  response = { status: 200, url: 'https://new.test/network.network.json' };
  await host.fetch(response.url);
  assert.equal(calls.at(-1).redirect, 'error');
});
