/**
 * ADE POCKET OPTION ADAPTER — Binary broker market data via WebSocket
 * and browser automation for web terminal access.
 *
 * Supports: candles, quotes, symbols, account (if authenticated).
 * Execution: PAPER only unless official API verified.
 */

import { MarketDataAdapter } from "../MarketDataAdapter.js";
import { openWebSocket } from "./WebSocketTransport.js";

export class PocketOptionAdapter extends MarketDataAdapter {
  constructor(config = {}) {
    super({
      providerId: "pocket-option",
      providerName: "Pocket Option",
      providerKind: "BINARY_BROKER",
      config: {
        POCKET_OPTION_API_URL: config.POCKET_OPTION_API_URL || process.env.POCKET_OPTION_API_URL,
        POCKET_OPTION_SSID: config.POCKET_OPTION_SSID || process.env.POCKET_OPTION_SSID,
        POCKET_OPTION_DEMO_SSID: config.POCKET_OPTION_DEMO_SSID || process.env.POCKET_OPTION_DEMO_SSID,
        POCKET_OPTION_WS_URL: config.POCKET_OPTION_WS_URL || "wss://api.po.market/socket.io/?EIO=4&transport=websocket",
        ...config
      }
    });
    this.capabilities = {
      data: ["CANDLES", "QUOTES", "SYMBOLS", "TICKS"],
      execution: ["PAPER", "SANDBOX"],
      timeframes: ["M1", "M5", "M15", "M30", "H1"],
      symbols: [],
      authMethods: ["SSID", "BROWSER_SESSION"]
    };
    this._ws = null;
    this._ssid = null;
    this._authConfirmed = false;
    this._candleBuffer = new Map();
    this._quoteBuffer = new Map();
  }

  async _doConnect() {
    const creds = this.loadCredentials();
    this._ssid = creds.POCKET_OPTION_SSID || creds.POCKET_OPTION_DEMO_SSID;

    if (this._ssid) {
      const wsOk = await this._connectWebSocket(this._ssid);
      if (wsOk) {
        await this._loadSymbolsViaWS();
        return { authenticated: this._authConfirmed === true };
      }
    }

    // Browser/session extraction is intentionally disabled. Only operator-supplied
    // credentials may be used; ADE does not harvest browser sessions or bypass provider controls.

    // Public symbols only
    await this._loadSymbols();
    return { authenticated: false };
  }

  async _connectWebSocket(ssid) {
    const socket = await openWebSocket(this.config.POCKET_OPTION_WS_URL);
    if (!socket) {
      this.state.lastError = "WEBSOCKET_TRANSPORT_UNAVAILABLE";
      return false;
    }
    this._ws = socket;
    this._authConfirmed = false;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        resolve(ok === true && socket.readyState === 1);
      };

      socket.on("open", () => {
        // Authenticate with SSID
        socket.send(JSON.stringify(["auth", { ssid }]));
      });

      socket.on("message", (data) => {
        try {
          this._onWSMessage(JSON.parse(data));
        } catch {}
      });

      socket.on("error", () => finish(false));
      socket.on("close", () => { this.state.connection = "DISCONNECTED"; });

      const startedAt = Date.now();
      const poll = setInterval(() => {
        if (this._authConfirmed) {
          clearInterval(poll);
          finish(true);
        } else if (Date.now() - startedAt >= 8000) {
          clearInterval(poll);
          finish(socket.readyState === 1);
        }
      }, 200);

      setTimeout(() => {
        clearInterval(poll);
        finish(socket.readyState === 1);
      }, 10000);
    });
  }

  _onWSMessage(msg) {
    if (!Array.isArray(msg)) return;
    const [event, payload] = msg;

    if (event === "candle" || event === "candles") {
      this._handleCandlePayload(payload);
    } else if (event === "quote" || event === "quotes") {
      this._handleQuotePayload(payload);
    } else if (event === "symbols" || event === "assets") {
      this.capabilities.symbols = (payload || []).map(s => String(s.name || s.symbol || s).toUpperCase()).filter(Boolean);
    } else if (event === "profile" || event === "balance") {
      this._authConfirmed = true;
      this.config._accountInfo = payload;
    } else if (event === "auth" || event === "success" || event === "authorized") {
      this._authConfirmed = true;
    }
  }

  _handleCandlePayload(payload) {
    const candles = Array.isArray(payload) ? payload : [payload];
    for (const c of candles) {
      const key = `${c.symbol || c.asset}|${c.timeframe || c.period}`;
      const buf = this._candleBuffer.get(key) || [];
      buf.push(c);
      if (buf.length > 500) buf.shift();
      this._candleBuffer.set(key, buf);
    }
    this.state.lastDataAt = new Date().toISOString();
    this.state.recordsReceived += candles.length;
    this._setDataState("DATA_FLOWING");
    this._publish("MARKET_DATA_RECEIVED", { providerId: this.providerId, type: "CANDLES", count: candles.length });
  }

  _handleQuotePayload(payload) {
    const quotes = Array.isArray(payload) ? payload : [payload];
    for (const quote of quotes) {
      const symbol = String(quote?.symbol || quote?.asset || "").trim().toUpperCase();
      const bid = Number(quote?.bid ?? quote?.price ?? quote?.value);
      const ask = Number(quote?.ask ?? quote?.price ?? quote?.value);
      if (!symbol || !Number.isFinite(bid) || !Number.isFinite(ask)) continue;
      this._quoteBuffer.set(symbol, { symbol, bid, ask, spread: Math.abs(ask - bid), timestamp: quote?.time ?? quote?.timestamp ?? Date.now(), source: "POCKET_OPTION_WEBSOCKET" });
    }
    if (this._quoteBuffer.size) {
      this.state.lastDataAt = new Date().toISOString();
      this.state.recordsReceived += quotes.length;
      this._setDataState("DATA_FLOWING");
    }
    this._publish("MARKET_DATA_RECEIVED", { providerId: this.providerId, type: "QUOTES", count: quotes.length });
  }

  async _loadSymbolsViaWS() {
    if (this._ws && this._ws.readyState === 1) {
      this._ws.send(JSON.stringify(["getAssets", {}]));
      // Response handled in _onWSMessage
    }
  }

  async _loadSymbols() {
    // Known Pocket Option symbols as fallback
    this.capabilities.symbols = [
      "EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCAD", "NZDUSD", "USDCHF",
      "EURGBP", "EURJPY", "GBPJPY", "AUDJPY", "CADJPY", "CHFJPY",
      "XAUUSD", "XAGUSD", "BTCUSD", "ETHUSD", "LTCUSD", "XRPUSD",
      "US30", "US100", "US500", "GER30", "UK100", "JPN225"
    ];
  }

  async _doDisconnect() {
    if (this._ws) { this._ws.close(); this._ws = null; }
    await this.closeBrowserContext();
  }

  async _doFetchCandles(symbol, timeframe, limit) {
    const key = `${symbol}|${timeframe}`;
    const buf = this._candleBuffer.get(key) || [];

    if (buf.length) {
      return buf.slice(-limit).map(c => ({
        timestamp: c.time * 1000 || c.timestamp,
        open: c.open, high: c.high, low: c.low, close: c.close,
        volume: c.volume || c.tick_volume
      }));
    }

    // Request via WS
    if (this._ws && this._ws.readyState === 1) {
      this._ws.send(JSON.stringify(["getCandles", { asset: symbol, period: this._tfToSeconds(timeframe), count: limit }]));
      // Wait briefly for response
      await new Promise(r => setTimeout(r, 1000));
      const updated = this._candleBuffer.get(key) || [];
      if (updated.length) return updated.slice(-limit);
    }

    const error = new Error("POCKET_OPTION_CANDLES_UNAVAILABLE: no provider candle records were received. Synthetic prices are disabled.");
    error.code = "POCKET_OPTION_CANDLES_UNAVAILABLE";
    throw error;
  }

  _tfToSeconds(tf) { const m = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600 }; return m[tf] || 60; }

  async _doFetchQuotes(symbols) {
    if (this._ws && this._ws.readyState === 1) {
      this._ws.send(JSON.stringify(["subscribeQuotes", { assets: symbols }]));
      await new Promise(r => setTimeout(r, 500));
    }
    const quotes = symbols.map((symbol) => this._quoteBuffer.get(String(symbol).toUpperCase())).filter(Boolean);
    if (!quotes.length) {
      const error = new Error("POCKET_OPTION_QUOTES_UNAVAILABLE: no provider quote records were received. Synthetic prices are disabled.");
      error.code = "POCKET_OPTION_QUOTES_UNAVAILABLE";
      throw error;
    }
    return quotes;
  }

  liveEligibility() {
    const configuredSsid = this._ssid || this.config?.POCKET_OPTION_SSID || this.config?.POCKET_OPTION_DEMO_SSID || process.env.POCKET_OPTION_SSID || process.env.POCKET_OPTION_DEMO_SSID;
    return {
      eligible: false,
      mode: "LIVE_BLOCKED",
      venue: this.providerId,
      reason: configuredSsid
        ? "A session credential is present, but an authorized official live-order API and verified execution handshake are not implemented. Data connectivity alone cannot authorize execution."
        : "No operator-supplied provider session is configured; live execution is unavailable."
    };
  }

  async executeOrder(order) {
    const elig = this.liveEligibility();
    if (!elig.eligible) {
      return { success: false, mode: "PAPER", reason: elig.reason, order };
    }
    // Fail-closed truthfulness: this adapter transmits no order directly.
    // A VERIFIED venue, entitlement, and explicit per-order human approval via
    // the canonical flow are all required before any live transmission.
    return { success: false, mode: "LIVE_IF_APPROVED", executed: false, order, reason: "No live order transmitted by the adapter. Requires VERIFIED venue, entitlement, and explicit human approval per order." };
  }


  _tfMs(tf) { const m = { M1: 60000, M5: 300000, M15: 900000, M30: 1800000, H1: 3600000 }; return m[tf] || 60000; }
}

export default PocketOptionAdapter;