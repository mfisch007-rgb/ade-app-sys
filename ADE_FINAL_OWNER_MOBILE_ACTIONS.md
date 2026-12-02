# ADE Final Owner / Mobile Actions

Date: 2026-12-02
Repository: `F:\ADE-APP-SYS` (`mfisch007-rgb/ade-app-sys`, branch `main`)
Starting HEAD: `9d78e5a67e65f6f05c33824e33cc7a98c2c3a53f`

This file lists only actions that require you, a phone, provider credentials, or
an external account. Code that could be completed locally has been completed and
tested. Nothing in this file has been claimed as live.

## 1. Grant AWBULI live messaging to the tenant

Live WhatsApp is a Pro capability. Community keeps the local AWBULI ledger, but
live transport is denied by design. Do not expect a QR to pass in Community.

1. Sign in to the admin control plane as Founder/Admin with PIN step-up.
2. Open **Access** (`/admin` → Access).
3. Grant product **AWBULI**, tier **TRIAL** (or PAID/ENTERPRISE), a bounded
   number of days, and a reason.
4. Confirm the grant appears as **ACTIVE** in the Access grants table.
5. Optional check: `GET /api/v1/commerce/entitlement` should reflect the trial,
   and a denied connect should return `403 NOT_ENTITLED` instead of succeeding.

The account receiving the grant must be the operating account used to create
the WhatsApp session. A Founder cannot grant access to themselves
(`SELF_GRANT_FORBIDDEN`); use a different Admin/Founder to issue the grant, or
provision the explicit `ADE_EDITION=PILOT` / `PROFESSIONAL` edition for a
dedicated pilot deployment. Do not switch the production edition just to bypass
a commercial gate without an owner decision.

Do not use a payment reference for an administrative grant. The system records
it as `ADMIN_ENTITLEMENT`, not as a verified payment.

## 1a. Enable the AWBULI_WHATSAPP provider gate

LIVE requires a registered provider seam in the **ENABLED** state, in addition
to the device tests.

1. Open **Providers** (`/admin` → Providers).
2. Register provider ID **AWBULI_WHATSAPP**, type **WHATSAPP**, with a base URL
   shape and credential requirement names only (never values).
3. Click **Configure**, then **Verify**. Verification is syntactic only; it is
   not a live handshake.
4. Click **Enable** and enter an audit reason.
5. Confirm the table shows **ENABLED**. Pairing can reach `CONNECTED` without
   this, but **Go LIVE** will fail with `PROVIDER_GATE_NOT_ENABLED` until it is
   enabled.

## 2. Register and verify the sender line

1. Open **Providers** in the admin control plane.
2. Add the WhatsApp sender number as a sender line.
3. Verify the number metadata. This records verification only; it is not a live
   handshake and does not connect WhatsApp.
4. Keep the number in a non-disabled state. The session service verifies that
   the number confirmed by WhatsApp is the same number you registered; a
   mismatched link is rejected with `LINKED_NUMBER_MISMATCH`.

## 3. Choose one connection method

A phone number cannot normally be linked to the WhatsApp mobile app and the
WhatsApp Business Cloud API at the same time. Decide which connection the number
will use before starting.

### Method A — Mobile phone / Linked Devices (QR or pairing code)

Use this when the owner phone will remain the WhatsApp device.

1. In **Providers → Connect AWBULI WhatsApp number**, choose **Mobile phone -
   WhatsApp Linked Devices**.
2. Choose either **QR code** or **Phone number - use the real WhatsApp pairing
   code**.
3. Click **Connect Number**.
4. On the owner phone open **WhatsApp → Settings → Linked devices → Link a
   device**.
5. Scan the QR shown in the admin screen, or enter the pairing code. The QR/code
   expires; use **New QR/code** to refresh it.
6. Click **I have linked the device**. The server must independently confirm a
   linked device; the UI does not treat a scan as connected.
7. Click **Prepare inbound**. Send the displayed correlation text from another
   WhatsApp phone to the linked number.
8. Click **Verify inbound**. It passes only if a real message was observed and
   routed through AWBULI.
9. Click **Outbound test** and enter a recipient that can receive WhatsApp
   messages. It passes only when the provider reports `DELIVERED` or `READ`;
   `SENT`/`ACCEPTED` is not enough.
10. Click **Go LIVE**, then **Publish** only when you intend the number to be the
    public AWBULI entry.

Keep the owner phone available. Unlinking the device in WhatsApp invalidates the
session. If the session is disconnected, use **Reconnect** and re-run the tests.

Operational notes:

- Local linked-device auth material is written under `auth/whatsapp-sessions/`
  and is gitignored. It is never returned by the API.
- The mobile adapter uses the unofficial WhatsApp Web multi-device protocol
  library (Baileys). It is not an official WhatsApp API and carries a risk of
  account restriction. Use it only with an account you are authorised to link,
  and accept that risk before going live.
- Do not share the QR, pairing code, or `auth/` directory with anyone.

### Method B — Business API (Meta WhatsApp Cloud API)

Use this when the number is registered to a WhatsApp Business Account.

1. Create/confirm a Meta app and a WhatsApp Business Account.
2. Add the business phone number and copy its **Phone number ID**.
3. Create a **permanent** access token with the required WhatsApp permissions.
4. Generate/choose an app secret and a webhook verify token.
5. Provision these server-side environment variables (never in the browser or a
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
   https://<your-host>/api/v1/webhooks/whatsapp/provider
   ```

   The GET challenge only succeeds when the verify token matches. POST payloads
   require a valid `X-Hub-Signature-256` HMAC before AWBULI ingestion.
7. Restart/redeploy the server so it reads the new environment values.
8. In **Connect AWBULI WhatsApp number**, choose **Business API - Meta Cloud API
   provider credentials** and click **Connect Number**. The adapter performs a
   real read of the phone-number node with the token; a missing/invalid token
   fails and does not create a connected session.
9. Click **Prepare inbound**, send the correlation text from a WhatsApp phone,
   then **Verify inbound**. The adapter can only observe messages if the webhook
   is registered and verified.
10. Click **Outbound test** to a recipient that can receive business messages.
    Meta's 24-hour customer-service window and template rules apply; a test to an
    unopened conversation may fail for policy reasons.
11. Click **Go LIVE**, then **Publish** only when intended.

Never paste the access token, app secret, verify token, or signing secret into
the admin UI, chat, screenshots, or source control. The API returns only
configured/not-configured flags and environment variable names.

## 4. Verify after deployment

Run locally or in CI:

```text
npm test
npm run validate
npm run verify:release
```

Expected final local results at this handover:

- `npm test`: 881 passed, 0 failed (includes 12 new WhatsApp entitlement/adapter
  tests).
- `npm run validate`: 13/13, 100%.
- `npm run verify:release`: 3/3, including community artifact build.

These results prove code and simulated adapter behaviour, not live WhatsApp
connectivity. Live status is only proven by the inbound/outbound/LIVE sequence in
the admin UI with real credentials and messages.

## 5. What remains external / unverified

- No real QR was generated against WhatsApp servers in this environment.
- No real inbound or outbound WhatsApp message was sent.
- No Meta Cloud API credential was available, so no Graph API call was made.
- Webhook delivery from Meta was not exercised end to end.
- Trading/Forex/binary/bookmaker/gaming/Aviator remain as previously classified:
  simulated/catalog/provider-gated; this handover did not claim live venue
  connectivity.

If any of these external checks fail, keep the session below LIVE and record the
exact error. Do not publish a number that has not passed both tests.
