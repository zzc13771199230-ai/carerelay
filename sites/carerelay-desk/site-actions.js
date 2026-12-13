import { guide } from './guide.js';
import { PROGRAM_IDS } from './lib/rules.js';
import { exact, schema, choice } from './lib/web.js';

export function registerActions(actions) {
  actions.register(guide());
  actions.register({
    name: 'screen_local', description: 'Point the visitor to the private panel. No household information or verdict is returned.',
    effect: 'read', inputSchema: schema({ program: choice(PROGRAM_IDS) }), slyData: { reads: ['profile'], writes: [] },
    execute(args, context) {
      if (!exact(args, ['program']) || !PROGRAM_IDS.includes(args.program)) return { ok: false, reason: 'INVALID_PROGRAM' };
      const profile = context?.slyData?.profile;
      if (!profile || typeof profile !== 'object' || Array.isArray(profile) || !Object.keys(profile).length)
        return { ok: false, reason: 'PROFILE_REQUIRED' };
      return { ok: true, state: 'CHECK_LOCAL_PANEL', program: args.program };
    },
  });
}
