import { byId, el, button, sources } from './lib/web.js';
import { DEMO_PRESETS } from './lib/fixtures.js';
import { evaluateAll } from './lib/rules.js';
import { VERIFIED_DATE, GLOBAL_DISCLAIMER, RULES_SHA256 } from './config.js';

const fields = [
  ['contacts', 'name', 'Fictional name', 'text'],
  ['contacts', 'phone', 'Phone', 'tel'],
  ['contacts', 'address', 'Street address', 'text'],
  ['inputs', 'age', 'Age', 'integer'],
  ['inputs', 'household_size', 'Household size', 'integer'],
  ['inputs', 'monthly_countable_income_usd', 'Monthly income · countable ($)', 'money'],
  ['inputs', 'countable_assets_usd', 'Countable assets ($)', 'money'],
  ['inputs', 'adl_limitations', 'ADL limitations', 'integer'],
  ['inputs', 'has_unpaid_caregiver', 'Unpaid caregiver', 'flag'],
  ['inputs', 'has_dementia', 'Dementia', 'flag'],
  ['inputs', 'receives_snap_or_ssi_code_a_or_ta', 'SNAP / SSI Code A / TA', 'flag'],
  ['inputs', 'in_pace_service_area', 'PACE service area', 'flag'],
  ['inputs', 'nursing_home_level_of_care', 'NFLOC certified', 'flag'],
  ['extra', 'expected_cbltss_days', 'Expected CBLTSS days', 'integer'],
  ['extra', 'safe_in_community_with_pace', 'Safe at home with PACE', 'flag'],
  ['extra', 'caregiver_age', 'Caregiver age', 'integer'],
  ['extra', 'care_recipient_age', 'Care recipient age', 'integer'],
  ['extra', 'eligible_relative_caregiver', 'Relative caring for a minor (non-parent) or an adult with a disability aged 18–59', 'flag'],
  ['extra', 'requires_substantial_supervision', 'Substantial supervision needed', 'flag'],
  ['extra', 'gross_monthly_household_income_usd', 'HEAP monthly gross ($)', 'money'],
  ['extra', 'applicant_type', 'VA applicant', 'applicant'],
  ['extra', 'is_surviving_spouse', 'Qualifying surviving spouse', 'flag'],
  ['extra', 'wartime_service_verified', 'Wartime service verified', 'flag'],
  ['extra', 'discharge_other_than_dishonorable', 'Discharge other than dishonorable', 'flag'],
  ['extra', 'permanent_disability', 'Permanent disability', 'flag'],
  ['extra', 'meets_aa_clinical_criteria', 'VA clinical criteria met', 'flag'],
  ['extra', 'va_category', 'VA pension category', 'category'],
  ['extra', 'gross_annual_income_usd', 'VA annual gross ($)', 'money'],
  ['extra', 'annual_unreimbursed_care_expenses_usd', 'Annual unreimbursed expenses ($)', 'money'],
];
const labels = new Map(fields.map(([, field, name]) => [field, name]));

export function setupVault(snapshot) {
  let profile;
  let undo;
  const date = byId('asOf');
  const rates = snapshot.programs.find(p => p.id === 'va_aid_attendance').thresholds;
  const categories = Object.keys(rates.mapr_annual_usd_basic_pension_for_5pct_ume_floor);
  byId('provenance').append(el('p', GLOBAL_DISCLAIMER), el('p', 'Verified ' + VERIFIED_DATE + ' · SHA-256'), el('code', RULES_SHA256));

  for (const [section, field, title, kind] of fields) {
    const label = el('label', title);
    const select = ['flag', 'category', 'applicant'].includes(kind);
    const input = el(select ? 'select' : 'input');
    input.id = field;
    input.autocomplete = 'off';
    input.spellcheck = false;
    if (select) {
      if (kind === 'applicant') input.append(new Option('Veteran', 'veteran'), new Option('Surviving spouse', 'surviving_spouse'));
      else input.add(new Option('Unknown', 'unknown'));
      if (kind === 'flag') input.append(new Option('Yes', 'true'), new Option('No', 'false'));
      if (kind === 'category') for (const value of categories) input.add(new Option(value.replaceAll('_', ' '), value));
    } else if (section === 'contacts') {
      input.type = kind;
      input.maxLength = 100;
    } else {
      input.type = 'number';
      input.min = field === 'household_size' ? '1' : '0';
      input.step = kind === 'money' ? '0.01' : '1';
    }
    input.oninput = () => {
      profile ??= { state_code: 'NY', documents: [] };
      const raw = input.value;
      if (!raw || !input.validity.valid) delete profile[field];
      else if (kind === 'flag' && raw !== 'unknown') profile[field] = raw === 'true';
      else profile[field] = kind === 'integer' ? Number(raw) : raw;
      if (undo?.field === field) undo = null;
      if (section !== 'contacts') draw();
    };
    label.append(input);
    byId(section).append(label);
  }

  function load(preset) {
    profile = preset ? structuredClone(preset) : null;
    undo = null;
    date.value = '2026-12-13';
    for (const [, field, , kind] of fields)
      byId(field).value = profile?.[field] ?? (kind === 'applicant' ? 'veteran' : ['flag', 'category'].includes(kind) ? 'unknown' : '');
    draw();
  }

  function change(screen, restore) {
    const { field, to } = restore ? undo : screen.flip;
    if (restore) {
      if (undo.before === undefined) delete profile[field];
      else profile[field] = undo.before;
      undo = null;
    } else {
      undo = { field, before: profile[field], program: screen.program };
      profile[field] = to;
    }
    const input = byId(field);
    input.value = profile[field] ?? (input.tagName === 'SELECT' ? 'unknown' : '');
    draw(screen);
  }

  function checklist(program, screen) {
    const details = el('details');
    const heading = el('summary');
    const update = () => {
      const missing = program.required_documents.filter(doc => !profile.documents.includes(doc));
      heading.textContent = 'Documents · ' + missing.length + ' missing';
    };
    details.append(heading);
    for (const doc of program.required_documents) {
      const check = el('input');
      check.type = 'checkbox';
      check.checked = !screen.missingDocuments.includes(doc);
      check.onchange = () => {
        const saved = new Set(profile.documents);
        if (check.checked) saved.add(doc);
        else saved.delete(doc);
        profile.documents = [...saved];
        update();
      };
      const label = el('label');
      label.append(check, doc);
      details.append(label);
    }
    update();
    return details;
  }

  function draw(previous) {
    const cards = byId('cards');
    cards.replaceChildren();
    const outcome = byId('outcome');
    if (!profile) {
      outcome.textContent = 'Profile cleared. Choose a preset or enter screening details.';
      return;
    }
    const screens = evaluateAll(profile, snapshot, date.value);
    outcome.textContent = date.value + ' · ' + screens.filter(s => s.verdict === 'ELIGIBLE').length + ' of 5 checks passed';
    for (const [index, screen] of screens.entries()) {
      const program = snapshot.programs[index];
      const changed = previous?.program === screen.program;
      const card = el('article', undefined, changed ? 'changed' : '');
      const header = el('div', undefined, 'row spread');
      header.append(el('h3', screen.shortName), el('span', screen.verdict, 'badge ' + screen.verdict));
      card.append(header, el('p', screen.summary), el('code', screen.reasonCodes.join(' · ')));
      if (changed) {
        const transition = previous.verdict + ' → ' + screen.verdict;
        card.append(el('p', transition, 'note'));
        outcome.textContent = screen.shortName + ' · ' + transition;
      }
      if (undo?.program === screen.program) {
        card.append(el('p', labels.get(undo.field) + ' changed to ' + profile[undo.field]),
          button('Undo Flip', () => change(screen, true), 'secondary'));
      } else if (screen.flip) {
        const { field, from, to, verdict } = screen.flip;
        const flip = el('div', undefined, 'flip');
        flip.append(el('p', labels.get(field) + ' · ' + from + ' → ' + to + ' · ' + verdict),
          button('Apply 1-Input Flip', () => change(screen, false)));
        card.append(flip);
      }
      card.append(checklist(program, screen), sources(program));
      cards.append(card);
      if (changed) {
        card.tabIndex = -1;
        card.focus({ preventScroll: true });
        card.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  const reset = byId('reset');
  DEMO_PRESETS.forEach((preset, i) => {
    const pick = button('Demo Preset ' + (i + 1) + ' · ' + preset.name, () =>
      load({ ...preset, phone: '212-555-010' + (i + 1) }));
    reset.before(pick);
  });
  date.onchange = () => { undo = null; draw(); };
  reset.onclick = () => load(null);
  window.addEventListener('pagehide', () => load(null));
  byId('presets').firstElementChild.click();
  return () => profile;
}
