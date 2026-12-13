import { readData } from './lib/web.js';
import { localActions } from './visits.js';

export const catalog = await readData(new URL('./data/services.json', import.meta.url));

export function registerActions(actions) {
  for (const action of localActions(catalog)) actions.register(action);
}
