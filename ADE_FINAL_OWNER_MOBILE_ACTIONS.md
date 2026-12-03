# ADE Final Owner / Mobile Actions

Date: 2026-12-03
Repository: `F:\ADE-APP-SYS` (`mfisch007-rgb/ade-app-sys`, branch `main`)
Reconciled starting HEAD: `9207a1633bcb3608b77b0bddcc3ee4e051da1539`
Final commit/deployment evidence: `ADE_FULL_ACCEPTANCE_EVIDENCE_MATRIX.md`

This file lists only actions that require you, a phone, provider credentials or
an external account. Code and simulated provider behaviour that could be
completed locally have been completed and tested. Nothing here is claimed as
live until you complete the genuine tests.

## 1. Messaging entitlement - no grant required

AWBULI messaging is included in Community as well as Pilot, Professional and
Enterprise. You do **not** need an Access grant to connect a WhatsApp number in
Community. Community still excludes automation, external integrations and
advanced analytics; those remain separate paid capabilities.

The AWBULI number is tenant-scoped. Use the same operating account and tenant
that will own the number. Do not switch the production edition merely to bypass
an unrelated capability gate.

## 2. Provider gate activation - automatic when credentials exist

`AWBULI_WHATSAPP` is registered, configured, syntactically verified and enabled
automatically when owner credentials are present. This is an enablement of the
provider seam, not a live connectivity claim.

- Automatic activation is on by default.
- Set `ADE_AWBULI_AUTO_PROVIDER_GATE=0` only if you want to register, verify and
  enable the gate manually in **Providers**.
- Automatic activation never overrides an owner **SUSPENDED** gate.
- After activation, readiness remains **VERIFICATION REQUIRED** until a genuine
  inbound test, a provider-acknowledged outbound test and a LIVE session exist.

## 3. Choose one WhatsApp connection method

A phone number cannot normally be linked to the WhatsApp mobile app and the
Meta Cloud API at the same time. Choose one method before starting.

### Method A - Business API (recommended, official)

1. Create/confirm a Meta app and WhatsApp Business Account.
2. Add the business phone number and copy its **Phone number ID**.
3. Create a permanent access token with the required WhatsApp permissions.
4. Choose an app secret and a webhook verify token.
5. Set these server-side (Vercel project environment, never in the browser or a
   committed file):

   ```text
   ADE_WHATSAPP_BUSINESS_PHONE_NUMBER_ID=<phone number id>
   ADE_WHATSAPP_BUSINESS_ACCOUNT_ID=<waba id>            # optional
   ADE_WHATSAPP_BUSINESS_ACCESS_TOKEN=<permanent token>
   ADE_WHATSAPP_BUSINESS_APP_SECRET=<app secret>
   ADE_WHATSAPP_BUSINESS_VERIFY_TOKEN=<verify token>
   ADE_WHATSAPP_BUSINESS_API_VERSION=v23.0               # optional
   ```

6. Register this public HTTPS webhook in the Meta app and subscribe to the
   `messages` field:

   ```text
   https://ade-apex-community.vercel.app/api/v1/webhooks/whatsapp/provider
   ```

   The GET challenge succeeds only when the verify token matches. POST payloads
   require a valid `X-Hub-Signature-256` HMAC before AWBULI ingestion.
7. Redeploy so the server reads the new values.
8. Open **Providers -> Connect AWBULI WhatsApp number -> Business API** and click
   **Connect Number**. The adapter performs a real read of the phone-number node;
   an invalid token fails and does not create a connected session.
9. **Prepare inbound**, send the correlation text from another WhatsApp phone,
   then **Verify inbound**.
10. **Outbound test** to a recipient that can receive business messages. Meta's
    24-hour service window and template rules apply.
11. **Go LIVE**, then **Publish** only when intended.

Never paste the access token, app secret, verify token or signing secret into
the admin UI, chat, screenshots or source control. The API returns only
configured/not-configured flags and environment variable names.

### Method B - Mobile phone / Linked Devices (unofficial, opt-in)

This method uses Baileys, an unofficial WhatsApp Web multi-device library. It is
disabled by default because it can risk account restriction. Use it only with an
account you are authorised to link.

1. Set `ADE_WHATSAPP_MOBILE_ENABLED=1` server-side and redeploy.
2. In **Providers -> Connect AWBULI WhatsApp number**, choose **Mobile phone -
   WhatsApp Linked Devices**.
3. Choose **QR code** or **Phone number - use the real WhatsApp pairing code**.
4. Click **Connect Number**.
5. On the owner phone open **WhatsApp -> Settings -> Linked devices -> Link a
   device**.
6. Scan the QR or enter the pairing code. The QR/code expires; use **New
   QR/code** to refresh it.
7. Click **I have linked the device**. The server must independently confirm a
   linked device; a scan alone is not treated as connected.
8. **Prepare inbound** and send the displayed correlation text from another
   WhatsApp phone. Click **Verify inbound**.
9. **Outbound test** to a recipient that can receive messages. It passes only
   when the provider reports `DELIVERED` or `READ`; `SENT`/`ACCEPTED` is not
   enough.
10. **Go LIVE**, then **Publish** only when intended.

Keep the owner phone available. Unlinking the device invalidates the session.
Local linked-device auth material is written under
`auth/whatsapp-sessions/`, is gitignored, and is never returned by the API. Do
not share the QR, pairing code or `auth/` directory.

## 4. Register and verify the sender line

1. Open **Providers** in the admin control plane.
2. Add the WhatsApp sender number as a sender line.
3. Verify the number metadata. This records verification only; it is not a live
   WhatsApp handshake.
4. Keep the number in a non-disabled state. The session service checks that the
   number confirmed by WhatsApp matches the registered number; a mismatch is
   rejected with `LINKED_NUMBER_MISMATCH`.

## 5. Verify readiness after deployment

1. Sign in as Founder/Admin with PIN step-up.
2. Open **Providers** and review the readiness summary. The API is
   `GET /api/v1/system/readiness` (L2 authenticated).
3. Expected before credentials: AWBULI is **WAITING FOR CREDENTIALS** and the
   next action lists the exact environment variable names.
4. Expected after credentials: the gate becomes **ENABLED** automatically and
   AWBULI moves to **VERIFICATION REQUIRED**, not **LIVE**.
5. Expected after both genuine tests and Go LIVE: AWBULI becomes
   **LIVE AND VERIFIED**.
6. Review every other mandatory entry. Optional items such as Paystack, external
   uptime monitoring and browser automation do not block Community operation.

Public health is `GET /api/v1/health`. It reports the build commit and kernel
health but is not a substitute for the authenticated readiness view.

## 6. Optional provider actions

- **Payments:** configure Paystack only when offering paid upgrades. Complete a
  sandbox payment and verified callback before switching to LIVE.
- **Trading / Forex / binary:** connect an approved broker/provider and verify a
  real account before enabling any live surface. Paper/educational results are
  never live trades.
- **Bookmaker / gaming:** complete jurisdiction, provider and responsible-gaming
  approvals first.
- **Aviator:** analytics only; it does not predict the next crash or automate
  betting.
- **Email:** set `RESEND_API_KEY` and `EMAIL_SENDER`, then send one genuine test
  email and confirm delivery.
- **Backups:** confirm the hosting/database backup schedule and perform one
  restore drill. Set `ADE_BACKUP_VERIFIED=1` only after a successful drill.
- **Monitoring:** connect an external uptime monitor and confirm one alert
  reaches the owner.
- **Browser:** serverless Vercel has no persistent browser profile. Run browser
  workflows on an approved worker host and grant explicit owner permission.

## 7. Verification commands

Run locally or in CI:

```text
npm test
npm run validate
npm run build:edition-matrix
npm run verify:release
npm audit --audit-level=high
```

Final local results are recorded in `ADE_FULL_ACCEPTANCE_EVIDENCE_MATRIX.md`.
These prove code, policy and simulated adapter behaviour, not live provider
connectivity.

## 8. What remains external / unverified

- No real Meta Cloud API call or webhook delivery was exercised.
- No real QR was generated against WhatsApp servers.
- No real inbound or outbound WhatsApp message was sent.
- No live broker, bookmaker, gaming, Aviator or Paystack settlement was
  exercised.
- No external uptime alert or provider restore drill was performed.

If any external check fails, keep the surface below LIVE, record the exact
error, and do not publish a number or enable a live surface that has not passed
its genuine tests.
