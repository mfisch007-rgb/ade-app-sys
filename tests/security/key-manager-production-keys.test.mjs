import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import KeyManager from "../../src/security/KeyManager.js";

function withEnvironment(values, callback) {
  const previous = {};
  for (const key of ["NODE_ENV", "VERCEL", "VERCEL_ENV", "ADE_PUBLIC_KEY", "ADE_PRIVATE_KEY"]) {
    previous[key] = process.env[key];
    delete process.env[key];
  }
  Object.assign(process.env, values);
  try {
    return callback();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function pair() {
  return crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" }
  });
}

test("KeyManager refuses production startup without persistent environment keys", () => {
  withEnvironment({ NODE_ENV: "production", VERCEL: "1" }, () => {
    assert.throws(
      () => new KeyManager(),
      /not persistently configured/
    );
  });
});

test("KeyManager rejects a partial production key configuration", () => {
  const keys = pair();
  withEnvironment({ VERCEL: "1", ADE_PUBLIC_KEY: keys.publicKey }, () => {
    assert.throws(() => new KeyManager(), /requires both/);
  });
});

test("KeyManager rejects public and private keys that do not match", () => {
  const first = pair();
  const second = pair();
  withEnvironment({
    NODE_ENV: "production",
    ADE_PUBLIC_KEY: first.publicKey,
    ADE_PRIVATE_KEY: second.privateKey
  }, () => {
    assert.throws(() => new KeyManager(), /do not form a matching key pair/);
  });
});

test("KeyManager accepts a matching externally managed production key pair unchanged", () => {
  const keys = pair();
  withEnvironment({
    NODE_ENV: "production",
    ADE_PUBLIC_KEY: keys.publicKey,
    ADE_PRIVATE_KEY: keys.privateKey
  }, () => {
    const manager = new KeyManager();
    assert.equal(manager.getPublicKey(), keys.publicKey);
    assert.equal(manager.getPrivateKey(), keys.privateKey);
  });
});

test("KeyManager retains filesystem key generation for local development", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ade-key-manager-"));
  const originalDirectory = process.cwd();
  try {
    process.chdir(directory);
    withEnvironment({ NODE_ENV: "development", VERCEL: "1", VERCEL_ENV: "development" }, () => {
      const first = new KeyManager();
      const second = new KeyManager();
      assert.equal(first.getPublicKey(), second.getPublicKey());
      assert.equal(first.getPrivateKey(), second.getPrivateKey());
      assert.ok(fs.existsSync(path.join(directory, ".keys", "ade_rsa.pub")));
      assert.ok(fs.existsSync(path.join(directory, ".keys", "ade_rsa.pem")));
    });
  } finally {
    process.chdir(originalDirectory);
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
