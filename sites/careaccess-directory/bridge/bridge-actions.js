import { publicRead, readData } from '../lib/web.js';
import { lookup } from '../visits.js';
import { requestVisit } from './write-window.js';

const catalog = await readData(new URL('../data/services.json', import.meta.url));

export function registerActions(actions) {
  // An embedded catalog is a snapshot. Only the top-level Directory owns device state.
  actions.register(lookup(catalog, () => ({}), publicRead));
  actions.register(requestVisit(catalog));
}
