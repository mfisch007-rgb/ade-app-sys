import fs from "node:fs";
import path from "node:path";
import { createPublicKey, generateKeyPairSync } from "node:crypto";

function isProductionRuntime() {
  const vercelEnvironment = String(process.env.VERCEL_ENV || "").trim().toLowerCase();
  return process.env.NODE_ENV === "production" ||
    vercelEnvironment === "production" ||
    vercelEnvironment === "preview" ||
    (process.env.VERCEL === "1" && !vercelEnvironment);
}

function assertMatchingKeyPair(publicKey, privateKey) {
  let derivedPublicKey;
  let configuredPublicKey;
  try {
    derivedPublicKey = createPublicKey(privateKey).export({ type: "spki", format: "der" });
    configuredPublicKey = createPublicKey(publicKey).export({ type: "spki", format: "der" });
  } catch {
    throw new Error("ADE session signing keys are invalid or unreadable.");
  }
  if (!derivedPublicKey.equals(configuredPublicKey)) {
    throw new Error("ADE_PUBLIC_KEY and ADE_PRIVATE_KEY do not form a matching key pair.");
  }
}

export class KeyManager {
  constructor() {
    this.keyDir = path.resolve(process.cwd(), ".keys");
    this.pubKeyPath = path.join(this.keyDir, "ade_rsa.pub");
    this.privKeyPath = path.join(this.keyDir, "ade_rsa.pem");
    this.initKeys();
  }

  static getInstance() {
    if (!global.__keyManagerInstance) {
      global.__keyManagerInstance = new KeyManager();
    }
    return global.__keyManagerInstance;
  }

  initKeys() {
    const hasPublicKey = Boolean(process.env.ADE_PUBLIC_KEY);
    const hasPrivateKey = Boolean(process.env.ADE_PRIVATE_KEY);

    // Production must use one stable, externally managed key pair on every instance.
    // A partial environment configuration is an error, never a reason to generate keys.
    if (hasPublicKey || hasPrivateKey) {
      if (!hasPublicKey || !hasPrivateKey) {
        throw new Error("ADE session signing requires both ADE_PUBLIC_KEY and ADE_PRIVATE_KEY.");
      }
      assertMatchingKeyPair(process.env.ADE_PUBLIC_KEY, process.env.ADE_PRIVATE_KEY);
      this.publicKey = process.env.ADE_PUBLIC_KEY;
      this.privateKey = process.env.ADE_PRIVATE_KEY;
      return;
    }

    if (isProductionRuntime()) {
      throw new Error("ADE session signing keys are not persistently configured. Set a matching ADE_PUBLIC_KEY and ADE_PRIVATE_KEY pair before serving authenticated requests.");
    }

    try {
      if (!fs.existsSync(this.keyDir)) {
        fs.mkdirSync(this.keyDir, { recursive: true });
      }

      if (!fs.existsSync(this.pubKeyPath) || !fs.existsSync(this.privKeyPath)) {
        const { publicKey, privateKey } = generateKeyPairSync("rsa", {
          modulusLength: 2048,
          publicKeyEncoding: { type: "spki", format: "pem" },
          privateKeyEncoding: { type: "pkcs8", format: "pem" }
        });
        fs.writeFileSync(this.pubKeyPath, publicKey, "utf8");
        fs.writeFileSync(this.privKeyPath, privateKey, { encoding: "utf8", mode: 0o600 });
      }

      const publicKey = fs.readFileSync(this.pubKeyPath, "utf8");
      const privateKey = fs.readFileSync(this.privKeyPath, "utf8");
      assertMatchingKeyPair(publicKey, privateKey);
      this.publicKey = publicKey;
      this.privateKey = privateKey;
    } catch (error) {
      // Local development retains its filesystem-first behaviour and fallback.
      const { publicKey, privateKey } = generateKeyPairSync("rsa", {
        modulusLength: 2048,
        publicKeyEncoding: { type: "spki", format: "pem" },
        privateKeyEncoding: { type: "pkcs8", format: "pem" }
      });
      this.publicKey = publicKey;
      this.privateKey = privateKey;
    }
  }

  getPublicKey() {
    return this.publicKey;
  }

  getPrivateKey() {
    return this.privateKey;
  }
}

export default KeyManager;
