// Spikeline Volleyball: online play on a normal website (not inside claude.ai), over WebRTC with PeerJS.
// It offers the same small room interface the game uses from claude.ai's room, so main.js doesn't change:
//   ns.join(name, { hub })  -> room with presence(patch), peers(), onPeers(fn, onErr), onConnection(fn), leave()
// Star layout: the host claims the PeerJS id 'spikeline-<room>' and is the hub. Guests connect to it.
// The hub keeps everyone's presence and passes it on, so every page sees every other page's presence.
// PeerJS's free public broker introduces the phones; its STUN/TURN servers help them reach each other.
const LIB = new URL('../../lib/peerjs.min.js', import.meta.url).href; // PeerJS 1.5.4, MIT, lib/PEERJS-LICENSE.txt
const LIMIT = 4096;
const err = (code, message) => Object.assign(new Error(message || code), { code });
const byteLen = (s) => (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : s.length);

let libPromise = null;
export function loadPeerLib() {
  if (globalThis.Peer) return Promise.resolve(globalThis.Peer);
  return (libPromise ||= new Promise((res, rej) => {
    if (typeof document === 'undefined') { rej(err('unavailable', 'No browser here.')); return; }
    const s = document.createElement('script'); s.src = LIB; s.async = true;
    s.onload = () => (globalThis.Peer ? res(globalThis.Peer) : rej(err('unavailable', 'The online library did not load.')));
    s.onerror = () => { libPromise = null; rej(err('unavailable', 'The online library did not load.')); };
    document.head.append(s);
  }));
}
export const hubId = (name) => 'spikeline-' + String(name).toLowerCase().replace(/[^a-z0-9-]/g, '');

/** opts: { Peer (class, for tests), timeout } */
export function createPeerRoomNamespace(opts = {}) {
  return {
    kind: 'peer',
    async join(name, jo = {}) {
      const Peer = opts.Peer || await loadPeerLib();
      const r = new PeerRoom(Peer, name, opts.timeout ?? 12000);
      await r.connect(!!jo.hub);
      return r;
    },
  };
}

class PeerRoom {
  constructor(Peer, name, timeout) {
    this.Peer = Peer; this.name = name; this.timeout = timeout;
    this.me = {}; this.meAt = Date.now(); this.map = new Map(); this.conns = new Map();
    this.up = null; this.peer = null; this.hub = false; this.myId = 'me-' + Math.random().toString(36).slice(2, 10);
    this.peerFns = new Set(); this.errFns = new Set(); this.connFns = new Set(); this.connected = false;
    this.lastPost = 0; this.timer = null; this.dirty = false; this.closed = false;
    this.snap = [];
  }

  async connect(asHub) {
    if (asHub) {
      const ok = await this._open(hubId(this.name));
      if (!ok) throw err('code_taken', 'That code is already in use. Try again for a new code.');
      this.hub = true; this.myId = 'hub';
    } else {
      const ok = await this._open(undefined);
      if (!ok) throw err('unavailable', 'Could not reach the online server.');
      this.myId = this.peer.id;
      await new Promise((res, rej) => {
        const c = this.peer.connect(hubId(this.name), { serialization: 'json', reliable: true });
        const to = setTimeout(() => rej(err('no_host', 'Nobody is hosting that code right now.')), this.timeout);
        c.on('open', () => { clearTimeout(to); this.up = c; this._wire(c, 'hub'); this._post(); res(); });
        c.on('error', () => { clearTimeout(to); rej(err('no_host', 'Nobody is hosting that code right now.')); });
        this.peer.on('error', (e) => { if (e?.type === 'peer-unavailable') { clearTimeout(to); rej(err('no_host', 'Nobody is hosting that code right now.')); } });
      }).catch((e) => { this.leave(); throw e; });
    }
    this._setConn(true);
    this._rebuild();
    if (typeof addEventListener === 'function') addEventListener('pagehide', this._onHide = () => this.leave());
  }

  // Opens a PeerJS peer. Resolves true when open, false if the id is taken; throws if the broker can't be reached.
  _open(id) {
    return new Promise((res, rej) => {
      let p;
      try { p = id ? new this.Peer(id, { debug: 0 }) : new this.Peer({ debug: 0 }); } catch { rej(err('unavailable', 'Could not reach the online server.')); return; }
      const to = setTimeout(() => { try { p.destroy(); } catch { /* ignore */ } rej(err('unavailable', 'Could not reach the online server.')); }, this.timeout);
      p.on('open', () => { clearTimeout(to); this.peer = p; this._listen(p); res(true); });
      p.on('error', (e) => {
        if (this.peer === p) { this._peerError(e); return; }
        clearTimeout(to); try { p.destroy(); } catch { /* ignore */ }
        if (e?.type === 'unavailable-id') res(false); else rej(err('unavailable', 'Could not reach the online server.'));
      });
    });
  }

  _listen(p) {
    p.on('connection', (c) => { // only the hub gets these
      if (!this.hub) { try { c.close(); } catch { /* ignore */ } return; }
      c.on('open', () => {
        this.conns.set(c.peer, c); this._wire(c, c.peer);
        this._sendTo(c, { from: 'hub', p: this.me });
        for (const [id, v] of this.map) if (id !== c.peer) this._sendTo(c, { from: id, p: v.presence });
      });
    });
    p.on('disconnected', () => { if (!this.closed) { try { p.reconnect(); } catch { /* ignore */ } } }); // lost the broker; open links keep working
  }

  _peerError(e) {
    if (e?.type === 'peer-unavailable') return;
    if (!this.hub && !this.up?.open) this._lost(e?.type || 'peer_error');
  }

  _wire(c, who) {
    c.on('data', (m) => this._recv(m, who));
    const gone = () => {
      if (this.closed) return;
      if (this.hub) {
        this.conns.delete(who);
        if (this.map.delete(who)) { this._rebuild(); for (const o of this.conns.values()) this._sendTo(o, { bye: who }); }
      } else { this.map.clear(); this._rebuild(); this._lost('host_gone'); }
    };
    c.on('close', gone); c.on('error', gone);
  }

  _recv(m, who) {
    if (!m || typeof m !== 'object') return;
    if (this.hub) { // from a guest: keep its presence and pass it on
      if (m.bye) { try { this.conns.get(who)?.close(); } catch { /* ignore */ } return; }
      if (!m.p || typeof m.p !== 'object') return;
      this.map.set(who, { presence: m.p, at: Date.now() });
      for (const [id, o] of this.conns) if (id !== who) this._sendTo(o, { from: who, p: m.p });
      this._rebuild();
    } else { // from the hub: someone's presence, or someone left
      if (m.bye) { if (this.map.delete(m.bye)) this._rebuild(); return; }
      if (!m.from || !m.p || typeof m.p !== 'object' || m.from === this.myId) return;
      this.map.set(m.from, { presence: m.p, at: Date.now() });
      this._rebuild();
    }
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
  _lost(code) {
    this._setConn(false);
    const e = err(code, code === 'host_gone' ? 'The host left.' : 'Lost the connection.');
    for (const f of this.errFns) { try { f(e); } catch (x) { console.error(x); } }
  }

  _sendTo(c, m) { try { if (c.open) c.send(m); } catch { /* ignore */ } }
  _post() {
    this.dirty = false; this.lastPost = Date.now();
    if (this.hub) for (const c of this.conns.values()) this._sendTo(c, { from: 'hub', p: this.me });
    else if (this.up) this._sendTo(this.up, { p: this.me });
  }

  // ---- the room interface the game uses
  async presence(patch) {
    const next = { ...this.me };
    for (const k in patch) { if (patch[k] === null) delete next[k]; else if (patch[k] !== undefined) next[k] = patch[k]; }
    if (byteLen(JSON.stringify(next)) > LIMIT) throw err('invalid_argument', 'presence too big');
    this.me = next; this.meAt = Date.now(); this._rebuild();
    this.dirty = true;
    const wait = 33 - (Date.now() - this.lastPost); // about 30 updates a second, like the claude.ai room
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
    clearTimeout(this.timer);
    if (this._onHide && typeof removeEventListener === 'function') removeEventListener('pagehide', this._onHide);
    try { if (this.up) this._sendTo(this.up, { bye: 1 }); } catch { /* ignore */ }
    for (const c of this.conns.values()) { try { c.close(); } catch { /* ignore */ } }
    try { this.up?.close(); } catch { /* ignore */ }
    try { this.peer?.destroy(); } catch { /* ignore */ }
    this.conns.clear(); this.map.clear(); this.up = null; this.peer = null;
    this.connected = false;
  }
}
