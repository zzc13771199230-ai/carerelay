import { registerOracle } from './oracle.js';
import { readData } from './lib/web.js';

export const snapshot = await readData(new URL('./data/programs.json', import.meta.url));

export function registerActions(actions) {
  registerOracle(actions, snapshot);
}
