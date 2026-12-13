import { byId, el, button, sources, fixedTasks, mountAssistant, offline } from './lib/web.js';
import { SYNTHETIC_CASES } from './lib/fixtures.js';
import { evaluate } from './lib/rules.js';
import { RULES_SHA256, VERIFIED_DATE, GLOBAL_DISCLAIMER } from './config.js';
import { snapshot } from './site-actions.js';

function thresholds(values) {
  const list = el('dl');
  for (const [name, value] of Object.entries(values)) {
    const data = el('dd');
    if (typeof value === 'object' && value !== null) data.append(thresholds(value));
    else data.textContent = String(value);
    list.append(el('dt', name.replaceAll('_', ' ')), data);
  }
  return list;
}

const provenance = el('details');
provenance.append(el('summary', 'Verified ' + VERIFIED_DATE + ' · SHA-256 snapshot and scope'),
  el('code', RULES_SHA256), el('p', GLOBAL_DISCLAIMER));
byId('snapshot').append(provenance);

for (const [id, { profile, asOf }] of Object.entries(SYNTHETIC_CASES)) {
  const result = evaluate('pace', profile, snapshot, asOf);
  const pending = profile.nursing_home_level_of_care === 'unknown';
  const card = button('', () => {
    for (const other of byId('cases').children) other.setAttribute('aria-pressed', String(other === card));
    const note = pending ? 'Confirm the pending care certification to match PACE 55.'
      : profile.age === 54 ? 'Change only age from 54 to 55 to pass this screen.'
      : 'One year above the first case. With certification pending, this case needs manual review.';
    byId('comparison').textContent = result.reasonCodes.join(' · ') + ' — ' + note;
  });
  card.append(el('strong', id.replace('_', ' ')), el('small', 'Age ' + profile.age + ' · NFLOC ' + (pending ? 'pending' : 'confirmed')),
    el('span', result.verdict, 'badge ' + result.verdict));
  byId('cases').append(card);
}
byId('cases').firstElementChild.click();

for (const [i, program] of snapshot.programs.entries()) {
  const card = el('article');
  const heading = el('div');
  heading.append(el('div', '0' + (i + 1) + ' / 05', 'eyebrow'), el('h3', program.short_name),
    el('p', program.effective_period), sources(program));
  const rules = el('div');
  const table = el('details');
  table.append(el('summary', 'View all thresholds'), thresholds(program.thresholds));
  const docs = el('details');
  const list = el('ul');
  for (const item of program.required_documents) list.append(el('li', item));
  docs.append(el('summary', 'Documents to prepare'), list);
  rules.append(el('strong', program.official_name), el('p', program.official_disclaimer), table, docs);
  card.append(heading, rules);
  byId('cards').append(card);
}
const tasks = [
  ...snapshot.programs.map(p => ['Rules · ' + p.short_name, 'RULES ' + p.id]),
  ...Object.keys(SYNTHETIC_CASES).map(id => ['Case · ' + id, 'CASE ' + id]),
];
import('./runtime/index.js').then(({ boot }) => mountAssistant(boot, import.meta.url,
  engine => fixedTasks(engine, tasks))).catch(offline);
