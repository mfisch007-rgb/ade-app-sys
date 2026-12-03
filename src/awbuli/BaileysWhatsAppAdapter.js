import fs from "node:fs/promises";
import path from "node:path";

const STATUS_MAP = Object.freeze({
  0: "FAILED",
  1: "PENDING",
  2: "SENT",
  3: "DELIVERED",
  4: "READ",
  5: "READ"
});

function fail(code, detail) {
  const error = new Error(`${code}${detail ? `: ${detail}` : ""}`);
  error.code = code;
  return error;
}

function nowIso() {
  return new Date().toISOString();
}

function digits(value) {
  return String(value ?? "").replace(/[^\d]/g, "");
}

function normalizeNumber(value) {
  let clean = digits(value);
  if (clean.startsWith("00")) clean = clean.slice(2);
  if (clean.length < 7 || clean.length > 15) throw fail("PHONE_NUMBER_INVALID", "expected 7-15 digits");
  return clean;
}

function jidNumber(jid) {
  const raw = String(jid || "");
  const number = digits(raw.split("@")[0].split(":")[0]);
  return number || null;
}

function safeSessionId(sessionId) {
  const id = String(sessionId || "");
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,119}$/.test(id)) throw fail("SESSION_ID_INVALID");
  return id;
}

function messageText(message) {
  const body = message?.message;
  if (!body) return null;
  const candidates = [
    body.conversation,
    body.extendedTextMessage?.text,
    body.imageMessage?.caption,
    body.videoMessage?.caption,
    body.documentMessage?.caption,
    body.ephemeralMessage?.message?.conversation,
    body.ephemeralMessage?.message?.extendedTextMessage?.text,
    body.viewOnceMessage?.message?.imageMessage?.caption,
    body.viewOnceMessage?.message?.videoMessage?.caption,
    body.buttonsResponseMessage?.selectedDisplayText,
    body.listResponseMessage?.title
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate;
  }
  return null;
}

function createSilentLogger() {
  const logger = {
    level: "silent",
    child: () => logger,
    trace: () => {},
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    fatal: () => {}
  };
  return logger;
}

export class BaileysWhatsAppAdapter {
  constructor({
    env = process.env,
    authRoot = null,
    socketFactory = null,
    qrEncoder = null,
    logger = null,
    pairingTimeoutMs = 25000,
    reconnectTimeoutMs = 25000,
    deps = null
  } = {}) {
    this.env = env;
    this.authRoot = authRoot || String(env.ADE_WHATSAPP_AUTH_DIR || path.join(process.cwd(), "auth", "whatsapp-sessions"));
    this.socketFactory = socketFactory;
    this.qrEncoder = qrEncoder;
    this.logger = logger || createSilentLogger();
    this.pairingTimeoutMs = Math.max(5000, Number(pairingTimeoutMs) || 25000);
    this.reconnectTimeoutMs = Math.max(5000, Number(reconnectTimeoutMs) || 25000);
    this.sessions = new Map();
    this.messageStatus = new Map();
    this.inbound = [];
    this.deps = deps;
  }

  enabled() {
    return String(this.env.ADE_WHATSAPP_MOBILE_ENABLED || "0") === "1";
  }

  configurationStatus() {
    return {
      enabled: this.enabled(),
      official: false,
      authRoot: this.authRoot,
      pairing: ["QR", "PHONE_NUMBER"],
      note: "Unofficial linked-device pairing (Baileys). Opt in with ADE_WHATSAPP_MOBILE_ENABLED=1; official Meta Cloud API is preferred for production."
    };
  }

  _authDir(sessionId) {
    return path.join(this.authRoot, safeSessionId(sessionId));
  }

  async _loadDeps() {
    if (this.deps) return this.deps;
    const qrModule = await import("qrcode");
    const baileys = await import("@whiskeysockets/baileys");
    const makeWASocket = baileys.default || baileys.makeWASocket;
    const useMultiFileAuthState = baileys.useMultiFileAuthState;
    if (typeof makeWASocket !== "function" || typeof useMultiFileAuthState !== "function") {
      throw fail("BAILEYS_UNAVAILABLE", "installed baileys package does not expose the expected API");
    }
    const qrToDataUrl = this.qrEncoder
      ? async (payload) => this.qrEncoder(payload)
      : async (payload) =>
        qrModule.default?.toDataURL
          ? qrModule.default.toDataURL(payload, { margin: 1, width: 320, errorCorrectionLevel: "M" })
          : qrModule.toDataURL(payload, { margin: 1, width: 320, errorCorrectionLevel: "M" });
    this.deps = {
      makeWASocket,
      useMultiFileAuthState,
      fetchLatestBaileysVersion: baileys.fetchLatestBaileysVersion || null,
      makeCacheableSignalKeyStore: baileys.makeCacheableSignalKeyStore || null,
      qrToDataUrl
    };
    return this.deps;
  }

  async _latestVersion(fetchLatestBaileysVersion) {
    if (typeof fetchLatestBaileysVersion !== "function") return null;
    try {
      const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 5000));
      const result = await Promise.race([fetchLatestBaileysVersion(), timeout]);
      return Array.isArray(result?.version) ? result.version : null;
    } catch {
      return null;
    }
  }

  _notify(record) {
    if (!record?.waiters?.size) return;
    for (const waiter of [...record.waiters]) {
      try {
        if (waiter.check(record)) {
          record.waiters.delete(waiter);
          clearTimeout(waiter.timer);
          waiter.resolve(record);
        }
      } catch {}
    }
  }

  _waitFor(record, check, timeoutMs, code) {
    if (check(record)) return Promise.resolve(record);
    return new Promise((resolve, reject) => {
      const waiter = {
        check,
        resolve,
        reject,
        timer: setTimeout(() => {
          record.waiters?.delete(waiter);
          reject(fail(code, "timed out waiting for WhatsApp"));
        }, timeoutMs)
      };
      record.waiters.add(waiter);
    });
  }

  _attach(record, socket) {
    const onConnection = (update) => {
      if (!update || typeof update !== "object") return;
      if (update.qr) {
        record.qr = String(update.qr);
        record.qrAt = nowIso();
      }
      if (update.connection === "open") {
        record.open = true;
        record.linked = true;
        record.number = jidNumber(socket?.user?.id) || record.number;
        record.displayName = socket?.user?.name || record.displayName;
        record.qr = null;
        record.lastError = null;
      }
      if (update.connection === "close") {
        record.open = false;
        record.lastStatus = update.lastDisconnect?.error?.output?.statusCode || null;
        record.lastError = String(
          update.lastDisconnect?.error?.message || (record.lastStatus ? `DISCONNECTED_${record.lastStatus}` : "CONNECTION_CLOSED")
        ).slice(0, 160);
        if (record.lastStatus === 401) record.linked = false;
      }
      this._notify(record);
    };

    const onMessages = (event) => {
      for (const message of Array.isArray(event?.messages) ? event.messages : []) {
        const text = messageText(message);
        if (!text) continue;
        const key = message?.key || {};
        const timestamp = Number(message?.messageTimestamp || Math.floor(Date.now() / 1000));
        const recordInbound = {
          messageId: String(key.id || ""),
          from: jidNumber(key.remoteJid),
          to: record.number,
          text,
          senderName: message?.pushName || null,
          fromMe: key.fromMe === true,
          at: new Date(timestamp * 1000).toISOString()
        };
        this.inbound.push(recordInbound);
        if (this.inbound.length > 500) this.inbound.splice(0, this.inbound.length - 500);
      }
    };

    const onUpdates = (updates) => {
      for (const update of Array.isArray(updates) ? updates : []) {
        const messageId = update?.key?.id ? String(update.key.id) : null;
        if (!messageId) continue;
        const state = STATUS_MAP[Number(update?.update?.status)];
        if (state) {
          this.messageStatus.set(messageId, { state, at: nowIso() });
          continue;
        }
        if (update?.update?.messageStubType === 1) {
          this.messageStatus.set(messageId, { state: "FAILED", at: nowIso() });
        }
      }
    };

    socket?.ev?.on?.("connection.update", onConnection);
    socket?.ev?.on?.("messages.upsert", onMessages);
    socket?.ev?.on?.("messages.update", onUpdates);
  }

  async _createSocket(sessionId, method, phoneNumber = null) {
    const deps = await this._loadDeps();
    const authDir = this._authDir(sessionId);
    await fs.mkdir(authDir, { recursive: true });
    const { state } = await deps.useMultiFileAuthState(authDir);
    const version = await this._latestVersion(deps.fetchLatestBaileysVersion);
    const keys = deps.makeCacheableSignalKeyStore
      ? deps.makeCacheableSignalKeyStore(state.keys, this.logger)
      : state.keys;
    const config = {
      auth: { creds: state.creds, keys },
      logger: this.logger,
      printQRInTerminal: false,
      syncFullHistory: false,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
      connectTimeoutMs: 20000,
      defaultQueryTimeoutMs: 20000
    };
    if (version) config.version = version;
    const socket = this.socketFactory
      ? await this.socketFactory({ sessionId, authDir, auth: config.auth, version, method, phoneNumber, logger: this.logger })
      : deps.makeWASocket(config);
    if (!socket?.ev?.on) throw fail("BAILEYS_SOCKET_INVALID");
    return { socket, authDir, deps };
  }

  async _close(sessionId) {
    const record = this.sessions.get(sessionId);
    if (!record) return;
    try {
      record.sock?.ev?.removeAllListeners?.();
    } catch {}
    try {
      if (record.open) await Promise.race([record.sock?.end?.(undefined), new Promise((r) => setTimeout(r, 2000))]);
      else record.sock?.end?.(undefined);
    } catch {}
    this.sessions.delete(sessionId);
  }

  async startPairing({ sessionId, method = "QR", phoneNumber = null } = {}) {
    if (!this.enabled()) throw fail("MOBILE_ADAPTER_DISABLED", "set ADE_WHATSAPP_MOBILE_ENABLED=1 to enable linked-device pairing");
    const id = safeSessionId(sessionId);
    await this._close(id);
    const { socket, authDir, deps } = await this._createSocket(id, method, phoneNumber);
    const record = {
      id,
      authDir,
      sock: socket,
      method,
      qr: null,
      qrAt: null,
      open: false,
      linked: false,
      number: null,
      displayName: null,
      lastError: null,
      waiters: new Set()
    };
    this.sessions.set(id, record);
    this._attach(record, socket);

    await this._waitFor(record, (current) => Boolean(current.qr) || current.open, this.pairingTimeoutMs, "PAIRING_TIMEOUT");

    if (record.open) {
      return {
        started: true,
        linked: true,
        number: record.number,
        sessionRef: id,
        deviceRef: id,
        pairingRef: id,
        expiresAt: null,
        code: null,
        qr: null
      };
    }
    if (method === "PHONE_NUMBER") {
      if (!phoneNumber) throw fail("PAIRING_PHONE_REQUIRED");
      let code;
      try {
        code = await socket.requestPairingCode(normalizeNumber(phoneNumber));
      } catch (error) {
        throw fail("PAIRING_CODE_FAILED", String(error?.message || error?.code || "requestPairingCode failed").slice(0, 160));
      }
      return {
        started: true,
        linked: false,
        code: String(code || ""),
        qr: null,
        sessionRef: id,
        deviceRef: id,
        pairingRef: id,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString()
      };
    }

    const qr = await deps.qrToDataUrl(record.qr);
    if (!qr) throw fail("PAIRING_QR_INVALID");
    return {
      started: true,
      linked: false,
      qr: String(qr).slice(0, 500000),
      code: null,
      sessionRef: id,
      deviceRef: id,
      pairingRef: id,
      expiresAt: new Date(Date.now() + 2 * 60 * 1000).toISOString()
    };
  }

  async confirmPairing({ sessionId = null } = {}) {
    return this.getSession({ sessionId });
  }

  async getSession({ sessionId = null } = {}) {
    const record = this.sessions.get(safeSessionId(sessionId));
    if (!record) return { linked: false, number: null, reason: "SESSION_NOT_STARTED" };
    if (!record.linked || !record.number) {
      return { linked: false, number: null, reason: record.lastError || "LINK_NOT_CONFIRMED" };
    }
    return {
      linked: true,
      number: record.number,
      displayName: record.displayName,
      sessionRef: record.id,
      deviceRef: record.id,
      sessionFingerprintRef: record.id
    };
  }

  async prepareInboundTest({ correlationId = null } = {}) {
    return {
      ready: true,
      instructions: `From another WhatsApp phone, send a message containing exactly ${correlationId} to the linked number.`,
      correlationId
    };
  }

  async verifyInboundTest({ correlationId = null, sessionId = null } = {}) {
    if (!correlationId) return { verified: false, reason: "CORRELATION_REQUIRED" };
    const record = this.sessions.get(safeSessionId(sessionId));
    const target = this.inbound
      .filter((row) => !row.fromMe && String(row.text || "").includes(correlationId))
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
    if (!target) return { verified: false, reason: "INBOUND_MESSAGE_NOT_OBSERVED" };
    return {
      verified: true,
      messageId: target.messageId,
      text: target.text,
      from: target.from,
      to: record?.number || target.to,
      senderName: target.senderName,
      occurredAt: target.at
    };
  }

  async sendText({ sessionId = null, to = null, text = "", correlationId = null } = {}) {
    const record = this.sessions.get(safeSessionId(sessionId));
    if (!record?.open || !record.sock) throw fail("SESSION_NOT_CONNECTED", "linked-device socket is not open");
    const recipient = normalizeNumber(to);
    const body = String(text || "").trim();
    if (!body) throw fail("MESSAGE_REQUIRED");
    let result;
    try {
      result = await record.sock.sendMessage(`${recipient}@s.whatsapp.net`, { text: body });
    } catch (error) {
      throw fail("PROVIDER_SEND_FAILED", String(error?.message || error?.code || "sendMessage failed").slice(0, 160));
    }
    const providerMessageId = result?.key?.id ? String(result.key.id) : null;
    if (!providerMessageId) throw fail("PROVIDER_ID_MISSING");
    const status = this.messageStatus.get(providerMessageId);
    return {
      providerMessageId,
      correlationId: correlationId || null,
      ack: status ? { state: status.state, at: status.at } : { state: "SENT", at: nowIso() },
      delivery: status ? { state: status.state, at: status.at } : null
    };
  }

  async deliveryStatus({ providerMessageId = null } = {}) {
    const status = this.messageStatus.get(String(providerMessageId || ""));
    return status ? { state: status.state, at: status.at } : { state: null, at: null };
  }

  async reconnect({ sessionId = null } = {}) {
    const id = safeSessionId(sessionId);
    const existing = this.sessions.get(id);
    if (existing?.open && existing.number) {
      return { linked: true, number: existing.number, sessionRef: id, deviceRef: id };
    }
    await this._close(id);
    let created;
    try {
      created = await this._createSocket(id, "RECONNECT");
    } catch (error) {
      throw fail("RECONNECT_FAILED", String(error?.message || error?.code || "socket restore failed").slice(0, 160));
    }
    const record = {
      id,
      authDir: created.authDir,
      sock: created.socket,
      method: "RECONNECT",
      qr: null,
      qrAt: null,
      open: false,
      linked: false,
      number: null,
      displayName: null,
      lastError: null,
      waiters: new Set()
    };
    this.sessions.set(id, record);
    this._attach(record, created.socket);
    await this._waitFor(record, (current) => current.open, this.reconnectTimeoutMs, "RECONNECT_TIMEOUT");
    return {
      linked: true,
      number: record.number,
      displayName: record.displayName,
      sessionRef: id,
      deviceRef: id
    };
  }

  async disconnect({ sessionId = null, revokeLocalAuth = true } = {}) {
    const id = safeSessionId(sessionId);
    const record = this.sessions.get(id);
    if (record?.sock) {
      try {
        await Promise.race([
          record.sock.logout?.(),
          new Promise((_, reject) => setTimeout(() => reject(new Error("logout timeout")), 8000))
        ]);
      } catch {
        try {
          record.sock.end?.(undefined);
        } catch {}
      }
    }
    await this._close(id);
    if (revokeLocalAuth) {
      const dir = this._authDir(id);
      try {
        await fs.rm(dir, { recursive: true, force: true });
      } catch {}
    }
    return { disconnected: true };
  }

  async health({ sessionId = null } = {}) {
    const record = this.sessions.get(safeSessionId(sessionId));
    if (!record) return { state: "DISCONNECTED", linked: false, checkedAt: nowIso(), error: "SESSION_NOT_STARTED" };
    if (record.open && record.number) {
      return { state: "CONNECTED", linked: true, number: record.number, checkedAt: nowIso(), error: null };
    }
    return {
      state: record.lastError ? "ERROR" : "DISCONNECTED",
      linked: false,
      checkedAt: nowIso(),
      error: record.lastError || null
    };
  }

  async shutdown() {
    for (const id of [...this.sessions.keys()]) {
      try {
        await this._close(id);
      } catch {}
    }
  }
}

export function createBaileysWhatsAppAdapter(options = {}) {
  return new BaileysWhatsAppAdapter(options);
}

export default BaileysWhatsAppAdapter;
