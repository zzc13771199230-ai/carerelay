import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PROGRAM_IDS, evaluate, evaluateAll, validateRulesSnapshot } from '../rules.js';
import { SYNTHETIC_CASES, DEMO_PRESETS } from '../fixtures.js';
import { PUBLIC_SERVICES, findServices, validateVisitSelection } from '../directory.js';
import {
  generateSigningKeyPair, exportSpkiBase64Url, computeKid, canonicalPayloadBytes, signVisitReceipt, verifyReceipt,
} from '../receipt.js';

const snapshot = JSON.parse(readFileSync(new URL('../../docs/verified_gov_rules.json', import.meta.url)));
const [pace, medicaid, heap, va, oaa] = PROGRAM_IDS;
const historical = '2026-11-15';

test('all three generated Vercel configs disable extension and trailing slash redirects', () => {
  for (const site of ['carerelay-desk', 'carebenefits-oracle', 'careaccess-directory']) {
    const config = JSON.parse(readFileSync(new URL('../../sites/' + site + '/vercel.json', import.meta.url)));
    assert.equal(config.cleanUrls, false, site);
    assert.equal(config.trailingSlash, false, site);
  }
});

function checkFlip(id, profile, verdict, field, to, date) {
  const screen = evaluate(id, profile, snapshot, date);
  assert.equal(screen.verdict, verdict);
  assert.deepEqual(screen.flip, { field, from: profile[field] ?? 'unknown', to, verdict: 'ELIGIBLE' });
  assert.equal(evaluate(id, { ...profile, [field]: to }, snapshot, date).verdict, 'ELIGIBLE');
}
function manual(screen, code) {
  assert.equal(screen.verdict, 'BORDERLINE');
  assert.ok(screen.reasonCodes.includes('MANUAL_REVIEW'));
  if (code) assert.ok(screen.reasonCodes.includes(code));
}

test('snapshot enforces version, NY, program order and all government sources', () => {
  assert.deepEqual([...validateRulesSnapshot(snapshot).keys()], PROGRAM_IDS);
  for (const change of [
    s => { s.schema_version = '2'; }, s => { s.state_reference_baseline.state_code = 'CA'; },
    s => s.programs.reverse(), s => s.programs.pop(),
    s => { s.programs[3].official_sources[1].url = 'https://va.gov.invalid'; },
    s => { s.programs[4].official_sources = []; },
    s => { s.federal_poverty_guidelines_2026.source_pdf_url = 'http://va.gov'; },
  ]) {
    const copy = structuredClone(snapshot);
    change(copy);
    assert.throws(() => validateRulesSnapshot(copy));
  }
});

test('three fixed PACE cases differ by one input, NFLOC unknown differs from false', () => {
  const { PACE_54, PACE_55, PACE_PENDING } = SYNTHETIC_CASES;
  for (const item of Object.values(SYNTHETIC_CASES)) {
    assert.equal(item.synthetic, true);
    assert.equal(item.asOf, '2026-12-13');
  }
  assert.deepEqual({ ...PACE_54.profile, age: 55 }, PACE_55.profile);
  checkFlip(pace, PACE_54.profile, 'INELIGIBLE', 'age', 55);
  const field = 'nursing_home_level_of_care';
  checkFlip(pace, PACE_PENDING.profile, 'BORDERLINE', field, true);
  for (const status of [false, 'unknown', undefined]) {
    const p = { ...PACE_55.profile, [field]: status };
    assert.equal(evaluate(pace, p, snapshot).verdict, status === false ? 'INELIGIBLE' : 'BORDERLINE');
  }
  checkFlip(pace, { ...PACE_55.profile, expected_cbltss_days: 120 }, 'INELIGIBLE', 'expected_cbltss_days', 121);
  manual(evaluate(pace, { ...PACE_55.profile, expected_cbltss_days: undefined }, snapshot));
  assert.equal(evaluate(pace, { ...PACE_54.profile, in_pace_service_area: false }, snapshot).flip, null);
});

test('five ordered screens subtract checked documents and omit local identity', () => {
  assert.equal(DEMO_PRESETS.length, 2);
  for (const preset of DEMO_PRESETS) {
    assert.ok(preset.demoPreset && preset.name && preset.address);
    const profile = { ...preset, documents: [snapshot.programs[0].required_documents[0]] };
    const results = evaluateAll(profile, snapshot);
    assert.deepEqual(results.map(item => item.program), PROGRAM_IDS);
    assert.deepEqual(results[0].missingDocuments, snapshot.programs[0].required_documents.slice(1));
    assert.ok(results.every(item => item.sourceUrls.length && item.disclaimer && item.scope && item.summary));
    assert.equal(JSON.stringify(results).includes(preset.name), false);
    assert.equal(JSON.stringify(results).includes(preset.address), false);
  }
});

test('NY Medicaid applies independent income, asset, category and clinical checks', () => {
  const field = 'monthly_countable_income_usd';
  const p = { state_code: 'NY', age: 65, household_size: 1, [field]: 1900, countable_assets_usd: 33038,
    nursing_home_level_of_care: true };
  checkFlip(medicaid, p, 'BORDERLINE', field, 1836);
  checkFlip(medicaid, { ...p, [field]: '1836.01' }, 'BORDERLINE', field, 1836);
  checkFlip(medicaid, { ...p, [field]: 1836, countable_assets_usd: 33038.01 }, 'INELIGIBLE', 'countable_assets_usd', 33038);
  const couple = { ...p, age: 64, certified_disabled: true, household_size: 2, [field]: 2489, countable_assets_usd: 44796 };
  assert.equal(evaluate(medicaid, couple, snapshot).verdict, 'ELIGIBLE');
  assert.equal(evaluate(medicaid, { ...couple, certified_disabled: false }, snapshot).verdict, 'INELIGIBLE');
  manual(evaluate(medicaid, { ...couple, nursing_home_level_of_care: undefined }, snapshot));
  manual(evaluate(medicaid, { ...couple, household_size: 3 }, snapshot));
  manual(evaluate(medicaid, { ...couple, [field]: 'unknown' }, snapshot));
  manual(evaluate(medicaid, { ...couple, expected_cbltss_days: 120, cbltss_need_over_120_days: true }, snapshot), 'CONFLICT');
});

test('NY HEAP covers both tiers and categorical eligibility for all eight household sizes', () => {
  const field = 'gross_monthly_household_income_usd';
  const p = { state_code: 'NY', household_size: 1, [field]: 3650, receives_snap_or_ssi_code_a_or_ta: false };
  checkFlip(heap, p, 'BORDERLINE', field, 3563);
  checkFlip(heap, { ...p, [field]: 3663.01 }, 'INELIGIBLE', field, 3563);
  for (const [size, lower, upper] of [[1, 1729, 3563], [2, 2344, 4659], [3, 2959, 5756], [4, 3575, 6852],
    [5, 4190, 7948], [6, 4805, 9045], [7, 5421, 9250], [8, 6036, 9456]]) {
    for (const [value, tier] of [[lower, 'TIER_I'], [lower + 0.01, 'TIER_II'], [upper, 'TIER_II']]) {
      assert.ok(evaluate(heap, { ...p, household_size: size, [field]: value }, snapshot).reasonCodes.includes(tier));
    }
  }
  const snap = { ...p, receives_snap_or_ssi_code_a_or_ta: true, [field]: undefined };
  assert.match(evaluate(heap, snap, snapshot).summary, /income test only/);
  manual(evaluate(heap, { ...snap, state_code: 'NJ' }, snapshot));
  for (const household_size of [5, 8]) {
    const screen = evaluate(heap, { ...snap, household_size }, snapshot);
    assert.equal(screen.verdict, 'ELIGIBLE');
    assert.deepEqual(screen.reasonCodes, ['CATEGORICAL_INCOME']);
  }
  manual(evaluate(heap, { ...snap, household_size: 9 }, snapshot), 'HOUSEHOLD_SIZE');
  manual(evaluate(heap, snap, snapshot, '2027-04-17'));
});

const ume = 'annual_unreimbursed_care_expenses_usd';
const veteran = { age: 65, wartime_veteran_or_surviving_spouse: true, meets_aa_clinical_criteria: true,
  wartime_service_verified: true, discharge_other_than_dishonorable: true,
  va_category: 'veteran_no_dependents', countable_assets_usd: 0, gross_annual_income_usd: 36000, [ume]: 0 };

test('VA expiry overrides all outcomes and stops flips', () => {
  for (const date of ['2026-12-01', '2026-12-13', undefined]) {
    const screen = evaluate(va, veteran, snapshot, date);
    manual(screen, 'RATE_EXPIRED');
    assert.equal(screen.flip, null);
  }
  assert.equal(evaluate(va, veteran, snapshot, '2026-11-30').verdict, 'INELIGIBLE');
  assert.throws(() => evaluate(va, veteran, snapshot, '2026-11-31'));
});

test('VA subtracts 5% of basic MAPR, then enforces strict IVAP and inclusive net worth', () => {
  checkFlip(va, veteran, 'INELIGIBLE', ume, 7779.01, historical);
  checkFlip(va, { ...veteran, [ume]: 7779 }, 'INELIGIBLE', ume, 7779.01, historical);
  checkFlip(va, { ...veteran, [ume]: undefined }, 'BORDERLINE', ume, 7779.01, historical);
  const adjusted = { ...veteran, [ume]: 18000, countable_assets_usd: 144827 };
  const screen = evaluate(va, adjusted, snapshot, historical);
  assert.equal(screen.verdict, 'ELIGIBLE');
  for (const value of ['872.00', '17128.00', '18872.00', '10221.00']) assert.ok(screen.summary.includes('$' + value));
  checkFlip(va, { ...adjusted, countable_assets_usd: 144827.01 }, 'INELIGIBLE', ume, 18000.01, historical);
  manual(evaluate(va, { ...adjusted, va_category: 'unknown' }, snapshot, historical));
});

test('VA checks applicant-specific evidence and whole-dollar one-dependent UME', () => {
  const p = { ...veteran, gross_annual_income_usd: 12000, va_category: 'veteran_one_dependent', [ume]: 1141.01 };
  const screen = changes => evaluate(va, { ...p, ...changes }, snapshot, historical);
  assert.match(screen({}).summary, /UME floor \$1141\.00, deductible \$0\.01/);
  for (const field of ['wartime_service_verified', 'discharge_other_than_dishonorable']) {
    for (const value of [false, undefined]) manual(screen({ [field]: value }), 'SERVICE_VERIFICATION_REQUIRED');
  }
  assert.equal(screen({ age: 50, permanent_disability: false }).verdict, 'INELIGIBLE');
  const spouse = { age: 50, permanent_disability: false, applicant_type: 'surviving_spouse',
    va_category: 'surviving_spouse_no_dependents', is_surviving_spouse: true,
    wartime_service_verified: undefined, discharge_other_than_dishonorable: undefined };
  assert.equal(screen(spouse).verdict, 'ELIGIBLE');
  assert.equal(screen({ ...spouse, is_surviving_spouse: false }).verdict, 'INELIGIBLE');
  manual(screen({ ...spouse, va_category: 'veteran_no_dependents' }), 'MAPR_CATEGORY');
});

test('OAA distinguishes general support and funded respite without a financial test', () => {
  const p = { has_unpaid_caregiver: true, caregiver_age: 18, care_recipient_age: 60, has_dementia: false, adl_limitations: 1, countable_assets_usd: 9999999 };
  checkFlip(oaa, p, 'BORDERLINE', 'adl_limitations', 2);
  assert.equal(evaluate(oaa, { ...p, caregiver_age: 17 }, snapshot).verdict, 'INELIGIBLE');
  const dementia = { ...p, care_recipient_age: 45, has_dementia: true };
  const pending = evaluate(oaa, dementia, snapshot);
  manual(pending, 'FUNCTIONAL_ASSESSMENT_REQUIRED');
  assert.ok(pending.reasonCodes.includes('GENERAL_SUPPORT'));
  assert.ok(!pending.reasonCodes.includes('RESPITE_SCREEN_PASSED'));
  assert.equal(evaluate(oaa, { ...dementia, requires_substantial_supervision: true }, snapshot).verdict, 'ELIGIBLE');
  manual(evaluate(oaa, { ...p, has_unpaid_caregiver: undefined }, snapshot), 'CAREGIVER_STATUS_REQUIRED');
  assert.equal(evaluate(oaa, { ...p, has_unpaid_caregiver: false }, snapshot).verdict, 'INELIGIBLE');
  const relative = { ...p, caregiver_age: 55, eligible_relative_caregiver: true, care_recipient_age: 15, adl_limitations: 2 };
  assert.equal(evaluate(oaa, relative, snapshot).verdict, 'ELIGIBLE');
  assert.equal(evaluate(oaa, { ...relative, caregiver_age: 54 }, snapshot).verdict, 'INELIGIBLE');
  manual(evaluate(oaa, { ...p, caregiver_age: undefined }, snapshot));
});

const [first, second] = PUBLIC_SERVICES;
const visit = { serviceId: first.serviceId, slotId: first.slots[0].slotId, expectedVersion: 1 };

test('directory filters capability and rejects mismatched, stale and future versions', () => {
  const ids = new Set();
  for (const entry of PUBLIC_SERVICES) {
    assert.ok(entry.simulation && new URL(entry.sourceUrl).hostname.endsWith('.gov'));
    assert.ok(findServices(PUBLIC_SERVICES, { service: entry.service, access: 'ANY' }).includes(entry));
    for (const slot of entry.slots) {
      assert.ok(!ids.has(slot.slotId) && slot.version === 1);
      ids.add(slot.slotId);
    }
  }
  assert.deepEqual(findServices(PUBLIC_SERVICES, { service: 'DAY', access: 'LIFT' }), [second]);
  const select = changes => validateVisitSelection(PUBLIC_SERVICES, { ...visit, ...changes });
  assert.deepEqual(select({}), { ok: true, service: first, slot: first.slots[0] });
  assert.equal(select({ serviceId: second.serviceId }).reason, 'INVALID_PAIR');
  assert.equal(select({ expectedVersion: 2 }).reason, 'STALE_VERSION');
  const currentVersions = new Map([[visit.slotId, 2]]);
  assert.equal(select({ currentVersions }).reason, 'STALE_VERSION');
  assert.equal(select({ currentVersions, expectedVersion: 2 }).slot.version, 2);
});

const issuer = 'http://[::1]:8082';
async function signed() {
  const { privateKey, publicKey } = await generateSigningKeyPair();
  assert.equal(privateKey.extractable, false);
  const spkiBase64Url = await exportSpkiBase64Url(publicKey);
  return signVisitReceipt({ privateKey, spkiBase64Url, issuer, ...visit, issuedAt: '2026-12-13T10:00:00.000Z' });
}

test('P-256 signature, canonical array order, fingerprint and trust states', async () => {
  const receipt = await signed();
  const { payload: p, spki, signature } = receipt;
  const kid = await computeKid(Buffer.from(spki, 'base64url'));
  assert.equal(Buffer.from(signature, 'base64url').length, 64);
  assert.equal(new TextDecoder().decode(canonicalPayloadBytes(p)), JSON.stringify([
    1, issuer, 'SIMULATED_VISIT_INTENT', p.id, visit.serviceId, visit.slotId, 1, 2, '2026-12-13T10:00:00.000Z', kid,
  ]));
  assert.equal((await verifyReceipt(receipt)).trustState, 'UNPINNED');
  assert.deepEqual(await verifyReceipt(receipt, { expectedIssuer: issuer, pinnedKid: kid }),
    { ok: true, trustState: 'PAIRED_DEVICE', kid, payload: p });
  assert.equal((await verifyReceipt(receipt, { expectedIssuer: 'https://example.org' })).ok, false);
});

test('single-byte changes, extra keys, noncanonical fields and swapped keys fail verification', async () => {
  const receipt = await signed();
  const other = await signed();
  const bad = Buffer.from(receipt.signature, 'base64url');
  bad[10] ^= 1;
  for (const change of [
    { signature: bad.toString('base64url') }, { signature: receipt.signature + '=' }, { extra: true },
    { spki: other.spki }, { spki: other.spki, payload: { ...receipt.payload, kid: other.payload.kid } },
    ...[{ slotId: first.slots[1].slotId }, { extra: true }, { version: 3 }, { issuedAt: 'yesterday' },
      { expectedVersion: '1' }, { issuer: issuer + '/' }].map(changes => ({ payload: { ...receipt.payload, ...changes } })),
  ]) assert.equal((await verifyReceipt({ ...receipt, ...change })).ok, false);
  assert.throws(() => canonicalPayloadBytes({ ...receipt.payload, extra: 'x' }));
  assert.equal((await verifyReceipt(other)).trustState, 'UNPINNED');
  assert.deepEqual(await verifyReceipt(other, { pinnedKid: receipt.payload.kid }), { ok: false, reason: 'KID_MISMATCH' });
});
