export const byId = id => document.getElementById(id);

export function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function button(label, onClick, style = '') {
  const node = el('button', label, style);
  node.type = 'button';
  node.onclick = onClick;
  return node;
}

export function link(label, href) {
  const node = el('a', label);
  node.href = href;
  node.target = '_blank';
  node.rel = 'noopener noreferrer';
  return node;
}

export function sources(program) {
  const list = el('ul', undefined, 'sources');
  for (const { label, url } of program.official_sources) {
    const item = el('li');
    item.append(link(label + ' ↗', url));
    list.append(item);
  }
  return list;
}

export async function readData(url) {
  if (url.protocol === 'file:') {
    const { readFile } = await import('node:fs/promises');
    return JSON.parse(await readFile(url, 'utf8'));
  }
  const response = await fetch(url, { mode: 'same-origin', redirect: 'error' });
  if (!response.ok) throw new Error('Snapshot unavailable');
  return response.json();
}

export const schema = properties => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
export const choice = values => ({ type: 'string', enum: values });
export const exact = (args, keys) => args !== null && typeof args === 'object' && !Array.isArray(args)
  && Object.keys(args).length === keys.length && keys.every(key => Object.hasOwn(args, key));
export const publicRead = { availability: 'bridge', callerOrigins: ['*'] };

export function fixedTasks(engine, shortcuts, runTurn = command => engine.runTurn(command, {})) {
  const bar = document.querySelector('#agent-app .ns-inputbar');
  bar.inert = bar.hidden = true;
  byId('ns-input').disabled = byId('ns-send').disabled = true;
  const messages = byId('ns-msgs');
  const tasks = byId('tasks');
  const keyed = engine.byokKey && engine.byokKey !== 'demo';
  async function run(command) {
    if (!keyed || tasks.inert) return;
    tasks.inert = true;
    const reply = el('div', 'Working…', 'ns-msg bot');
    messages.append(el('div', command, 'ns-msg user'), reply);
    messages.scrollTop = messages.scrollHeight;
    try {
      const result = await runTurn(command);
      reply.textContent = result.text || 'No text returned. Check the local panel.';
    } catch {
      reply.textContent = 'Task did not finish. Check provider settings and any Directory receipt before retrying.';
    } finally {
      tasks.inert = false;
      messages.scrollTop = messages.scrollHeight;
    }
  }
  for (const [label, command] of shortcuts) {
    const task = button(label, () => run(command));
    task.disabled = !keyed;
    tasks.append(task);
  }
  return run;
}

export async function mountAssistant(boot, base, setup) {
  const root = byId('agent-app');
  const { engine } = await boot('#agent-app', {
    originUrl: new URL('./', base).href,
    sandboxWorkerUrl: new URL('./runtime/sandbox-worker.js', base).href,
  });
  setup?.(engine);
  root.inert = false;
  byId('assistant-status').textContent = !engine.byokKey || engine.byokKey === 'demo'
    ? 'Add your key in AI model settings to use the assistant.' : 'Assistant ready with your provider.';
}

export function offline() {
  byId('agent-app').hidden = true;
  byId('assistant-status').textContent = 'Assistant unavailable. Local tools still work.';
}
