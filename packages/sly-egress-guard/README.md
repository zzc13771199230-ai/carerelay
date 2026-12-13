# sly-egress-guard

A dependency-free ES module for one-request consent in the agentic-web runtime.
Copy `index.js` and `element.js` together. Importing `index.js` also works in Node without a DOM.

## One-minute setup

Place `<sly-egress-guard></sly-egress-guard>` on the page. Run this after each boot, before enabling the first turn. Replace the example origins with trusted build-time constants.

```js
import './element.js';
import { buildAllowedRoutes, wrapRuntimeConsent } from './index.js';

const routes = buildAllowedRoutes({
  benefitsOrigin: 'https://benefits.example.org',
  accessOrigin: 'https://access.example.org',
  programs: ['pace'], scenarios: ['PACE_54', 'PACE_55', 'PACE_PENDING'],
  services: ['DAY', 'RESPITE', 'TRANSIT'], accesses: ['ANY', 'STEP_FREE', 'LIFT']
});
const card = document.querySelector('sly-egress-guard');
const dispose = wrapRuntimeConsent(engine, { routes, ask: info => card.ask(info) });
// Call dispose() when disabling the assistant.
```

## Why the extra check

MVP 0.3 §5 leaves a gap between restricting data fields and controlling the actual free-text request. A peer can still receive personal details in that text. A cached Always decision bypasses the hook, and an undefined answer can permit a call. The wrapper clears cached consent and accepts only an explicit Allow for an exact public command on its approved host. It never edits the request.

The hook receives only a host and port. Pin the scheme, network path and peer list in your deployment. Keep personal forms separate and initiate turns only from public commands. The hook covers cross-origin network delegation. Model prompts, same-origin tools, direct fetches and results remain outside its scope. Service choices can themselves be sensitive.

`detectPII` reports categories and offsets in NFKC-normalized text. Names and patterns can be missed. The finite allowlist is the enforcement mechanism.

## License

Dual licensed under [MIT](https://opensource.org/license/mit) or [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0), at your option.
