import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildEditionCapabilityMatrix,
  renderEditionCapabilityMatrixMarkdown
} from "../src/commerce/EditionCapabilityMatrix.js";
import { EditionPolicy } from "../src/core/EditionPolicy.js";
import CommercialEntitlement from "../src/commerce/CommercialEntitlement.js";
import { RuntimeConfigStore } from "../src/admin/RuntimeConfigStore.js";

test("edition matrix reconciles Community messaging without granting paid gates", () => {
  const matrix = buildEditionCapabilityMatrix();
  assert.deepEqual(matrix.editionOrder, ["DEMO", "COMMUNITY", "PILOT", "PROFESSIONAL", "ENTERPRISE", "SYSTEM"]);
  assert.equal(matrix.editions.length, 6);
  const community = matrix.editions.find((row) => row.edition === "COMMUNITY");
  assert.equal(community.commercialTier, "COMMUNITY");
  assert.equal(community.commercialGates.messaging, true);
  assert.equal(community.commercialGates.automation, false);
  assert.equal(community.commercialGates.integrations, false);
  assert.equal(community.commercialGates.advancedAnalytics, false);
  assert.equal(matrix.communityMessaging.included, true);
  assert.equal(matrix.communityMessaging.includedInEveryEdition, true);
  assert.equal(matrix.capabilityProducts.messaging.product, "AWBULI");
  assert.deepEqual(matrix.capabilityProducts.messaging.includedIn, matrix.editionOrder);
  assert.equal(matrix.boundaries.messagingDoesNotGrantAutomation, true);
  assert.equal(matrix.boundaries.messagingDoesNotGrantIntegrations, true);
  assert.equal(matrix.upgradeDowngrade.policy, "NON_DESTRUCTIVE");
  assert.equal(matrix.upgradeDowngrade.destructiveDeletion, false);
  assert.equal(matrix.frontendBackendAgreement.messaging, true);
});

test("edition matrix markdown is evidence, not a live claim", () => {
  const markdown = renderEditionCapabilityMatrixMarkdown(buildEditionCapabilityMatrix());
  assert.match(markdown, /COMMUNITY/);
  assert.match(markdown, /AWBULI/);
  assert.match(markdown, /Entitlement is not live connectivity/);
  assert.match(markdown, /Destructive deletion: false/);
});

test("edition upgrades and downgrades preserve tenant data while gates follow policy", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ade-edition-"));
  try {
    const store = new RuntimeConfigStore(path.join(dir, "admin.json"));
    const preserved = {
      cases: [{ id: "CASE-1", tenantScope: "tenant-a" }],
      whatsappSessions: {
        "WAS-1": { id: "WAS-1", tenantScope: "tenant-a", state: "LIVE" }
      },
      providerGates: {
        "tenant-a::AWBULI_WHATSAPP": {
          providerId: "AWBULI_WHATSAPP",
          tenantScope: "tenant-a",
          state: "ENABLED"
        }
      },
      accessAdministration: {
        grants: [{ id: "ACE-1", accountId: "operator-1", tier: "PAID" }],
        history: [{ id: "ACE-H1", action: "GRANTED" }]
      }
    };
    for (const [section, value] of Object.entries(preserved)) {
      store.writeSection(section, value);
    }

    const expected = {
      COMMUNITY: { tier: "COMMUNITY", automation: false, advancedAnalytics: false },
      PILOT: { tier: "TRIAL", automation: true, advancedAnalytics: false },
      PROFESSIONAL: { tier: "PAID", automation: true, advancedAnalytics: true },
      ENTERPRISE: { tier: "ENTERPRISE", automation: true, advancedAnalytics: true }
    };
    const sequence = ["COMMUNITY", "PILOT", "PROFESSIONAL", "ENTERPRISE", "PROFESSIONAL", "COMMUNITY"];

    for (const edition of sequence) {
      const lens = new CommercialEntitlement({ editionPolicy: new EditionPolicy(edition) });
      const snapshot = lens.snapshot({ tenantScope: "tenant-a" });
      assert.equal(snapshot.edition, edition);
      assert.equal(snapshot.commercialTier, expected[edition].tier);
      assert.equal(snapshot.gates.messaging, true);
      assert.equal(snapshot.gates.automation, expected[edition].automation);
      assert.equal(snapshot.gates.advancedAnalytics, expected[edition].advancedAnalytics);

      const row = buildEditionCapabilityMatrix().editions.find((item) => item.edition === edition);
      assert.equal(row.commercialGates.messaging, snapshot.gates.messaging);
      assert.equal(row.commercialGates.automation, snapshot.gates.automation);
      assert.equal(row.commercialGates.advancedAnalytics, snapshot.gates.advancedAnalytics);

      for (const [section, value] of Object.entries(preserved)) {
        assert.deepEqual(store.readSection(section), value, `${section} survived ${edition}`);
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
