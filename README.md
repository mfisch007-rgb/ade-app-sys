# ADE-APEX — Final Engineered Community/MVP Source

ADE-APEX is a kernel-first, event-driven enterprise operations platform. The canonical runtime is JavaScript/Node.js + Express; the control surface is a React 18/HTML5 event-driven interface served by the canonical server.

## Canonical runtime

- `src/kernel/EnterpriseKernelMaster.js`
- `src/kernel/EnterpriseEventBus.js`
- `src/core/CapabilityRegistry.js`
- `src/kernel/PluginRegistry.js`
- `src/ai/UniversalAIGateway.js`
- `src/kernel/SupportingEngines.js`
- `src/server.js`

## UI

`public/index.html` is the current Community/MVP control surface. It provides:

- real-time SSE/EventBus telemetry
- server-authoritative capability discovery
- live capability search
- Ctrl/Cmd+K command palette
- server-authorized command execution
- runtime metrics
- security/session state
- ICX and release surfaces
- LIVE/SIMULATED/CONCEPT-safe presentation boundaries

## Security

Privileged browser state is session-scoped and never persisted in localStorage. Sessions are RSA-signed by the server, expiration is checked, and revocation is persisted. Responses carry CSP, HSTS (HTTPS/production), clickjacking, MIME-sniffing, referrer and permissions headers; browser libraries are pinned with SHA-384 SRI. Production secrets belong in hosting-provider environment variables.

## AWBULI WhatsApp (hybrid)

AWBULI messaging is included in every edition, including Community. Live
delivery still requires owner-supplied provider credentials, an enabled
provider gate, a genuine inbound test, an outbound test with provider delivery
acknowledgement, and a session in the LIVE state. Entitlement alone is never
presented as live connectivity.

The `AWBULI_WHATSAPP` provider gate is registered and enabled automatically
once the configured credentials pass the existing syntactic verification. An
owner-suspended gate is never overridden. Set
`ADE_AWBULI_AUTO_PROVIDER_GATE=0` to require explicit owner enablement.

Two server-side connection methods are supported from the admin control plane:

- **Business API (recommended)** - Meta Cloud API credentials are read only
  from server environment variables. Register the webhook
  `https://<host>/api/v1/webhooks/whatsapp/provider`; GET challenges and POST
  payloads are signature/token verified before AWBULI ingestion.
- **Mobile linked device (optional, unofficial)** - opt in with
  `ADE_WHATSAPP_MOBILE_ENABLED=1`, then scan the QR or enter the generated
  pairing code in WhatsApp Settings, Linked devices. Local auth material lives
  under `auth/` (gitignored) and is never returned by the API.

Neither method claims LIVE on pairing alone. A session must pass a real
inbound test through AWBULI, an outbound test with provider delivery
acknowledgement, the provider gate, and health re-confirmation. The admin
Providers page and `GET /api/v1/system/readiness` show the exact missing
requirement and the next owner action.

Config names and owner actions are documented in `.env.example`,
`ADE_FINAL_OWNER_MOBILE_ACTIONS.md`, and
`ADE_FINAL_ENGINEERING_CLOSEOUT.md`.

## Validation

```text
npm test              # isolated temp sandbox; fails on protected-file or git-tree mutation
npm run validate
npm run verify:release
npm run build:community
```

## Local production-like start

1. Copy `.env.example` to `.env`.
2. Generate and set `ADE_ADMIN_PIN_HASH` with
   `node scripts/generate-admin-pin-hash.mjs`.
3. Start with `npm start`.
4. Open `http://localhost:3000`.

For a production deployment, supply persistent `ADE_PRIVATE_KEY` and `ADE_PUBLIC_KEY` environment variables rather than committing private key material.

## Deployment

See `docs/deployment/FREE_ZERO_DEPLOYMENT.md` for the $0 GitHub + Vercel + Cloudflare + UptimeRobot arrangement.

## Release ladder

Community/MVP → Business → Enterprise → Evolution.

Hardware/carrier integrations remain provider-neutral and deferred until real physical integrations exist.
