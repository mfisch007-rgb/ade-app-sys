import EnterpriseKernelMaster from "../../src/kernel/EnterpriseKernelMaster.js";
import test from "node:test";
import assert from "node:assert/strict";
import { executeCapability } from "../../src/core/CapabilityExecutor.js";

test("SYSTEM_SHUTDOWN cannot execute from an L4 claim before protected recovery is configured", async () => {
  let invoked = false;
  const capability = {
    intent: "SYSTEM_SHUTDOWN",
    rbacLevel: 4,
    handler: () => { invoked = true; return { requested: true }; }
  };
  const registry = {
    getCapability: () => capability,
    publicRecord: (value) => ({ intent: value.intent, rbacLevel: value.rbacLevel })
  };

  const result = await executeCapability(registry, "SYSTEM_SHUTDOWN", {
    confirmation: "CONFIRM",
    scope: "FULL_ECOSYSTEM"
  }, 4);

  assert.equal(result.executed, false);
  assert.equal(result.reason, "SHUTDOWN_RECOVERY_NOT_CONFIGURED");
  assert.equal(invoked, false);
});

test("SYSTEM_SHUTDOWN guard also rejects elevated claims before consulting the registry", async () => {
  let registryConsulted = false;
  const registry = {
    getCapability() { registryConsulted = true; return null; }
  };
  const result = await executeCapability(registry, "system_shutdown", {}, 99);
  assert.equal(result.executed, false);
  assert.equal(result.reason, "SHUTDOWN_RECOVERY_NOT_CONFIGURED");
  assert.equal(registryConsulted, false);
});

test("direct canonical-kernel dispatch cannot bypass the protected shutdown guard", async () => {
  let registryConsulted = false;
  let handlerInvoked = false;
  const capability = { intent:"SYSTEM_SHUTDOWN", rbacLevel:4, handler:() => { handlerInvoked = true; } };
  const fakeKernel = {
    capabilityRegistry:{ getCapability(){ registryConsulted = true; return capability; } },
    guard:{ assertCapabilityAllowed(){} },
    metrics:{ intentsDispatched:0, intentsFailed:0, errors:0 }
  };
  const result = await EnterpriseKernelMaster.prototype.dispatchIntent.call(fakeKernel, "system_shutdown", { confirmation:"CONFIRM" }, 99);
  assert.equal(result.success, false);
  assert.equal(result.reason, "SHUTDOWN_RECOVERY_NOT_CONFIGURED");
  assert.equal(registryConsulted, true, "kernel reads capability RBAC before applying shutdown recovery guard");
  assert.equal(handlerInvoked, false);
});
