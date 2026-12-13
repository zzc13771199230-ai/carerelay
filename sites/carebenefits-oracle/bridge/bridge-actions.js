import { registerOracle } from '../oracle.js';
import { publicRead, readData } from '../lib/web.js';

const snapshot = await readData(new URL('../data/programs.json', import.meta.url));

export function registerActions(actions) {
  registerOracle(actions, snapshot, publicRead);
}
