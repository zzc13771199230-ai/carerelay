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
  ['inputs', 'monthly_countable_income_usd', 'Countable monthly income ($)', 'money'],
  ['inputs', 'countable_assets_usd', 'Countable assets ($)', 'money'],
  ['inputs', 'adl_limitations', 'Daily tasks needing help (ADLs)', 'integer'],
  ['inputs', 'has_unpaid_caregiver', 'Unpaid caregiver', 'flag'],
  ['inputs', 'has_dementia', 'Dementia', 'flag'],
  ['inputs', 'receives_snap_or_ssi_code_a_or_ta', 'SNAP / SSI Code A / TA', 'flag'],
  ['inputs', 'in_pace_service_area', 'PACE service area', 'flag'],
  ['inputs', 'nursing_home_level_of_care', 'Nursing home level of care certified', 'flag'],
  ['extra', 'expected_cbltss_days', 'Expected days of community care', 'integer'],
  ['extra', 'safe_in_community_with_pace', 'Safe at home with PACE', 'flag'],
  ['extra', 'caregiver_age', 'Caregiver age', 'integer'],
  ['extra', 'care_recipient_age', 'Care recipient age', 'integer'],
  ['extra', 'eligible_relative_caregiver', 'Relative caring for a minor (non-parent) or an adult with a disability aged 18–59', 'flag'],
  ['extra', 'requires_substantial_supervision', 'Substantial supervision needed', 'flag'],
  ['extra', 'gross_monthly_household_income_usd', 'HEAP household income before tax ($/month)', 'money'],
  ['extra', 'applicant_type', 'VA applicant', 'applicant'],
  ['extra', 'is_surviving_spouse', 'Qualifying surviving spouse', 'flag'],
  ['extra', 'wartime_service_verified', 'Wartime service verified', 'flag'],
  ['extra', 'discharge_other_than_dishonorable', 'Discharge other than dishonorable', 'flag'],
  ['extra', 'permanent_disability', 'Permanent disability', 'flag'],
  ['extra', 'meets_aa_clinical_criteria', 'VA clinical criteria met', 'flag'],
  ['extra', 'va_category', 'VA pension category', 'category'],
  ['extra', 'gross_annual_income_usd', 'VA income before tax ($/year)', 'money'],
  ['extra', 'annual_unreimbursed_care_expenses_usd', 'Annual unreimbursed expenses ($)', 'money'],
];
const labels = new Map(fields.map(([, field, name]) => [field, name]));

const verdictLabel = { ELIGIBLE: 'Eligible', BORDERLINE: 'Needs review', INELIGIBLE: 'Not a match' };
const displayValue = value => ({ true: 'Yes', false: 'No', unknown: 'Unknown' }[value] ?? value);

// Keep the rule engine's full explanation (including any calculations) in the disclosure.
function plainSummary(screen) {
  const codes = screen.reasonCodes;
  if (codes.includes('RATE_EXPIRED')) return 'VA rates expired on 2026-11-30. Ask VA for the latest rates.';
  if (codes.includes('VA_SCREEN_PASSED')) return 'Your answers passed the VA checks for the date you chose.';
  if (codes.includes('NET_WORTH_OVER_LIMIT') || codes.includes('MAPR_NOT_BELOW_LIMIT'))
    return 'Your income or net worth did not meet the VA limits for this date.';
  if (codes.includes('INCOME_PASS')) return 'You passed these Medicaid checks, but a waiver place is separate.';
  if (codes.includes('EXCESS_INCOME')) return 'Your assets passed, but ask about a spend-down or pooled trust for extra income.';
  if (codes.includes('ASSETS_OVER_LIMIT')) return 'Your countable assets are above the limit for this household size.';
  if (screen.program === 'medicaid_hcbs_ny' && codes.some(code => /^(CATEGORY|CARE_NEED|ASSETS_OVER_LIMIT)/.test(code)))
    return 'Check age or disability, assets and care needs with Medicaid.';
  if (codes.includes('TIER_I') || codes.includes('TIER_II')) return 'You passed the HEAP income check only.';
  if (codes.includes('VERIFY_PAY_PERIOD')) return 'Your income is within $100 above the limit, so check your pay dates.';
  if (codes.includes('FUNCTIONAL_ASSESSMENT_REQUIRED'))
    return 'You passed the general support check, but respite care needs a separate review.';
  if (codes.includes('RESPITE_SCREEN_PASSED'))
    return 'You passed the support and respite checks, but local funds and spaces vary.';
  if (codes.some(code => /^(CAREGIVER_AGE|RECIPIENT_TRACK)/.test(code)))
    return 'Check who gives and receives care, regardless of income.';
  return screen.summary;
}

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
      const overview = el('div');
      const actions = el('div');
      const header = el('div', undefined, 'row');
      header.append(el('h3', screen.shortName), el('span', verdictLabel[screen.verdict], 'badge ' + screen.verdict));
      const details = el('details', undefined, 'rule-details');
      details.append(el('summary', 'Official .gov links & rule details'), sources(program));
      const summary = plainSummary(screen);
      if (summary !== screen.summary) details.append(el('p', screen.summary));
      details.append(el('code', [screen.verdict, ...screen.reasonCodes].join(' · ')));
      overview.append(header, el('p', summary), details);
      actions.append(checklist(program, screen));
      if (changed) {
        const transition = verdictLabel[previous.verdict] + ' → ' + verdictLabel[screen.verdict];
        actions.append(el('p', transition, 'note'));
        outcome.textContent = screen.shortName + ' · ' + transition;
      }
      const canUndo = undo?.program === screen.program;
      if (canUndo || screen.flip) {
        const flip = el('div', undefined, 'flip');
        if (canUndo) {
          flip.append(el('p', labels.get(undo.field) + ' changed to ' + displayValue(profile[undo.field])),
            button('Undo Flip', () => change(screen, true), 'secondary'));
        } else {
          const { field, from, to, verdict } = screen.flip;
          flip.append(el('p', labels.get(field) + ' · ' + displayValue(from) + ' → ' + displayValue(to) + ' · ' + verdictLabel[verdict]),
            button('Apply 1-Input Flip', () => change(screen, false)));
        }
        actions.append(flip);
      }
      card.append(overview, actions);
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
