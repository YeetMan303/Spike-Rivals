// Spikeline Volleyball: online play on a normal website (not inside claude.ai).
// Phones talk through a free public MQTT broker over a secure WebSocket, so it works on any network
// (home Wi-Fi, mobile data, school or work Wi-Fi), unlike direct phone-to-phone links that NATs often block.
// It offers the same small room interface the game uses from claude.ai's room, so main.js barely changes:
//   ns.join(name, { hub }) -> room with presence(patch), peers(), onPeers(fn, onErr), onConnection(fn), leave()
// Each page sends its whole presence (latest wins) to one topic per room; everyone in the room sees it.
// A page that goes quiet for EXPIRE ms is treated as gone. Messages are public: never put secrets in them.
// Tried in order; everyone in a room normally lands on the first one. The first uses the normal https port,
// so it also gets through strict Wi-Fi that blocks other ports.
const BROKERS = [
  { url: 'wss://public.cloud.shiftr.io', user: 'public', pass: 'public' },
  { url: 'wss://broker.emqx.io:8084/mqtt' },
  { url: 'wss://broker.hivemq.com:8884/mqtt' },
];
const LIMIT = 4096;
const SEND_MS = 50;       // at most 20 presence messages a second per page
const BEAT_MS = 1000;     // resend presence at least this often
const EXPIRE_MS = 12000;  // a page silent this long has left (phones pause pages in the background)
const err = (code, message) => Object.assign(new Error(message || code), { code });
const enc = new TextEncoder(), dec = new TextDecoder();

// ---- tiny MQTT 3.1.1 client (QoS 0 only) -------------------------------------------------------
function remLen(n) { const out = []; do { let b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 128; out.push(b); } while (n > 0); return out; }
function str(s) { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; }
function packet(type, body) { return new Uint8Array([type, ...remLen(body.length), ...body]); }

class Mqtt {
  constructor(b, clientId, timeout) { this.url = b.url; this.user = b.user; this.pass = b.pass; this.clientId = clientId; this.timeout = timeout; this.onMessage = null; this.onClose = null; this.buf = new Uint8Array(0); this.pid = 1; }
  connect() {
    return new Promise((res, rej) => {
      let ws;
      try { ws = new WebSocket(this.url, ['mqtt']); } catch { rej(err('unavailable')); return; }
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      let done = false;
      const to = setTimeout(() => { if (!done) { done = true; try { ws.close(); } catch { /* ignore */ } rej(err('unavailable')); } }, this.timeout);
      ws.onopen = () => {
        // CONNECT: clean session, keep alive 30 s
        const flags = 0x02 | (this.user ? 0x80 : 0) | (this.pass ? 0x40 : 0);
        const body = [...str('MQTT'), 4, flags, 0, 30, ...str(this.clientId), ...(this.user ? str(this.user) : []), ...(this.pass ? str(this.pass) : [])];
        ws.send(packet(0x10, body));
      };
      ws.onmessage = (ev) => {
        const d = new Uint8Array(ev.data);
        const b = new Uint8Array(this.buf.length + d.length); b.set(this.buf); b.set(d, this.buf.length); this.buf = b;
        this._drain((type, body) => {
          if (type === 0x20) { // CONNACK
            if (done) return;
            done = true; clearTimeout(to);
            if (body[1] === 0) { this.ping = setInterval(() => this._send(new Uint8Array([0xc0, 0])), 20000); res(this); }
            else { try { ws.close(); } catch { /* ignore */ } rej(err('unavailable')); }
          } else if ((type & 0xf0) === 0x30) { // PUBLISH (QoS 0)
            const tl = (body[0] << 8) | body[1];
            const topic = dec.decode(body.subarray(2, 2 + tl));
            const qos = (type >> 1) & 3;
            const payload = body.subarray(2 + tl + (qos ? 2 : 0));
            if (this.onMessage) this.onMessage(topic, payload);
          }
        });
      };
      ws.onerror = () => { if (!done) { done = true; clearTimeout(to); rej(err('unavailable')); } };
      ws.onclose = () => { clearInterval(this.ping); if (!done) { done = true; clearTimeout(to); rej(err('unavailable')); return; } if (this.onClose) this.onClose(); };
    });
  }
  _drain(fn) {
    for (;;) {
      const b = this.buf; if (b.length < 2) return;
      let mul = 1, len = 0, i = 1, byte;
      do { if (i >= b.length) return; byte = b[i++]; len += (byte & 127) * mul; mul *= 128; } while (byte & 128);
      if (b.length < i + len) return;
      const type = b[0], body = b.subarray(i, i + len);
      this.buf = b.slice(i + len);
      try { fn(type, body); } catch (e) { console.error(e); }
    }
  }
  _send(p) { try { if (this.ws && this.ws.readyState === 1) this.ws.send(p); } catch { /* ignore */ } }
  subscribe(topic) { const id = this.pid++; this._send(packet(0x82, [id >> 8, id & 255, ...str(topic), 0])); }
  publish(topic, text) { this._send(packet(0x30, [...str(topic), ...enc.encode(text)])); }
  close() { clearInterval(this.ping); this.onClose = null; this._send(new Uint8Array([0xe0, 0])); try { this.ws.close(); } catch { /* ignore */ } }
}

// ---- the room ------------------------------------------------------------------------------
export function createRelayRoomNamespace(opts = {}) {
  return {
    kind: 'relay',
    async join(name, jo = {}) {
      const r = new RelayRoom(name, opts);
      await r.connect(!!jo.hub);
      return r;
    },
  };
}

class RelayRoom {
  constructor(name, opts) {
    this.name = String(name).toLowerCase().replace(/[^a-z0-9-]/g, '');
    this.topic = 'spikeline-vb/v1/' + this.name;
    this.brokers = opts.brokers || BROKERS;
    this.timeout = opts.timeout ?? 8000;
    this.waitHost = opts.waitHost ?? 6000;
    this.myId = 'p' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    this.me = {}; this.meAt = Date.now(); this.map = new Map(); this.snap = [];
    this.peerFns = new Set(); this.errFns = new Set(); this.connFns = new Set();
    this.connected = false; this.closed = false; this.lastPost = 0; this.timer = null;
  }

  async _open() {
    let lastErr = null;
    for (const b of (this.broker ? [this.broker] : this.brokers)) {
      try {
        const m = new Mqtt(typeof b === 'string' ? { url: b } : b, 'sl-' + this.myId + '-' + Math.random().toString(36).slice(2, 6), this.timeout);
        await m.connect();
        this.broker = b; this.url = typeof b === 'string' ? b : b.url; this.mq = m;
        m.onMessage = (t, p) => this._recv(p);
        m.onClose = () => this._dropped();
        m.subscribe(this.topic);
        return;
      } catch (e) { lastErr = e; }
    }
    throw err('unavailable', 'Could not reach the online server. Check your internet and try again.');
    void lastErr;
  }

  async connect(asHub) {
    await this._open();
    this._send({ hello: 1 });
    this.beat = setInterval(() => { this._post(); this._sweep(); }, BEAT_MS);
    if (asHub) {
      // someone else already hosting this code?
      await new Promise((r) => setTimeout(r, 1200));
      if ([...this.map.values()].some((v) => v.presence && v.presence.host === 1)) { this.leave(); throw err('code_taken', 'That code is already in use. Tap Host a game again for a new code.'); }
    } else {
      const t0 = Date.now();
      while (!this.closed && Date.now() - t0 < this.waitHost) {
        if ([...this.map.values()].some((v) => v.presence && v.presence.host === 1)) break;
        await new Promise((r) => setTimeout(r, 150));
      }
      if (![...this.map.values()].some((v) => v.presence && v.presence.host === 1)) {
        this.leave();
        throw err('no_host', 'Nobody is hosting that code right now. Check the code, and keep the host\'s game open on the lobby screen.');
      }
    }
    this._setConn(true);
    this._rebuild();
    if (typeof addEventListener === 'function') addEventListener('pagehide', this._onHide = () => this.leave());
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this._onVis = () => { if (!document.hidden) this._post(); });
  }

  // the socket dropped (phone slept, network switched): reconnect to the same broker and carry on
  async _dropped() {
    if (this.closed || this.reconnecting) return;
    this.reconnecting = true; this._setConn(false);
    for (let i = 0; i < 20 && !this.closed; i++) {
      try { await this._open(); this.reconnecting = false; this._setConn(true); this._send({ hello: 1 }); this._post(); return; }
      catch { await new Promise((r) => setTimeout(r, Math.min(5000, 500 * (i + 1)))); }
    }
    this.reconnecting = false;
    if (!this.closed) this._lost('upstream_error');
  }

  _send(obj) { if (this.mq) this.mq.publish(this.topic, JSON.stringify({ f: this.myId, ...obj })); }
  _post() { if (this.closed) return; this.lastPost = Date.now(); this.dirty = false; this._send({ p: this.me }); }

  _recv(payload) {
    let m; try { m = JSON.parse(dec.decode(payload)); } catch { return; }
    if (!m || typeof m !== 'object' || typeof m.f !== 'string' || m.f === this.myId) return;
    if (m.bye) { if (this.map.delete(m.f)) this._rebuild(); return; }
    if (m.hello) { this._post(); if (!this.map.has(m.f)) return; }
    if (m.p && typeof m.p === 'object') {
      this.map.set(m.f, { presence: m.p, at: Date.now() });
      this._rebuild();
    }
  }

  _sweep() {
    const now = Date.now(); let ch = false;
    for (const [k, v] of this.map) if (now - v.at > EXPIRE_MS) { this.map.delete(k); ch = true; }
    if (ch) this._rebuild();
  }

  _rebuild() {
    const list = [{ peer: this.myId, sameTab: true, isMe: true, kind: 'viewer', guest: false, presence: this.me, updatedAt: this.meAt }];
    for (const [peer, v] of this.map) list.push({ peer, sameTab: false, isMe: false, kind: 'viewer', guest: false, presence: v.presence, updatedAt: v.at });
    this.snap = list;
    if (this.pending) return;
    this.pending = true;
    setTimeout(() => {
      this.pending = false;
      const ch = { peers: this.snap, joined: [], left: [], updated: [] };
      for (const f of this.peerFns) { try { f(ch); } catch (e) { console.error(e); } }
    }, 0);
  }

  _setConn(c) { this.connected = c; for (const f of this.connFns) { try { f(c); } catch (e) { console.error(e); } } }
  _lost(code) { this._setConn(false); const e = err(code, 'Lost the connection.'); for (const f of this.errFns) { try { f(e); } catch (x) { console.error(x); } } }

  // ---- the room interface the game uses
  async presence(patch) {
    const next = { ...this.me };
    for (const k in patch) { if (patch[k] === null) delete next[k]; else if (patch[k] !== undefined) next[k] = patch[k]; }
    if (enc.encode(JSON.stringify(next)).length > LIMIT) throw err('invalid_argument', 'presence too big');
    this.me = next; this.meAt = Date.now(); this._rebuild();
    this.dirty = true;
    const wait = SEND_MS - (Date.now() - this.lastPost);
    if (wait <= 0) this._post();
    else if (!this.timer) this.timer = setTimeout(() => { this.timer = null; if (this.dirty) this._post(); }, wait);
  }
  peers() { return this.snap; }
  onPeers(fn, onErr) {
    this.peerFns.add(fn); if (onErr) this.errFns.add(onErr);
    setTimeout(() => { try { fn({ peers: this.snap, joined: this.snap, left: [], updated: [] }); } catch (e) { console.error(e); } }, 0);
    return () => { this.peerFns.delete(fn); if (onErr) this.errFns.delete(onErr); };
  }
  onConnection(fn) { this.connFns.add(fn); setTimeout(() => fn(this.connected), 0); return () => this.connFns.delete(fn); }
  async leave() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer); clearInterval(this.beat);
    if (this._onHide && typeof removeEventListener === 'function') removeEventListener('pagehide', this._onHide);
    if (this._onVis && typeof document !== 'undefined') document.removeEventListener('visibilitychange', this._onVis);
    try { this._send({ bye: 1 }); } catch { /* ignore */ }
    const mq = this.mq; this.mq = null;
    setTimeout(() => { try { mq?.close(); } catch { /* ignore */ } }, 100);
    this.map.clear(); this.connected = false;
  }
}
