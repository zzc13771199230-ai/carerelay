import { PROGRAM_IDS } from './lib/rules.js';
import { GLOBAL_DISCLAIMER, ROUTE_OPTIONS } from './config.js';
import { exact, schema } from './lib/web.js';

export function guide(scope = {}) {
  return {
    name: 'get_public_guide', effect: 'read', ...scope, inputSchema: schema({}),
    description: 'List the public NY program IDs, service categories and screening scope.',
    execute(args) {
      if (!exact(args, [])) return { ok: false, reason: 'INVALID_ARGUMENTS' };
      return { ok: true, programIds: [...PROGRAM_IDS], services: [...ROUTE_OPTIONS.services],
        scope: 'NY', disclaimer: GLOBAL_DISCLAIMER };
    },
  };
}
