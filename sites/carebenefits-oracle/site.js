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
provenance.append(el('summary', 'Verified ' + VERIFIED_DATE + ' · About these rules and the data file'),
  el('code', RULES_SHA256), el('p', GLOBAL_DISCLAIMER));
byId('snapshot').append(provenance);

for (const [id, { profile, asOf }] of Object.entries(SYNTHETIC_CASES)) {
  const result = evaluate('pace', profile, snapshot, asOf);
  const pending = profile.nursing_home_level_of_care === 'unknown';
  const card = button('', () => {
    for (const other of byId('cases').children) other.setAttribute('aria-pressed', String(other === card));
    const note = pending ? 'At 55, this person still needs approval for nursing home level care.'
      : profile.age === 54 ? 'At 54, this person is one year below the minimum age of 55.'
      : 'At 55, this person meets the age requirement and passes all five checks.';
    const details = el('details');
    details.append(el('summary', 'Example details and rule codes'),
      el('p', 'All three people live in the service area, can stay safely at home with support and expect 121 days of care.'),
      el('code', [id, result.verdict, ...result.reasonCodes].join(' · ')));
    byId('comparison').replaceChildren(el('p', note), details);
  });
  card.append(el('strong', id.replace('_', ' ')), el('small', 'Age ' + profile.age + ' · Care approval ' + (pending ? 'pending' : 'confirmed')),
    el('span', { ELIGIBLE: 'Eligible', BORDERLINE: 'Needs review', INELIGIBLE: 'Not a match' }[result.verdict], 'badge ' + result.verdict));
  byId('cases').append(card);
}
byId('cases').firstElementChild.click();

for (const program of snapshot.programs) {
  const card = el('article');
  const heading = el('div');
  heading.append(el('h3', program.short_name), sources(program));
  const rules = el('div');
  const table = el('details');
  table.append(el('summary', 'View all thresholds'), thresholds(program.thresholds));
  const docs = el('details');
  const list = el('ul');
  for (const item of program.required_documents) list.append(el('li', item));
  docs.append(el('summary', 'Documents to prepare'), list);
  const scope = el('details');
  scope.append(el('summary', 'Dates and limits'), el('p', program.effective_period), el('p', program.official_disclaimer));
  rules.append(el('p', program.official_name), scope, table, docs);
  card.append(heading, rules);
  byId('cards').append(card);
}
const tasks = [
  ...snapshot.programs.map(p => ['Rules · ' + p.short_name, 'RULES ' + p.id]),
  ...Object.keys(SYNTHETIC_CASES).map(id => ['Case · ' + id, 'CASE ' + id]),
];
import('./runtime/index.js').then(({ boot }) => mountAssistant(boot, import.meta.url,
  engine => fixedTasks(engine, tasks))).catch(offline);
