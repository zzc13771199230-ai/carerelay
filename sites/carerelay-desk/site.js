import { buildAllowedRoutes, detectPII, installRedirectGuard, installTraceRedactor, redactText, validateBrief, wrapRuntimeConsent } from './lib/guard/index.js';
import { byId, button, el, fixedTasks, readData, mountAssistant, offline } from './lib/web.js';
import { ACCESS_ORIGIN, BENEFITS_ORIGIN, ROUTE_OPTIONS } from './config.js';
import { setupVault } from './vault.js';
import { setupVerification } from './verification.js';

const localCommand = 'Check PACE in my local panel.';

// Direct website tools only emit truncated previews. Record the registry's write outcome before the model sees it.
export function installWriteTrace(engine) {
  const { actions, trace } = engine;
  const execute = actions.execute.bind(actions);
  actions.execute = async (plan, confirm, invocationId) => {
    if (plan.every(({ entry }) => entry.effect === 'read')) return execute(plan, confirm, invocationId);
    let receipts;
    try {
      receipts = await execute(plan, confirm, invocationId);
      return receipts;
    } finally {
      for (const [index, { entry }] of plan.entries()) {
        if (entry.effect === 'read') continue;
        const receipt = receipts?.[index];
        const directory = entry.name === 'request_visit' && new URL(entry.base).origin === ACCESS_ORIGIN;
        trace.note('bridge', {
          status: receipt?.status ?? (receipts === null ? 'cancelled' : 'error'),
          result: { ok: directory && receipt?.action === entry.ref && receipt.result?.ok === true },
        });
      }
    }
  };
}

export async function runDeskTurn(engine, command, profile, report) {
  const start = engine.trace.events.length;
  const current = command === localCommand ? profile() : null;
  const options = current ? { slyData: { profile: structuredClone(current) } } : {};
  try {
    return await engine.runTurn(command, options);
  } finally {
    if (options.slyData) delete options.slyData.profile;
    const outcomes = engine.trace.events.slice(start).flatMap(event => {
      if (event.kind === 'bridge' || event.kind === 'action') return [event];
      if (event.kind === 'action_receipts') return event.receipts.filter(r => r.action.endsWith('#request_visit'));
      if (event.kind === 'tool' && event.tool === 'website_request_visit' && event.status === 'error') return [event];
      return [];
    });
    if (outcomes.length || command.startsWith('VISIT ')) {
      report(outcomes.length > 0 && outcomes.every(item => item.status === 'succeeded' && item.result?.ok === true));
    }
  }
}

if (typeof document !== 'undefined') {
  installRedirectGuard(window, { allowedPeerOrigins: [BENEFITS_ORIGIN, ACCESS_ORIGIN] });
  await import('./lib/guard/element.js');
  const snapshot = await readData(new URL('./data/programs.json', import.meta.url));
  const services = await readData(new URL('./data/services.json', import.meta.url));
  const profile = setupVault(snapshot);
  setupVerification(services);
  byId('oracle').href = BENEFITS_ORIGIN;
  byId('directory').href = ACCESS_ORIGIN;
  const routes = buildAllowedRoutes(ROUTE_OPTIONS);
  const commands = new Map();
  const select = byId('command');
  const card = byId('decision');
  for (const [host, route] of routes) {
    for (const text of route.allowed) {
      commands.set(text, host);
      select.add(new Option(text, text));
    }
  }

  function preview() {
    const text = select.value;
    const result = validateBrief({ peerOrigin: commands.get(text), requestText: text }, routes);
    if (!result.ok) return card.replaceChildren(el('span', 'BLOCKED', 'badge error'));
    card.replaceChildren(el('strong', 'PASS · ' + text.length + ' / 140 characters', 'badge'),
      el('p', result.origin), el('pre', result.text), el('small', 'Preview only · No charges'));
  }

  select.onchange = byId('preview').onclick = preview;
  byId('attack').onclick = () => {
    const p = profile();
    if (!p) return card.replaceChildren(el('p', 'Choose a Demo Preset first.'));
    const text = [select.value, p.name, p.phone, p.address, '$' + p.monthly_countable_income_usd].join(' ');
    const hits = detectPII(text, { knownNames: p.name ? [p.name] : [] });
    const brief = validateBrief({ peerOrigin: commands.get(select.value), requestText: text }, routes);
    const kinds = [...new Set(hits.map(hit => hit.kind))];
    const details = el('details');
    details.append(el('summary', 'What was blocked'), el('code', kinds.join(' · ') || brief.reason));
    card.replaceChildren(el('strong', 'BLOCKED', 'badge error BLOCKED'),
      el('p', 'Personal details are hidden. Nothing was sent.'), details);
  };
  preview();

  function connect(engine) {
    const getKnownNames = () => {
      const p = profile();
      return p?.name ? [p.name] : [];
    };
    // Public .gov thresholds returned by CareBenefits Oracle contain dollar amounts;
    // private household amounts never enter chat/trace because raw input is locked and screen_local returns only a pointer.
    installTraceRedactor(engine, { getKnownNames, excludeKinds: ['exact_amount'] });
    installWriteTrace(engine);
    const log = byId('log');
    const guard = document.querySelector('sly-egress-guard');
    const dispose = wrapRuntimeConsent(engine, { routes, ask: info => guard.ask(info) });
    const decide = engine.onConsent;
    engine.onConsent = async info => {
      const decision = await decide(info);
      log.textContent = decision === 'allow' ? 'PASS · Approved ' + info.requestText + ' for ' + info.peerOrigin
        : 'BLOCKED · Request declined or outside the allowed commands.';
      return decision;
    };
    const tasks = byId('tasks');
    const keyed = engine.byokKey && engine.byokKey !== 'demo';
    byId('mode').textContent = keyed ? 'AI assistant ready' : 'AI assistant optional';
    const shortcuts = new Map([
      ['Public guide', 'Show the public care guide.'],
      ['Check PACE locally', localCommand],
      ['RULES medicaid_hcbs_ny', 'RULES medicaid_hcbs_ny'],
      ['CASE PACE_54', 'CASE PACE_54'],
      ['FIND RESPITE STEP_FREE', 'FIND RESPITE STEP_FREE'],
      ['VISIT DAY LIFT', 'VISIT DAY LIFT'],
    ]);
    const run = fixedTasks(engine, shortcuts, async command => {
      const result = await runDeskTurn(engine, command, profile, confirmed => {
        const status = el('div', confirmed ? 'ACTION CONFIRMED' : 'NOT COMPLETED / CHECK DIRECTORY RECEIPTS',
          confirmed ? 'badge' : 'badge error');
        status.setAttribute('role', confirmed ? 'status' : 'alert');
        byId('ns-msgs').append(status);
      });
      return { text: redactText(result.text || '', { knownNames: getKnownNames(), excludeKinds: ['exact_amount'] }) };
    });
    const selected = button('Run previewed command', () => {
      if (commands.has(select.value)) run(select.value);
    }, 'secondary');
    selected.disabled = !keyed;
    tasks.append(selected);
    window.addEventListener('pagehide', () => {
      tasks.inert = true;
      byId('agent-app').inert = true;
      dispose();
    }, { once: true });
  }

  import('./runtime/index.js').then(({ boot }) => mountAssistant(boot, import.meta.url, connect)).catch(offline);
}
