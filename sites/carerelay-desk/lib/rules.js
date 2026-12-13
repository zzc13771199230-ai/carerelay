export const PROGRAM_IDS = Object.freeze([
  'pace', 'medicaid_hcbs_ny', 'liheap_ny_heap', 'va_aid_attendance', 'oaa_title_iiie_nfcsp',
]);

function checkSource(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.gov') || url.username || url.password) {
    throw new TypeError('Expected an official HTTPS .gov source');
  }
}

export function validateRulesSnapshot(snapshot) {
  if (snapshot?.schema_version !== '1.0.0' || snapshot.state_reference_baseline?.state_code !== 'NY' ||
      !Array.isArray(snapshot.programs) || snapshot.programs.length !== PROGRAM_IDS.length ||
      !PROGRAM_IDS.every((id, i) => snapshot.programs[i]?.id === id)) {
    throw new TypeError('Expected the ordered NY v1.0.0 rules snapshot');
  }
  const federal = snapshot.federal_poverty_guidelines_2026;
  checkSource(federal.source_url);
  checkSource(federal.source_pdf_url);
  for (const program of snapshot.programs) {
    if (!Array.isArray(program.official_sources) || !program.official_sources.length) {
      throw new TypeError('Missing official sources for ' + program.id);
    }
    for (const source of program.official_sources) checkSource(source.url);
  }
  return new Map(snapshot.programs.map(program => [program.id, program]));
}

// Parse decimal dollars exactly. Missing, negative and sub-cent amounts require review.
function cents(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) return null;
  const result = Number(match[1] + (match[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(result) ? result : null;
}

const dollars = amount => '$' + Math.floor(amount / 100) + '.' + String(amount % 100).padStart(2, '0');
const flag = value => typeof value === 'boolean' ? value : null;
const atLeast = (value, min) => Number.isSafeInteger(value) && value >= 0 ? value >= min : null;
const either = (a, b) => a === true || b === true ? true : a === false && b === false ? false : null;

function result(verdict, codes, summary, changes = []) {
  const reasonCodes = verdict === 'BORDERLINE' ? [...codes, 'MANUAL_REVIEW'] : codes;
  return { verdict, reasonCodes, summary, changes };
}

function review(code, summary, changes) {
  return result('BORDERLINE', [code], summary, changes);
}

function gates(checks, summary, changes) {
  const failed = checks.filter(([, pass]) => pass === false).map(([code]) => code);
  const unknown = checks.filter(([, pass]) => pass == null).map(([code]) => code + '_UNKNOWN');
  if (failed.length) return result('INELIGIBLE', failed, summary, changes);
  if (unknown.length) return result('BORDERLINE', unknown, summary, changes);
  return null;
}

function pace(p, t) {
  const days = t.ny_min_cbltss_days + 1;
  const checks = [
    ['AGE', atLeast(p.age, t.min_age)],
    ['SERVICE_AREA', flag(p.in_pace_service_area)],
    ['NFLOC', flag(p.nursing_home_level_of_care)],
    ['COMMUNITY_SAFETY', flag(p.safe_in_community_with_pace)],
    ['CBLTSS_DAYS', atLeast(p.expected_cbltss_days, days)],
  ];
  const changes = [
    ['age', t.min_age], ['in_pace_service_area', true], ['nursing_home_level_of_care', true],
    ['safe_in_community_with_pace', true], ['expected_cbltss_days', days],
  ];
  return gates(checks, 'NY PACE requires all five checks, including more than ' +
    t.ny_min_cbltss_days + ' days of expected care.', changes)
    ?? result('ELIGIBLE', ['PACE_SCREEN_PASSED'], 'All five NY PACE screening checks passed.');
}

function medicaid(p, t) {
  const size = p.household_size;
  if (![1, 2].includes(size)) return review('HOUSEHOLD_SIZE', 'NY limits cover one or two people.');
  const income = cents(p.monthly_countable_income_usd);
  const assets = cents(p.countable_assets_usd);
  const incomeLimit = cents(t.monthly_countable_income_limit_usd[size]);
  const assetLimit = cents(t.countable_resource_limit_usd[size]);
  const days = atLeast(p.expected_cbltss_days, 121);
  const over120 = flag(p.cbltss_need_over_120_days);
  if (days !== null && over120 !== null && days !== over120) {
    return review('CONFLICT', 'Confirm the expected duration of community care.');
  }
  const needsCare = either(flag(p.nursing_home_level_of_care), over120 ?? days);
  const checks = [
    ['CATEGORY', either(atLeast(p.age, t.category_gate.min_age_aged_category), flag(p.certified_disabled))],
    ['ASSETS_OVER_LIMIT', assets === null ? null : assets <= assetLimit],
    ['CARE_NEED', needsCare],
  ];
  const changes = [['countable_assets_usd', assetLimit / 100], ['monthly_countable_income_usd', incomeLimit / 100]];
  const blocked = gates(checks, 'Check the NY Non-MAGI category, countable assets and care assessment.', changes);
  if (blocked) return blocked;
  if (income === null) return review('INCOME_UNKNOWN', 'Confirm countable monthly income.');
  if (income > incomeLimit) {
    return review('EXCESS_INCOME', 'Assets pass. Ask about NY Spend-Down or a Pooled Trust for excess income.', changes);
  }
  return result('ELIGIBLE', ['INCOME_PASS', 'ASSETS_PASS'], 'NY Non-MAGI screening passed. Waiver availability is separate.');
}

function heap(p, t) {
  const size = p.household_size;
  const table = t.ny_2026_2027_gross_monthly_income_limits_usd;
  if (!Number.isSafeInteger(size) || !Object.hasOwn(table.tier_1_max, size) || !Object.hasOwn(table.tier_2_max, size))
    return review('HOUSEHOLD_SIZE', 'Check the NY table for this household size.');
  const tier1 = cents(table.tier_1_max[size]);
  const tier2 = cents(table.tier_2_max[size]);
  const income = cents(p.gross_monthly_household_income_usd);
  const categorical = flag(p.receives_snap_or_ssi_code_a_or_ta ?? p.receives_snap_or_ssi);
  if (categorical === true) {
    return result('ELIGIBLE', ['CATEGORICAL_INCOME'], 'SNAP, Code A SSI or qualifying TA passes the income test only.');
  }
  if (income === null) return review('INCOME_UNKNOWN', 'Confirm gross household income or categorical status.');
  if (income <= tier2) {
    const tier = income <= tier1 ? 'TIER_I' : 'TIER_II';
    return result('ELIGIBLE', [tier], 'NY Regular HEAP ' + tier.replace('_', ' ') + ' income test only.');
  }
  const changes = [['gross_monthly_household_income_usd', tier2 / 100]];
  if (categorical === null) return review('CATEGORY_UNKNOWN', 'Confirm SNAP, Code A SSI or TA status.', changes);
  if (income - tier2 <= 10000) return review('VERIFY_PAY_PERIOD', 'Within $100 above Tier II. Verify pay periods.', changes);
  return result('INELIGIBLE', ['ABOVE_TIER_II'], 'Above the NY Tier II income limit.', changes);
}

function va(p, t) {
  const category = p.va_category;
  const basic = t.mapr_annual_usd_basic_pension_for_5pct_ume_floor;
  const aa = t.mapr_annual_usd_aid_and_attendance;
  const applicant = p.applicant_type ?? 'veteran';
  const checks = [['AA_CLINICAL', flag(p.meets_aa_clinical_criteria)]];
  if (applicant === 'surviving_spouse') {
    checks.push(['SURVIVING_SPOUSE', flag(p.is_surviving_spouse)]);
  } else if (applicant === 'veteran') {
    if (p.wartime_service_verified !== true || p.discharge_other_than_dishonorable !== true)
      return review('SERVICE_VERIFICATION_REQUIRED', 'Verify wartime service and discharge conditions.');
    checks.push(['AGE_OR_DISABILITY', either(atLeast(p.age, t.age_or_disability_gate.min_age), flag(p.permanent_disability))]);
  } else return review('APPLICANT_TYPE', 'Confirm the VA applicant type.');
  const blocked = gates(checks, applicant === 'veteran'
    ? 'Confirm age or disability and the clinical need for assistance.'
    : 'Confirm surviving spouse status and the clinical need for assistance.');
  if (blocked) return blocked;
  if (typeof category !== 'string' || !category.startsWith(applicant + '_') ||
      !Object.hasOwn(basic, category) || !Object.hasOwn(aa, category)) {
    return review('MAPR_CATEGORY', 'Confirm the applicable basic and Aid and Attendance rates.');
  }
  const assets = cents(p.countable_assets_usd);
  const gross = cents(p.gross_annual_income_usd);
  const ume = cents(p.annual_unreimbursed_care_expenses_usd);
  if (assets === null || gross === null) return review('FINANCES_UNKNOWN', 'Confirm countable assets and annual income.');
  const limit = cents(t.net_worth_limit_usd);
  const mapr = cents(aa[category]);
  const floor = Math.floor(cents(basic[category]) * 0.05 / 100) * 100;
  const maxIvap = Math.min(mapr - 1, limit - assets);
  // MAPR is exclusive. Net worth is inclusive. Meet both with one hypothetical change.
  const changes = maxIvap >= 0 && gross > maxIvap
    ? [['annual_unreimbursed_care_expenses_usd', (floor + gross - maxIvap) / 100]] : [];
  if (ume === null) return review('UME_UNKNOWN', 'Verify annual unreimbursed care expenses.', changes);
  const deduction = Math.max(0, ume - floor);
  const ivap = Math.max(0, gross - deduction);
  const summary = 'UME floor ' + dollars(floor) + ', deductible ' + dollars(deduction) +
    ', IVAP ' + dollars(ivap) + ', MAPR ' + dollars(mapr) + '.';
  const failed = [];
  if (assets + ivap > limit) failed.push('NET_WORTH_OVER_LIMIT');
  if (ivap >= mapr) failed.push('MAPR_NOT_BELOW_LIMIT');
  if (failed.length) return result('INELIGIBLE', failed, summary, changes);
  return result('ELIGIBLE', ['VA_SCREEN_PASSED'], summary + ' Estimated annual pension ' + dollars(mapr - ivap) + '.');
}

function nfcsp(p, t) {
  if (p.has_unpaid_caregiver === false)
    return result('INELIGIBLE', ['NO_UNPAID_CAREGIVER'], 'This program supports unpaid caregivers.');
  if (p.has_unpaid_caregiver !== true)
    return review('CAREGIVER_STATUS_REQUIRED', 'Confirm whether an unpaid caregiver provides care.');
  const dementia = flag(p.has_dementia ?? p.has_dementia_or_cognitive_impairment);
  const tracks = t.eligible_care_tracks;
  const relative = p.eligible_relative_caregiver === true &&
    atLeast(p.caregiver_age, tracks.track_c_older_relative_caregiver_min_age);
  const minAdl = t.respite_and_supplemental_functional_gate.min_adl_limitations_for_60_plus_respite;
  const general = gates([
    ['CAREGIVER_AGE', atLeast(p.caregiver_age, t.min_caregiver_age_adult_family)],
    ['RECIPIENT_TRACK', either(either(atLeast(p.care_recipient_age, tracks.track_a_older_adult_min_age), dementia), relative)],
  ], 'Check adult caregiver and care recipient criteria. No financial test applies.');
  if (general) return general;
  if (!atLeast(p.adl_limitations, minAdl) && p.requires_substantial_supervision !== true) {
    return result('BORDERLINE', ['GENERAL_SUPPORT', 'FUNCTIONAL_ASSESSMENT_REQUIRED'],
      'General support and counseling pass. Funded respite needs a separate functional assessment.',
      [['adl_limitations', minAdl]]);
  }
  return result('ELIGIBLE', ['GENERAL_SUPPORT', 'RESPITE_SCREEN_PASSED'],
    'General support and respite screening passed. Local funding and spaces vary.');
}

const screens = {
  pace, medicaid_hcbs_ny: medicaid, liheap_ny_heap: heap, va_aid_attendance: va, oaa_title_iiie_nfcsp: nfcsp,
};

function assess(program, profile, asOf) {
  const { id, thresholds } = program;
  if (id === 'va_aid_attendance') {
    if (asOf > '2026-11-30') return review('RATE_EXPIRED', 'VA rates expired on 2026-11-30. Verify updated rates.');
    if (asOf < '2025-12-01') return review('OUTSIDE_PERIOD', 'VA rates do not cover this date.');
  } else if (id === 'liheap_ny_heap' ? asOf < '2026-11-02' || asOf > '2027-04-16' : !asOf.startsWith('2026-')) {
    return review('OUTSIDE_PERIOD', 'Verify the program rules for this date.');
  }
  if (id === 'pace' || program.state_code === 'NY') {
    const state = profile.state_code ?? profile.state;
    if (state !== 'NY' && (state !== undefined || id !== 'pace')) {
      return review('NY_BASELINE_ONLY', 'Confirm NY residence or check local rules.');
    }
  }
  return screens[id](profile, thresholds);
}

function screen(program, profile, snapshot, asOf) {
  if (!program) throw new RangeError('Unknown program');
  if (typeof asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) ||
      new Date(asOf).toISOString().slice(0, 10) !== asOf) throw new RangeError('Invalid screening date');
  const { changes, ...outcome } = assess(program, profile, asOf);
  let flip = null;
  for (const [field, to] of changes) {
    const from = profile[field] ?? 'unknown';
    if (from === to) continue;
    const { verdict } = assess(program, { ...profile, [field]: to }, asOf);
    if (verdict !== outcome.verdict) {
      flip = { field, from, to, verdict };
      break;
    }
  }
  const checked = new Set(profile.documents ?? []);
  return {
    program: program.id, shortName: program.short_name, asOf, scope: program.jurisdiction,
    ...outcome, missingDocuments: program.required_documents.filter(doc => !checked.has(doc)),
    sourceUrls: program.official_sources.map(source => source.url), flip,
    disclaimer: snapshot.global_disclaimer + ' ' + program.official_disclaimer,
  };
}

export function evaluate(programId, profile, snapshot, asOf = '2026-12-13') {
  return screen(validateRulesSnapshot(snapshot).get(programId), profile, snapshot, asOf);
}

export function evaluateAll(profile, snapshot, asOf = '2026-12-13') {
  const programs = validateRulesSnapshot(snapshot);
  return PROGRAM_IDS.map(id => screen(programs.get(id), profile, snapshot, asOf));
}
