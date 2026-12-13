import { ACCESS_ORIGIN, DESK_ORIGIN } from '../config.js';
import { visitSchema, confirmVisit, reviewDetails, validRequest } from '../visits.js';
import { button, el } from '../lib/web.js';
import { downloadButton, refusal, summary } from '../visit-ui.js';

export function requestVisit(catalog) {
  return {
    name: 'request_visit', description: 'Review one selected simulated visit in the Directory window. No fee. Returns a signed intent only after confirmation.',
    effect: 'irreversible', inputSchema: visitSchema(catalog), availability: 'bridge',
    callerOrigins: [DESK_ORIGIN], confirmsInWindow: true,
    async execute(args, context) {
      if (context?.callerOrigin !== DESK_ORIGIN || typeof window === 'undefined' ||
          window.top !== window.self || !window.opener || location.origin !== ACCESS_ORIGIN)
        return { ok: false, reason: 'FORBIDDEN' };
      if (!validRequest(context.requestId)) return { ok: false, reason: 'INVALID_REQUEST' };
      const selection = await reviewDetails(catalog, args);
      if (!selection.ok) return selection;
      return reviewWindow(selection, signal => confirmVisit(catalog, args, { ...context, signal }), context.signal);
    },
  };
}

function reviewWindow(selection, sign, signal) {
  document.title = 'Review simulated visit · CareAccess Directory';
  const sheet = el('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('../styles.css', import.meta.url).href;
  document.head.append(sheet);
  const box = el('main', undefined, 'hero');
  document.body.replaceChildren(box);
  return new Promise(resolve => {
    const actions = el('div', undefined, 'row');
    const controller = new AbortController();
    let settled = false;
    function finish(result) {
      settled = true;
      signal?.removeEventListener('abort', decline);
      window.removeEventListener('pagehide', decline);
      resolve(result);
    }
    function decline() {
      if (settled) return;
      settled = true;
      controller.abort();
      cancel.disabled = confirm.disabled = true;
      actions.replaceChildren(el('p', 'Cancelled. No further action is available.', 'note'));
      finish({ ok: false, reason: 'CANCELLED' });
    }
    const cancel = button('Cancel', decline, 'secondary');
    const confirm = button('Confirm simulated intent', async () => {
      if (settled || confirm.disabled) return;
      cancel.disabled = confirm.disabled = true;
      let result;
      if (settled || signal?.aborted) return decline();
      try { result = await sign(controller.signal); }
      catch { result = { ok: false, reason: 'STORAGE_OR_SIGNING_FAILED' }; }
      if (settled) return;
      if (result.reason === 'CANCELLED') return decline();
      settled = true;
      actions.replaceChildren();
      if (result.ok) {
        actions.append(el('p', 'Intent signed. Save the original before returning.'), downloadButton(result.receipt));
      } else actions.append(el('p', refusal(result.reason), 'note'));
      actions.append(button('Done · Return to Desk', () => finish(result), 'secondary'));
    });
    actions.append(cancel, confirm);
    box.append(el('div', 'CareAccess Directory', 'eyebrow'), el('h1', 'Review simulated visit'),
      summary(selection, DESK_ORIGIN), el('p', 'The signed receipt returns to Desk and its AI provider. Finish within about 3 minutes before the bridge times out.'), actions);
    if (signal?.aborted) return decline();
    signal?.addEventListener('abort', decline, { once: true });
    window.addEventListener('pagehide', decline, { once: true });
    cancel.focus();
  });
}
