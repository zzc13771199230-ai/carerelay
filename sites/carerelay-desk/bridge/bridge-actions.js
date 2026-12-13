import { guide } from '../guide.js';
import { publicRead } from '../lib/web.js';

export function registerActions(actions) {
  actions.register(guide(publicRead));
}
