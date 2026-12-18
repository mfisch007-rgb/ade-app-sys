# PROCARTA engagement and professional document-delivery contract

Status: canonical engineering acceptance contract; implementation remains open until each acceptance test is evidenced.
Authority: existing ADE canonical services. This document does not authorize a second case engine, payment ledger, tenant store, notification service, EventBus, identity service, or frontend.

## 1. End-to-end engagement state

The lifecycle is a governed state machine, not a UI progress indicator:

1. `ASSESSMENT_SUBMITTED` — validated intake and evidence references are attached to a canonical case.
2. `QUOTE_ISSUED` — server-calculated, versioned NGN quote is immutable and bound to the case, organisation identity and scope.
3. `PAYMENT_PENDING` — provider checkout has been created against that quote; a prepared request is not a payment.
4. `PAYMENT_VERIFIED` — server-side provider verification confirms reference, amount, currency, status and merchant/account context. Duplicate events are idempotent.
5. `ENGAGEMENT_PROVISIONED` — canonical organisation/case/workspace references and engagement ownership are durably bound to the verified transaction.
6. `DISCOVERY_IN_PROGRESS` — assigned ADE consultants and client officers collect evidence and validate operating facts.
7. `DELIVERABLES_IN_REVIEW` — versioned documents are generated from approved evidence and routed to authorised reviewers.
8. `DELIVERABLES_APPROVED` — required client and ADE approvals/signatures are recorded against exact document versions.
9. `IMPLEMENTATION_IN_PROGRESS` — approved recommendations are assigned, tested and tracked; proposals remain distinct from deployed changes.
10. `HANDOVER_PENDING` — training, ownership, support and operational handover evidence are assembled.
11. `ACCEPTED` — authorised client acceptance and required ADE closure checks are recorded.
12. `CLOSED` — closure, retention and ongoing-support disposition are recorded.

Failure, cancellation, refund, dispute, expiry and suspension are explicit audited transitions. No state may be inferred from a browser redirect, client-submitted reference, signature on the original assessment, or an unverified webhook.

## 2. Payment and provisioning invariants

- Reuse the canonical PaymentService, provider adapters, transaction verification, financial ledger and webhook-signature verification.
- Resolve the existing L1-authenticated checkout boundary for public PROCARTA intake without weakening workforce RBAC. Use a narrowly scoped, server-issued, expiring checkout intent bound to the canonical case, tenant/organisation identity, quote version, amount and currency; do not accept arbitrary case IDs or client-supplied totals.
- Verify the transaction server-to-server before any paid entitlement or engagement provisioning.
- Enforce idempotency on provider transaction/reference and on provisioning operation. Replays must return the existing result, not create another organisation, case, invoice or engagement.
- Reject amount/currency/reference/merchant mismatches and persist the reason as auditable evidence.
- A failed, abandoned, pending or disputed payment must not provision a paid engagement.
- Do not write service-role credentials or provider secrets to browser code, logs, document output or tenant-visible records.

## 3. Organisation, workspace and responsibility

Reuse the canonical organisation, person, case, workforce identity, tenant and storage authorities. Inspect their actual contracts before any schema change. The separate restored PROCARTA database is not a replacement authority.

Provisioning must bind:
- canonical organisation and tenant IDs;
- case and engagement IDs;
- client contacts and authorised representatives;
- ADE engagement lead, assigned consultants and reviewers;
- client department owners, process owners and approving officers;
- role, authority, operational scope and effective dates;
- discovery tasks, evidence requests, milestones and acceptance criteria.

Client contacts are not automatically ADE workforce identities. Client approval authority is explicitly recorded and cannot be obtained by self-asserted form fields. Cross-tenant reads and writes fail closed.

## 4. Professional document catalogue

Each applicable engagement may produce the following evidence-backed deliverables:

- Business Process Assessment.
- Organisation Structure and Officer/Authority Register.
- Current-State Process Architecture.
- Future-State Process Architecture and proposed automation boundaries.
- SOG — Structural Operational Guidelines (ADE-defined category).
- SOP — Standard Operating Procedures.
- Operational Policies (separate category).
- RACI Matrix.
- Risk and Control Register.
- KPI/SLA Register and evidence-based baseline.
- Implementation Roadmap and work-package register.
- Role-specific Training Pack.
- Handover Pack: operating instructions, system ownership, support arrangements, escalation and continuity.

Documents are generated only when their required inputs exist. Missing information is visibly marked `DISCOVERY REQUIRED` or `VALIDATION REQUIRED`; assumptions are labelled. Proposed designs must never be described as deployed or operational.

## 5. Document identity, evidence and lifecycle

Every document version must contain or be associated with:
- globally unique document ID and canonical engagement/case/tenant/organisation IDs;
- title, category, classification and handling restrictions;
- version, revision history, status and superseded-version relationship;
- preparation, review and approval timestamps;
- evidence/source references and assessment period;
- author, ADE reviewer, client owner and approving officers;
- signature/approval records tied to the exact content hash/version;
- generated artifact checksum, MIME type, size and secure storage reference;
- retention, access and download audit events.

Minimum lifecycle: `DRAFT` → `IN_REVIEW` → `CHANGES_REQUESTED` or `APPROVED` → `PUBLISHED` → `SUPERSEDED` / `WITHDRAWN`. An approval applies only to the immutable version reviewed. Revisions invalidate prior approval for the changed version.

PDF is required for controlled publication. An editable source (DOCX or equivalent) is supplied where appropriate. Both must derive from the same versioned content model. Downloads require authenticated, tenant-scoped authorization and short-lived access; never expose public object paths.

## 6. Document content standards

- SOG: organisation structure, governance, operating model, authority boundaries, departmental interfaces, control framework and review cadence.
- SOP: purpose, scope, prerequisites, definitions, accountable role, step-by-step procedure, decision/exception paths, controls, records, escalation, service levels and revision owner.
- Operational Policies: policy statement, applicability, authority, obligations, exceptions, enforcement, review and approval.
- Training Pack: role-specific learning objectives, prerequisites, task instructions, practice/competency checks, assessment, trainer/owner and refresh requirements.
- Handover Pack: approved operating model, system/service inventory, owners, access handover controls, support hours/channels, escalation, known limitations, open risks, continuity/recovery instructions, acceptance and sign-off.

## 7. Notifications and delivery evidence

Reuse the canonical notification/outbox/provider infrastructure. Record intended recipient, channel, template/version, document reference, dispatch attempt, provider message ID, provider acceptance, delivery/bounce/failure event and verified webhook signature. Provider acceptance is not delivery. Do not mark a document delivered solely because an email API returned success. WhatsApp delivery is separately dependent on approved Meta credentials and a functioning channel.

## 8. Required end-to-end acceptance

1. Unpaid/abandoned/failed checkout creates no paid engagement or entitlement.
2. Verified successful payment provisions exactly one engagement for the correct tenant, organisation, case and immutable quote.
3. Wrong amount, currency, merchant, reference or transaction status is rejected.
4. Duplicate webhook and concurrent verification are idempotent.
5. Cross-tenant checkout, case lookup, document read and download are denied.
6. Client and ADE assignments preserve separate identity domains and explicit approval authority.
7. Documents contain real assessment/evidence references and clearly label missing or unverified facts.
8. SOG, SOP, policies, RACI, registers, roadmap, training and handover outputs are valid, versioned and downloadable.
9. PDF and editable source correspond to the same content version and checksum manifest.
10. Approval/signature applies to exact immutable document version; revisions require renewed approval.
11. Delivery receipts distinguish queued, provider-accepted, delivered, bounced and failed.
12. Implementation, client acceptance, handover and case closure are auditable.
13. All durable records survive application restart and deployment boundaries, with tenant isolation proven.

## 9. Implementation sequence

A. Map existing route/service contracts and consumers; no duplicate authorities.
B. Close secure public checkout intent and payment-to-case binding using existing payment services.
C. Implement idempotent engagement provisioning and assignment through existing organisation/case/workforce authorities.
D. Implement document content model, controlled rendering and tenant-scoped artifact storage.
E. Implement versioned review, approval and signature routing.
F. Connect durable notification and provider delivery receipts.
G. Implement implementation tracking, training, handover and closure.
H. Run targeted tests once per changed contract, then the required full regression/release gates; retain logs and exact commit SHA.

## 10. Explicit non-claims

A green build is not a paid transaction. A webhook receipt is not necessarily a verified payment. A generated PDF is not an approved deliverable. A provider-accepted email is not proof of delivery. A proposed future-state workflow is not an implemented workflow. A database table or zero-row query is not proof of successful customer provisioning. Production closure requires the evidence listed above.
