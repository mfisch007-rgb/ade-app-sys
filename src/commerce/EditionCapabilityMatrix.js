/**
 * ADE EDITION CAPABILITY MATRIX
 *
 * Read-only reconciliation of the three existing authorities:
 * - EditionPolicy: canonical editions, limits and kernel capabilities.
 * - CommercialEntitlement: commercial tiers and commercial gates.
 * - CAPABILITY_PRODUCT: capability-to-product family ownership.
 *
 * It never grants access and never mutates runtime state. The generated
 * JSON/Markdown files are evidence artefacts, not authorities.
 */

import { CAPABILITY_AVAILABILITY, EDITION_LIMITS } from "../core/EditionPolicy.js";
import {
  COMMERCIAL_GATES,
  CAPABILITY_PRODUCT,
  COMMERCIAL_TIERS,
  editionToCommercialTier,
  commercialTierRank
} from "./CommercialEntitlement.js";

const EDITION_ORDER = ["DEMO", "COMMUNITY", "PILOT", "PROFESSIONAL", "ENTERPRISE", "SYSTEM"];

function editionKey(edition) {
  return String(edition || "").toLowerCase();
}

function gateForEdition(gate, edition) {
  return gate[editionToCommercialTier(edition)];
}

export function buildEditionCapabilityMatrix() {
  const editions = EDITION_ORDER.map((edition) => {
    const limits = EDITION_LIMITS[edition] || EDITION_LIMITS.COMMUNITY;
    const kernelCapabilities = Object.fromEntries(
      Object.entries(CAPABILITY_AVAILABILITY).map(([capability, meta]) => [
        capability,
        {
          available: Boolean(meta[editionKey(edition)]),
          executionMode: meta.executionMode,
          tier: meta.tier,
          description: meta.description
        }
      ])
    );
    const commercialGates = Object.fromEntries(
      Object.entries(COMMERCIAL_GATES).map(([gate, values]) => [gate, gateForEdition(values, edition)])
    );
    return {
      edition,
      commercialTier: editionToCommercialTier(edition),
      commercialRank: commercialTierRank(editionToCommercialTier(edition)),
      label: limits.label,
      limits,
      kernelCapabilities,
      commercialGates
    };
  });

  const capabilityProducts = Object.fromEntries(
    Object.entries(CAPABILITY_PRODUCT).map(([capability, product]) => [
      capability,
      {
        product,
        commercialGate: capability,
        includedIn: editions
          .filter((row) => row.commercialGates[capability] === true)
          .map((row) => row.edition)
      }
    ])
  );

  const community = editions.find((row) => row.edition === "COMMUNITY");
  const messagingIncludedEverywhere = editions.every((row) => row.commercialGates.messaging === true);

  return {
    generatedAt: new Date().toISOString(),
    sourceAuthorities: [
      "src/core/EditionPolicy.js",
      "src/commerce/CommercialEntitlement.js"
    ],
    editionOrder: [...EDITION_ORDER],
    editions,
    commercialTiers: [...COMMERCIAL_TIERS],
    capabilityProducts,
    communityMessaging: {
      capability: "messaging",
      product: "AWBULI",
      included: community?.commercialGates?.messaging === true,
      includedInEveryEdition: messagingIncludedEverywhere,
      liveDeliveryRequires: [
        "owner-supplied provider credentials",
        "provider gate ENABLED after syntactic verification",
        "genuine inbound test",
        "outbound test with provider acknowledgement",
        "session LIVE"
      ],
      note: "Community includes AWBULI messaging entitlement. Entitlement is not live connectivity."
    },
    boundaries: {
      messagingDoesNotGrantAutomation: community?.commercialGates?.automation === false,
      messagingDoesNotGrantIntegrations: community?.commercialGates?.integrations === false,
      messagingDoesNotGrantAdvancedAnalytics: community?.commercialGates?.advancedAnalytics === false
    },
    upgradeDowngrade: {
      policy: "NON_DESTRUCTIVE",
      preservedData: [
        "tenants and users",
        "organizational units",
        "cases and workflows",
        "AWBULI numbers and sessions",
        "provider gates and decision trails",
        "audit ledger and telemetry evidence"
      ],
      downgradeEffect: "Capability gates close. Existing data is retained and re-accessible after upgrade.",
      destructiveDeletion: false
    },
    frontendBackendAgreement: {
      messaging: community?.commercialGates?.messaging === true,
      note: "Commercial gate and AWBULI_MESSAGING feature default are reconciled to the same Community inclusion."
    },
    truthBoundary: "Availability is policy. Execution mode and provider gates decide what is actually live."
  };
}

export function renderEditionCapabilityMatrixMarkdown(matrix = buildEditionCapabilityMatrix()) {
  const lines = [
    "# ADE Edition Capability Matrix",
    "",
    `Generated: ${matrix.generatedAt}`,
    "",
    "| Edition | Commercial tier | Max daily cases | Concurrent streams | External integrations | Messaging | Automation | Advanced analytics |",
    "| --- | --- | ---: | ---: | --- | --- | --- | --- |"
  ];
  for (const row of matrix.editions) {
    lines.push(
      `| ${row.edition} | ${row.commercialTier} | ${row.limits.maxDailyCases} | ${row.limits.maxConcurrentStreams} | ${row.limits.externalIntegrations} | ${row.commercialGates.messaging} | ${row.commercialGates.automation} | ${row.commercialGates.advancedAnalytics} |`
    );
  }
  lines.push(
    "",
    "## Community messaging",
    "",
    `- Product: ${matrix.communityMessaging.product}`,
    `- Included: ${matrix.communityMessaging.included}`,
    `- Included in every edition: ${matrix.communityMessaging.includedInEveryEdition}`,
    "- Entitlement is not live connectivity. Live delivery requires provider credentials, an enabled provider gate, genuine inbound and outbound tests, and a LIVE session.",
    "",
    "## Upgrade and downgrade",
    "",
    `- Policy: ${matrix.upgradeDowngrade.policy}`,
    `- Downgrade effect: ${matrix.upgradeDowngrade.downgradeEffect}`,
    `- Destructive deletion: ${matrix.upgradeDowngrade.destructiveDeletion}`,
    "",
    "## Truth boundary",
    "",
    matrix.truthBoundary,
    ""
  );
  return lines.join("\n");
}

export default buildEditionCapabilityMatrix;
