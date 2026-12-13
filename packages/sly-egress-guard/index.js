const patterns = [
  ['email', /[\w.+%-]+@[\w.-]+\.[a-z]{2,}/gi],
  ['phone', /(?<!\d)(?:\+?1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]?\d{4}(?!\d)|\+[1-9](?:[ ().-]*\d){7,14}(?!\d)/g],
  ['ssn', /(?<!\d)\d{3}[- ]?\d{2}[- ]?\d{4}(?!\d)/g],
  ['street_address', /\b\d+[a-z]?(?:-\d+)?(?:\s+[\w.'-]+){1,6}\s+(?:st(?:reet)?|ave(?:nue)?|rd|road|boulevard|blvd|lane|ln|drive|dr|court|ct|way|place|pl|parkway|pkwy|terrace|ter|highway|hwy|circle|cir)\b|\b\d+\s+Broadway\b/gi],
  ['exact_amount', /(?:[$€£]|\bUSD\b)\s*\d+(?:,\d{3})*(?:\.\d{1,2})?|\b\d+(?:,\d{3})*(?:\.\d{1,2})?\s*(?:USD|dollars?)\b|\b\d{1,3}(?:,\d{3})+(?:\.\d{2})?\b/gi],
  ['name_cue', /\b(?:my\s+)?(?:(?:mother|father|mom|dad)(?:['’]s\s+name)?|name)\s+is\s+[\p{L}.'’-]+(?:\s+[\p{L}.'’-]+)?/giu],
];

export function detectPII(text, { knownNames = [], excludeKinds = [] } = {}) {
  const excluded = new Set(excludeKinds);
  const normalized = text.normalize('NFKC');
  const hits = [];
  function collect(kind, pattern) {
    if (excluded.has(kind)) return;
    for (const match of normalized.matchAll(pattern)) {
      hits.push({ kind, start: match.index, end: match.index + match[0].length });
    }
  }
  for (const [kind, pattern] of patterns) collect(kind, pattern);
  for (const name of knownNames) {
    const literal = name.normalize('NFKC').trim();
    if (literal) collect('known_name', new RegExp(literal.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'), 'giu'));
  }
  return hits.sort((a, b) => a.start - b.start || a.end - b.end);
}

export function redactText(text, { knownNames = [], excludeKinds = [] } = {}) {
  const hits = detectPII(text, { knownNames, excludeKinds });
  if (!hits.length) return text;
  const normalized = text.normalize('NFKC');
  let output = '', cursor = 0;
  for (let i = 0; i < hits.length; i++) {
    const { start } = hits[i];
    let { end, kind } = hits[i];
    // Overlapping detections must never leave a suffix of the longer match.
    while (hits[i + 1]?.start < end) {
      const next = hits[++i];
      if (next.end > end) {
        end = next.end;
        kind = next.kind;
      }
    }
    output += normalized.slice(cursor, start) + '[REDACTED:' + kind + ']';
    cursor = end;
  }
  return output + normalized.slice(cursor);
}

export function installTraceRedactor(engine, { getKnownNames = () => [], excludeKinds = [] } = {}) {
  const { trace } = engine;
  function clean(value, knownNames, nested = false) {
    if (typeof value === 'string') return redactText(value, { knownNames, excludeKinds });
    if (Array.isArray(value)) return value.map(item => clean(item, knownNames, true));
    if (!value || typeof value !== 'object') return value;
    // Preserve the event schema. Model-supplied argument keys can themselves contain PII.
    return Object.fromEntries(Object.entries(value).map(([key, item]) =>
      [nested ? redactText(key, { knownNames, excludeKinds }) : key, clean(item, knownNames, true)]));
  }
  // Span state is retained before _emit dispatches the event to UI listeners.
  for (const method of ['start', 'update', 'end', 'note', '_emit']) {
    const original = trace[method];
    trace[method] = function (...args) {
      const names = getKnownNames();
      if (method === '_emit') return original.call(this, clean(args[0], names));
      const [idOrKind, fields] = args;
      const first = method === 'start' || method === 'note' ? clean(idOrKind, names) : idOrKind;
      return original.call(this, first, clean(fields, names));
    };
  }
}

export function installRedirectGuard(globalObj, { allowedPeerOrigins }) {
  const peers = new Set(allowedPeerOrigins);
  const original = globalObj.fetch;
  const { origin, href } = globalObj.location;
  globalObj.fetch = async (input, init) => {
    const url = new URL(input?.url ?? input, href ?? origin);
    const method = (init?.method ?? input?.method ?? 'GET').toUpperCase();
    const publicFile = /(?:\.json|\.hocon|\.m?js|\.html)$/i.test(url.pathname) && ['GET', 'HEAD'].includes(method);
    const guarded = peers.has(url.origin) || (url.origin !== origin && publicFile);
    const response = await original.call(globalObj, input, guarded ? { ...init, redirect: 'error' } : init);
    if ((response.url && new URL(response.url).origin !== url.origin) ||
        (guarded && (response.redirected || response.type === 'opaqueredirect' ||
          [301, 302, 303, 307, 308].includes(response.status)))) {
      throw new TypeError('Redirect blocked. Request a new destination explicitly.');
    }
    return response;
  };
}

function hostOf(origin) {
  const url = new URL(origin);
  if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol)) {
    throw new TypeError('Expected an HTTP(S) origin');
  }
  return url.host;
}

export function buildAllowedRoutes({ benefitsOrigin, accessOrigin, programs, scenarios, services, accesses }) {
  const benefits = hostOf(benefitsOrigin);
  const access = hostOf(accessOrigin);
  if (benefits === access) throw new TypeError('Ambiguous host');
  for (const token of [...programs, ...scenarios, ...services, ...accesses]) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_]+$/.test(token)) throw new TypeError('Invalid route token');
  }
  const rules = new Set();
  for (const id of programs) rules.add('RULES ' + id);
  for (const id of scenarios) rules.add('CASE ' + id);
  const visits = new Set();
  for (const verb of ['FIND', 'VISIT']) {
    for (const service of services) {
      for (const mode of accesses) visits.add([verb, service, mode].join(' '));
    }
  }
  return new Map([
    [benefits, { origin: benefitsOrigin, allowed: rules }],
    [access, { origin: accessOrigin, allowed: visits }],
  ]);
}

export function validateBrief(info, routes) {
  const { peerOrigin, requestText: text } = info ?? {};
  if (typeof peerOrigin !== 'string' || typeof text !== 'string' || !text ||
      text.length > 140 || /[^\x20-\x7e]/.test(text) || text.trim() !== text) {
    return { ok: false, reason: 'INVALID_BRIEF' };
  }
  const route = routes.get(peerOrigin);
  if (!route || hostOf(route.origin) !== peerOrigin) return { ok: false, reason: 'UNKNOWN_HOST' };
  if (detectPII(text).length) return { ok: false, reason: 'PII' };
  if (!route.allowed.has(text)) return { ok: false, reason: 'NOT_ALLOWED' };
  return { ok: true, origin: route.origin, text };
}

export function wrapRuntimeConsent(engine, { routes, ask }) {
  let active = true;
  engine.consent.clear();
  engine.onConsent = async info => {
    try {
      if (!active || info.kind !== 'network') return 'decline';
      const result = validateBrief(info, routes);
      if (!result.ok) return 'decline';
      const { origin, text } = result;
      const decision = await ask({ origin, text, purpose: text.split(' ')[0], est: info.est });
      return active && decision === 'allow' ? 'allow' : 'decline';
    } catch {
      return 'decline';
    }
  };
  return () => {
    active = false;
    engine.onConsent = async () => 'decline';
    engine.consent.clear();
  };
}

export function renderConsentCard(container, info) {
  return new Promise(resolve => {
    let dialog, previous;
    let settled = false;
    function finish(choice = 'decline') {
      if (settled) return;
      settled = true;
      try {
        dialog?.close();
        dialog?.remove();
        previous?.focus();
        resolve(choice);
      } catch {
        resolve('decline');
      }
    }
    try {
      const { origin, text, purpose, est } = info;
      const doc = container.ownerDocument;
      previous = doc.activeElement;
      dialog = doc.createElement('dialog');
      dialog.setAttribute('aria-label', 'Review outgoing request');
      function add(tag, content) {
        const node = doc.createElement(tag);
        node.textContent = content;
        dialog.append(node);
        return node;
      }
      add('h2', 'Send this request?');
      add('p', 'Destination: ' + origin);
      add('p', 'Purpose: ' + purpose);
      add('pre', text);
      const cost = est?.costText ?? (typeof est === 'string' ? est : 'cost unknown');
      add('p', 'Estimate (not a cap): ' + cost + (est?.totalTokens != null ? ', ' + est.totalTokens + ' tokens' : ''));
      const decline = add('button', 'Decline');
      const allow = add('button', 'Allow');
      decline.type = allow.type = 'button';
      decline.onclick = () => finish();
      allow.onclick = () => finish('allow');
      dialog.oncancel = dialog.onclose = () => finish();
      dialog.onkeydown = event => {
        if (event.key === 'Escape') finish();
      };
      container.append(dialog);
      dialog.showModal();
      decline.focus();
    } catch {
      finish();
    }
  });
}
