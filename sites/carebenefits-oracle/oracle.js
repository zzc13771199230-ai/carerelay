import { evaluate, PROGRAM_IDS, validateRulesSnapshot } from './lib/rules.js';
import { SYNTHETIC_CASES } from './lib/fixtures.js';
import { choice, exact, schema } from './lib/web.js';

export function registerOracle(actions, snapshot, scope = {}) {
  const programs = validateRulesSnapshot(snapshot);
  const cases = Object.keys(SYNTHETIC_CASES);
  actions.register({
    name: 'get_program_rules', description: 'Read public NY or federal thresholds, effective dates and agency links.',
    effect: 'read', ...scope, inputSchema: schema({ program: choice(PROGRAM_IDS) }),
    execute(args) {
      if (!exact(args, ['program']) || !programs.has(args.program)) return { ok: false, reason: 'INVALID_PROGRAM' };
      const { id, thresholds, required_documents, official_sources, effective_period, official_disclaimer,
        next_action_channel } = programs.get(args.program);
      return structuredClone({ ok: true, id, thresholds, required_documents, official_sources, effective_period,
        official_disclaimer, next_action_channel });
    },
  });
  actions.register({
    name: 'screen_case', description: 'Screen only a fixed synthetic PACE scenario.',
    effect: 'read', ...scope, inputSchema: schema({ scenario: choice(cases) }),
    execute(args) {
      if (!exact(args, ['scenario']) || !cases.includes(args.scenario)) return { ok: false, reason: 'INVALID_SCENARIO' };
      const { profile, asOf } = SYNTHETIC_CASES[args.scenario];
      return { ok: true, synthetic: true, ...evaluate('pace', profile, snapshot, asOf) };
    },
  });
}
