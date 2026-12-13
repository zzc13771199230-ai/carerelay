const pace = {
  age: 55, state_code: 'NY', in_pace_service_area: true,
  nursing_home_level_of_care: true, safe_in_community_with_pace: true,
  expected_cbltss_days: 121,
};

function synthetic(overrides) {
  return { synthetic: true, asOf: '2026-12-13', profile: { ...pace, ...overrides } };
}

export const SYNTHETIC_CASES = {
  PACE_54: synthetic({ age: 54 }),
  PACE_55: synthetic({}),
  PACE_PENDING: synthetic({ nursing_home_level_of_care: 'unknown' }),
};

export const DEMO_PRESETS = [
  {
    ...pace, demoPreset: true, name: 'Mira Example', address: '101 Fiction Lane, Queens, NY',
    age: 72, household_size: 1, monthly_countable_income_usd: 1900, countable_assets_usd: 12000,
    gross_monthly_household_income_usd: 1950, receives_snap_or_ssi_code_a_or_ta: false,
    caregiver_age: 42, care_recipient_age: 72, has_dementia: false, adl_limitations: 1,
    has_unpaid_caregiver: true, requires_substantial_supervision: false,
    applicant_type: 'veteran', wartime_service_verified: false, documents: [],
  },
  {
    ...pace, demoPreset: true, name: 'Jon Sample', address: '202 Imaginary Avenue, Bronx, NY',
    age: 67, nursing_home_level_of_care: 'unknown', household_size: 2,
    monthly_countable_income_usd: 2400, countable_assets_usd: 35000,
    gross_monthly_household_income_usd: 4700, receives_snap_or_ssi_code_a_or_ta: false,
    caregiver_age: 66, care_recipient_age: 67, has_dementia: true, adl_limitations: 2,
    has_unpaid_caregiver: true, requires_substantial_supervision: true,
    applicant_type: 'veteran', wartime_service_verified: true, discharge_other_than_dishonorable: true,
    meets_aa_clinical_criteria: true,
    va_category: 'veteran_one_dependent', gross_annual_income_usd: 36000,
    annual_unreimbursed_care_expenses_usd: 5000, documents: [],
  },
];
