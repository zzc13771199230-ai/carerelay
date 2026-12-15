# CareRelay — Privacy-First Federated Elder-Care Desk for the Open Agentic Web

> **Built for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/) (MVP Profile 0.3)**
> Three independent static Open Agentic Websites + one zero-dependency reusable open-source privacy guard (`sly-egress-guard`).

## Live Production Federation (3 Independent HTTPS Origins)

- **1:45 Real-Voice Demo Video (YouTube)**: https://youtu.be/nm_4hOTpTS4

| Role | Live URL | Network JSON | Action Bridge |
| :--- | :--- | :--- | :--- |
| **Origin 1 — CareRelay Desk** (Main Workbench) | https://carerelay-desk.vercel.app/ | [`carerelay_desk.network.json`](https://carerelay-desk.vercel.app/carerelay_desk.network.json) | `get_public_guide` (`*`) |
| **Origin 2 — CareBenefits Oracle** (2026 `.gov` Rules) | https://carebenefits-oracle.vercel.app/ | [`carebenefits_oracle.network.json`](https://carebenefits-oracle.vercel.app/carebenefits_oracle.network.json) | `get_program_rules`, `screen_case` (`*`) |
| **Origin 3 — CareAccess Directory** (Accessible Care & P-256 Receipts) | https://careaccess-directory.vercel.app/ | [`careaccess_directory.network.json`](https://careaccess-directory.vercel.app/careaccess_directory.network.json) | `find_services` (`*`), `request_visit` (Desk top-level window) |

All three live origins pass `scripts/verify-hosting.mjs` (33/33 direct HTTP 200, CORS `*`, CSP, and iframe isolation checks), official `check_partner.mjs` across all cross-origin directions, and 42/42 `node --test` unit and security tests.

## What Problem Does CareRelay Solve?

Family caregivers searching for elder-care benefits and accessible community programs face a painful dilemma: checking eligibility across fragmented federal/state programs and local services requires sensitive household details (names, medical conditions, exact income, street address) that should **never** be sent to unfamiliar websites or untrusted peer agents.

**CareRelay** demonstrates why the Open Agentic Web exists:
1. **Browser-Local Household Vault (`sly_data`)**: Sensitive personal records stay strictly in browser memory on `CareRelay Desk` and never leave the device for peer calls.
2. **Deterministic 2026 `.gov` Rules Engine (Code Decides, Models Explain)**: Evaluates 5 real 2026 U.S. public `.gov` elder-care programs (PACE, NY Medicaid HCBS/MLTC, LIHEAP / NY HEAP, VA Aid & Attendance with transparent `2026-11-30` rate-expiry handling, and OAA Title III-E / NFCSP) with clickable `.gov` sources and **1-Click "Apply 1-Input Flip"** counterfactuals.
3. **True 3-Origin Static Federation**:
   - **Origin 1 — `CareRelay Desk`** (`sites/carerelay-desk/`): Main workbench + 2-agent Neuro SAN network (`desk_front` + `resource_relay`), zero-key deterministic screening + optional visitor BYOK (Mozilla Otari `alibaba/qwen3.8-flash` / OpenRouter).
   - **Origin 2 — `CareBenefits Oracle`** (`sites/carebenefits-oracle/`): Independent public `.gov` rules oracle (`benefits_front` + `case_reviewer`), sharing read-only rules & synthetic PACE case verification via its Action Bridge (`callerOrigins: ["*"]`).
   - **Origin 3 — `CareAccess Directory`** (`sites/careaccess-directory/`): Independent accessible daycare, respite, and lift-equipped transit directory (`access_front` + `visit_review`), sharing public read-only search (`callerOrigins: ["*"]`) and origin-locked simulated visit confirmation (`callerOrigins: [DESK_ORIGIN]`) in its own top-level window with **Web Crypto ECDSA P-256 + SHA-256** receipts and 1-byte tamper detection.
4. **Reusable Open-Source Community Component — [`packages/sly-egress-guard/`](packages/sly-egress-guard/README.md)**:
   - Addresses a real gap in MVP Profile 0.3 §5: `sly_data` filtering does not filter plain delegated `requestText`.
   - Zero-dependency ESM library + `<sly-egress-guard>` Web Component that enforces exact allowlisted public-command grammars, detects PII spans without echoing values, clears stale `Always` consent caches, and fails closed on every error.

## Quickstart (Local 3-Origin Federation)

Requires **Node.js 22+** (zero third-party runtime dependencies).

```powershell
# 1. Prepare all 3 sites and build networks with the official build_network.mjs
node scripts/prepare.mjs --env local --build

# 2. Run all unit and security tests across the monorepo
npm run test:all

# 3. Serve the 3 independent local origins in separate terminals (isolating BYOK cookies)
node ../agentic-web-ref/skills/agentify-website/scripts/serve_site.mjs sites/carerelay-desk --port 8080 --open-as 127.0.0.1
node ../agentic-web-ref/skills/agentify-website/scripts/serve_site.mjs sites/carebenefits-oracle --port 8081 --open-as localhost
node ../agentic-web-ref/skills/agentify-website/scripts/serve_site.mjs sites/careaccess-directory --host ::1 --port 8082

# 4. Run official cross-origin partner verification
node ../agentic-web-ref/skills/agentify-website/scripts/check_partner.mjs http://localhost:8081/carebenefits_oracle --origin http://127.0.0.1:8080
node ../agentic-web-ref/skills/agentify-website/scripts/check_partner.mjs http://[::1]:8082/careaccess_directory --origin http://127.0.0.1:8080
```

## Production Static Deployment (3 Separate Origins)

Use **Vercel** for static hosting without HTML redirects. Deploy each site directory (`sites/carerelay-desk`, `sites/carebenefits-oracle`, `sites/careaccess-directory`) as a separate project. The generated [Vercel configuration](https://vercel.com/docs/project-configuration/vercel-json#cleanurls) sets `cleanUrls: false` and `trailingSlash: false`. Verify that `/index.html` and `/bridge/action-bridge.html` each return HTTP 200 directly on every deployed origin.

[Cloudflare Pages](https://developers.cloudflare.com/pages/configuration/serving-pages/#route-matching) redirects `.html` paths to extensionless URLs by default. A 308 redirect fails the direct-response check. The generated `_headers` file alone does not change that routing behavior.

```powershell
$env:DESK_ORIGIN="https://carerelay-desk.vercel.app"
$env:BENEFITS_ORIGIN="https://carebenefits-oracle.vercel.app"
$env:ACCESS_ORIGIN="https://careaccess-directory.vercel.app"
node scripts/prepare.mjs --env production --build
```

Each site ships pre-generated `vercel.json` and `_headers` that enable `Access-Control-Allow-Origin: *` on the 6 public Open Agentic Web files, keep `X-Frame-Options: DENY` + `frame-ancestors 'none'` on all non-bridge routes, allow framing strictly on `/bridge/*`, and enforce a strict sandbox CSP on `/runtime/sandbox-worker.js`.

## Disclaimer & License

- **Unofficial Informational Tool**: CareRelay is an independent project built for the Open Agentic Web Challenge. Determinations are estimates based on 2026 public `.gov` references and are not legal advice, medical advice, or official agency rulings. CareAccess Directory visit intents are local cryptographic simulations, not real provider reservations.
- **License**: Apache-2.0 (preserving the embedded `runtime/LICENSE.txt` from `cognizant-ai-labs/agentic-web`).
