// 온라인 대전 (P2P): 방장의 브라우저가 방(Room)을 돌리고, 참가자는 WebRTC로 방장에게 직접 접속한다.
// 서로를 찾아 연결해 주는 일(시그널링)만 PeerJS 무료 공용 서버를 쓰고, 게임 데이터는 브라우저끼리 주고받는다.
// 그래서 GitHub Pages처럼 파일만 올려 둔 곳에서도 온라인 대전이 된다.
import { Room, RoomError, newRoomCode, CODE_RE } from './room.js';

const PEER_PREFIX = 'pixel-catan-v1-';
const HOST_KEY = 'pixel-catan-host-v1';
const HOST_SAVE_MAX_AGE = 3 * 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT = 10000;
const PING_EVERY = 4000;
const SILENT_LIMIT = 13000;
// 연결 서버(시그널링)가 이 시간 안에 답하지 않으면 실패로 본다. 응답 없이 멈춰 있으면 '참가하기'가 끝없이 돌았다.
const SIGNAL_TIMEOUT = 10000;

const peerId = (code) => PEER_PREFIX + code;
// 기본은 PeerJS 무료 공용 서버. 직접 운영하는 PeerJS 서버를 쓰려면 페이지에서
// window.CATAN_PEER_SERVER = { host, port, path, secure } 를 먼저 정해 둔다 (테스트에서도 쓴다).
const peerOptions = () => ({ debug: 0, ...(globalThis.CATAN_PEER_SERVER || {}) });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export class NetError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

export function p2pSupported() {
  return typeof window !== 'undefined' && typeof window.RTCPeerConnection === 'function';
}

// PeerJS는 온라인 기능을 처음 쓸 때만 불러온다
let peerLib = null;
function loadPeerLib() {
  if (window.Peer) return Promise.resolve(window.Peer);
  if (!peerLib) {
    peerLib = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = new URL('./vendor/peerjs.min.js', import.meta.url).href;
      s.onload = () => (window.Peer ? resolve(window.Peer) : reject(new NetError('온라인 기능을 불러오지 못했습니다.')));
      s.onerror = () => {
        peerLib = null;
        reject(new NetError('온라인 기능을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.'));
      };
      document.head.append(s);
    });
  }
  return peerLib;
}

function peerErrorMessage(err) {
  switch (err?.type) {
    case 'server-timeout':
    case 'disconnected':
      return '연결 서버가 응답하지 않습니다. 잠시 후 다시 시도하거나 와이파이·모바일 데이터를 바꿔 보세요.';
    case 'peer-unavailable':
      return '방을 찾을 수 없습니다. 방 코드를 확인하거나, 방장이 게임 화면을 열어 두었는지 확인해 주세요.';
    case 'browser-incompatible':
      return '이 브라우저는 온라인 대전(WebRTC)을 지원하지 않습니다. 크롬·사파리·삼성 인터넷을 사용해 주세요.';
    case 'network':
    case 'server-error':
    case 'socket-error':
    case 'socket-closed':
      return '연결 서버에 접속할 수 없습니다. 인터넷 연결을 확인해 주세요.';
    default:
      return err?.message || '연결에 실패했습니다.';
  }
}

// 새 Peer를 열고 시그널링 서버에 등록될 때까지 기다린다. 서버가 답이 없으면 SIGNAL_TIMEOUT 뒤 실패.
function openPeer(Peer, id) {
  return new Promise((resolve, reject) => {
    const peer = new Peer(id, peerOptions());
    const timer = setTimeout(() => onError({ type: 'server-timeout' }), SIGNAL_TIMEOUT);
    function onError(err) {
      clearTimeout(timer);
      peer.off('open', onOpen);
      peer.off('error', onError);
      peer.destroy();
      reject(err);
    }
    function onOpen() {
      clearTimeout(timer);
      peer.off('error', onError);
      resolve(peer);
    }
    peer.once('open', onOpen);
    peer.once('error', onError);
  });
}

// 시그널링 연결이 끊긴 Peer를 다시 붙인다 (이미 열린 데이터 연결은 그대로 둔다)
function reconnectPeer(peer) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done({ type: 'server-timeout' }), SIGNAL_TIMEOUT);
    function done(err) {
      clearTimeout(timer);
      peer.off('open', onOpen);
      peer.off('error', onError);
      if (err) reject(err);
      else resolve(peer);
    }
    const onOpen = () => done();
    const onError = (err) => done(err);
    peer.once('open', onOpen);
    peer.once('error', onError);
    peer.reconnect();
  });
}

// 참가자 Peer id는 직접 만든다: 공용 서버에 id를 따로 받아 오는 요청(응답 없이 멈추기도 함)을 건너뛴다
function guestPeerId() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(12));
  return PEER_PREFIX + 'g-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- 방장 ----------
function loadHostSave() {
  try {
    const data = JSON.parse(localStorage.getItem(HOST_KEY) || 'null');
    if (!data?.code || !data?.token || !data?.room) return null;
    if (Date.now() - (data.room.touched || 0) > HOST_SAVE_MAX_AGE) return null;
    return data;
  } catch {
    return null;
  }
}

function writeHostSave(data) {
  try {
    if (data) localStorage.setItem(HOST_KEY, JSON.stringify(data));
    else localStorage.removeItem(HOST_KEY);
  } catch {
    // 저장소를 못 쓰면 새로고침 때 방이 복구되지 않을 뿐이다
  }
}

// 방장 브라우저에서 방을 돌리고 참가자 연결을 받는다. 한 탭에 하나만.
class Host {
  static current = null;

  constructor(room, token) {
    this.room = room;
    this.token = token;
    this.peer = null;
    this.conns = new Set();
    this.closed = false;
    this.saveTimer = null;
    this.wakeLock = null;
    room.onPersist = () => this.persist();
  }

  // 같은 방 코드로 시그널링 서버에 등록한다. 새로고침 직후에는 이전 등록이 잠시 남아 있을 수 있어 다시 시도한다.
  async open({ waitForId = false } = {}) {
    const Peer = await loadPeerLib();
    for (let tries = 0; ; tries++) {
      try {
        this.peer = await openPeer(Peer, peerId(this.room.code));
        break;
      } catch (err) {
        if (err?.type === 'unavailable-id' && waitForId && tries < 10) {
          await wait(1500);
          continue;
        }
        throw err;
      }
    }
    this.peer.on('connection', (conn) => this.accept(conn));
    // 시그널링 연결만 끊긴 것: 이미 연결된 참가자는 그대로, 새 참가를 받으려면 다시 등록
    this.peer.on('disconnected', () => {
      if (!this.closed && !this.peer.destroyed) setTimeout(() => !this.closed && this.peer.reconnect(), 1000);
    });
    this.peer.on('error', (err) => console.warn('[방장] 연결 오류', err?.type || err));
    this.pinger = setInterval(() => this.sweep(), PING_EVERY);
    this.keepAwake();
  }

  accept(conn) {
    const link = { conn, unsubscribe: null, seen: Date.now() };
    this.conns.add(link);
    const reply = (msg) => {
      if (conn.open) conn.send(msg);
    };
    conn.on('data', (msg) => {
      link.seen = Date.now();
      if (!msg || typeof msg !== 'object') return;
      try {
        this.handle(link, msg, reply);
      } catch (err) {
        const status = err instanceof RoomError ? err.status : 500;
        const message = err instanceof RoomError ? err.message : '방장 브라우저에서 오류가 발생했습니다.';
        if (msg.id !== undefined) reply({ t: 'res', id: msg.id, error: message, status });
        else reply({ t: 'error', error: message, status });
        if (!(err instanceof RoomError)) console.error(err);
      }
    });
    const drop = () => {
      if (!this.conns.has(link)) return;
      this.conns.delete(link);
      link.unsubscribe?.();
      link.unsubscribe = null;
    };
    conn.on('close', drop);
    conn.on('error', drop);
    link.drop = drop;
  }

  handle(link, msg, reply) {
    const room = this.room;
    if (room.closed && msg.t !== 'ping') throw new RoomError('방장이 방을 닫았습니다.', 404);
    switch (msg.t) {
      case 'ping':
        reply({ t: 'pong' });
        return;
      case 'join': {
        const { token, seat } = room.join(msg.name);
        reply({ t: 'res', id: msg.id, data: { code: room.code, token, seat } });
        return;
      }
      case 'hello':
        link.unsubscribe?.();
        link.unsubscribe = room.subscribe(String(msg.token || ''), (view) => reply({ t: 'view', view }));
        return;
      case 'act':
        room.act(msg.token, msg.action);
        reply({ t: 'res', id: msg.id, data: room.view(room.seatOf(msg.token)) });
        return;
      case 'chat':
        room.say(msg.token, msg.text);
        reply({ t: 'res', id: msg.id, data: room.view(room.seatOf(msg.token)) });
        return;
      case 'cheer':
        room.cheer(msg.token, msg.hex);
        reply({ t: 'res', id: msg.id, data: room.view(room.seatOf(msg.token)) });
        return;
      case 'lobby': {
        room.lobby(msg.token, String(msg.op || ''), msg.data || {});
        const seat = room.seats.findIndex((s) => s.token === msg.token);
        reply({ t: 'res', id: msg.id, data: seat < 0 ? { removed: true } : room.view(seat) });
        return;
      }
      default:
        throw new RoomError('알 수 없는 요청입니다.');
    }
  }

  // 응답이 없는 연결은 끊긴 것으로 본다 (WebRTC는 상대가 사라져도 늦게 알려 줄 때가 있다)
  sweep() {
    const now = Date.now();
    for (const link of [...this.conns]) {
      if (now - link.seen > SILENT_LIMIT) {
        link.drop();
        link.conn.close();
      }
    }
  }

  persist() {
    if (this.closed || this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.flush(), 300);
  }

  flush() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (this.closed) return;
    writeHostSave(this.room.closed ? null : { code: this.room.code, token: this.token, room: this.room.toJSON() });
  }

  // 방장 화면이 꺼지면 게임이 멈추므로, 지원하는 기기에서는 화면을 켜 둔다
  async keepAwake() {
    if (this.closed || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
    try {
      this.wakeLock = await navigator.wakeLock.request('screen');
    } catch {
      this.wakeLock = null;
    }
  }

  close() {
    this.closed = true;
    clearTimeout(this.saveTimer);
    clearInterval(this.pinger);
    clearTimeout(this.room.aiTimer);
    this.room.aiTimer = null;
    for (const link of this.conns) link.conn.close();
    this.conns.clear();
    this.peer?.destroy();
    this.wakeLock?.release().catch(() => {});
    writeHostSave(null);
    if (Host.current === this) Host.current = null;
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') Host.current?.keepAwake();
    else Host.current?.flush();
  });
  window.addEventListener('pagehide', () => Host.current?.flush());
}

// ---------- 참가자 연결 ----------
// 참가자 쪽 Peer 하나를 탭 안에서 같이 쓴다
let clientPeer = null;
let clientPeerOpening = null;
async function getClientPeer() {
  if (clientPeer && !clientPeer.destroyed) {
    if (!clientPeer.disconnected) return clientPeer;
    try {
      return await reconnectPeer(clientPeer);
    } catch (err) {
      console.warn('[참가자] 연결 서버 재접속 실패', err?.type || err);
      // 다시 붙지 못하면 새 Peer를 연다. 열려 있는 데이터 연결은 그대로 살아 있다.
      clientPeer = null;
    }
  }
  if (!clientPeerOpening) {
    clientPeerOpening = (async () => {
      const Peer = await loadPeerLib();
      let lastErr;
      // 공용 서버가 가끔 답이 없으므로 한 번 더 시도한다
      for (let tries = 0; tries < 2; tries++) {
        try {
          const peer = await openPeer(Peer, guestPeerId());
          peer.on('error', (err) => console.warn('[참가자] 연결 오류', err?.type || err));
          return peer;
        } catch (err) {
          lastErr = err;
          if (err?.type !== 'server-timeout' && err?.type !== 'network' && err?.type !== 'socket-error' && err?.type !== 'unavailable-id') break;
        }
      }
      throw new NetError(peerErrorMessage(lastErr));
    })().finally(() => {
      clientPeerOpening = null;
    });
  }
  clientPeer = await clientPeerOpening;
  return clientPeer;
}

// 방장에게 데이터 연결을 연다. 실패하면 PeerJS 오류 종류를 담아 던진다.
async function connectTo(code, onStep) {
  onStep?.('server');
  const peer = await getClientPeer();
  onStep?.('host');
  return new Promise((resolve, reject) => {
    const conn = peer.connect(peerId(code), { reliable: true, serialization: 'json' });
    if (!conn) {
      reject({ type: 'disconnected' });
      return;
    }
    const timer = setTimeout(() => fail({ type: 'timeout', message: '방장에게 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.' }), 15000);
    function fail(err) {
      clearTimeout(timer);
      peer.off('error', onPeerError);
      conn.close();
      reject(err);
    }
    // 방이 없으면 연결이 아니라 Peer 쪽 오류로 알려 준다
    const onPeerError = (err) => {
      if (err?.type === 'peer-unavailable' && String(err.message || '').includes(peerId(code))) fail(err);
    };
    peer.on('error', onPeerError);
    conn.once('open', () => {
      clearTimeout(timer);
      peer.off('error', onPeerError);
      resolve(conn);
    });
    conn.once('error', (err) => fail(err));
  });
}

// 연결 위에서 요청을 보내고 같은 id의 응답을 기다린다
class Link {
  constructor(conn, { onView, onError, onClose }) {
    this.conn = conn;
    this.pending = new Map();
    this.nextId = 1;
    this.seen = Date.now();
    this.closed = false;
    conn.on('data', (msg) => {
      this.seen = Date.now();
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'view') onView?.(msg.view);
      else if (msg.t === 'error') onError?.(msg);
      else if (msg.t === 'res') {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new NetError(msg.error, msg.status));
        else p.resolve(msg.data);
      }
    });
    const closed = () => {
      if (this.closed) return;
      this.closed = true;
      clearInterval(this.pinger);
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new NetError('방장과 연결이 끊겼습니다. 다시 연결하는 중이에요.'));
      }
      this.pending.clear();
      onClose?.();
    };
    conn.on('close', closed);
    conn.on('error', closed);
    this.pinger = setInterval(() => {
      if (Date.now() - this.seen > SILENT_LIMIT) {
        conn.close();
        closed();
        return;
      }
      if (conn.open) conn.send({ t: 'ping' });
    }, PING_EVERY);
  }

  send(msg) {
    if (this.closed || !this.conn.open) throw new NetError('방장과 연결이 끊겼습니다. 다시 연결하는 중이에요.');
    this.conn.send(msg);
  }

  request(msg) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new NetError('방장의 응답이 없습니다. 잠시 후 다시 시도해 주세요.'));
      }, REQUEST_TIMEOUT);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.send({ ...msg, id });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  close() {
    this.closed = true;
    clearInterval(this.pinger);
    this.conn.close();
  }
}

// ---------- 공개 API ----------
// 새 방을 만들고 이 브라우저가 방장이 된다
export async function createRoom(name) {
  if (!p2pSupported()) throw new NetError(peerErrorMessage({ type: 'browser-incompatible' }));
  Host.current?.close();
  for (let tries = 0; tries < 5; tries++) {
    const room = new Room(newRoomCode());
    const host = new Host(room, null);
    try {
      await host.open();
    } catch (err) {
      host.close();
      if (err?.type === 'unavailable-id') continue; // 같은 코드를 다른 곳에서 쓰는 중
      throw new NetError(peerErrorMessage(err));
    }
    const { token, seat } = room.join(name);
    host.token = token;
    Host.current = host;
    host.flush();
    return { code: room.code, token, seat };
  }
  throw new NetError('방을 만들지 못했습니다. 잠시 후 다시 시도해 주세요.');
}

// 다른 사람이 연 방에 자리를 받는다
// onStep(단계): 'server' 연결 서버 접속 → 'host' 방장 찾기 → 'seat' 자리 받기
export async function joinRoom(code, name, onStep) {
  const c = String(code || '').toUpperCase();
  if (!CODE_RE.test(c)) throw new NetError('방 코드 4글자를 입력해 주세요.');
  if (!p2pSupported()) throw new NetError(peerErrorMessage({ type: 'browser-incompatible' }));
  let conn;
  try {
    conn = await connectTo(c, onStep);
  } catch (err) {
    throw err instanceof NetError ? err : new NetError(peerErrorMessage(err));
  }
  onStep?.('seat');
  const link = new Link(conn, {});
  try {
    return await link.request({ t: 'join', name });
  } finally {
    link.close();
  }
}

// 이 브라우저가 방장인 방을 끝낸다 (게임이 끝났거나 방을 닫을 때)
export function stopHosting(code) {
  const host = Host.current;
  if (host && (!code || host.room.code === code)) {
    Host.current = null;
    writeHostSave(null);
    // 참가자들에게 방이 닫혔다고 알린 뒤 잠시 후 연결을 끊는다
    host.room.closed = true;
    host.room.changed({ persist: false });
    setTimeout(() => host.close(), 500);
  }
  const saved = loadHostSave();
  if (saved && (!code || saved.code === code)) writeHostSave(null);
}

// 방 하나에 대한 접속. 방장이면 자기 브라우저의 방에 바로 붙고, 참가자면 방장에게 P2P로 붙는다.
export class OnlineSession {
  constructor(code, token, { onView, onStatus }) {
    this.code = code;
    this.token = token;
    this.onView = onView;
    this.onStatus = onStatus;
    this.version = -1;
    this.epoch = null;
    this.closed = true;
    this.room = null;
    this.unsubscribe = null;
    this.link = null;
    this.everConnected = false;
    this.retryTimer = null;
  }

  get isHost() {
    return !!this.room;
  }

  connect() {
    this.close();
    this.closed = false;
    const host = Host.current;
    if (host && host.room.code === this.code && host.token === this.token) {
      this.attachLocal(host.room);
      return;
    }
    const saved = loadHostSave();
    if (saved && saved.code === this.code && saved.token === this.token) {
      this.reopenHost(saved);
      return;
    }
    this.connectRemote();
  }

  // 새로고침 뒤 방장: 저장해 둔 방을 다시 열고 같은 코드로 등록한다
  async reopenHost(saved) {
    this.onStatus('reconnecting');
    let room;
    try {
      room = Room.fromJSON(saved.room);
    } catch {
      writeHostSave(null);
      this.onStatus('gone', '저장된 방을 불러오지 못했습니다.');
      return;
    }
    const host = new Host(room, saved.token);
    try {
      await host.open({ waitForId: true });
    } catch (err) {
      host.close();
      if (this.closed) return;
      // 연결 서버에 못 붙으면 잠시 뒤 다시 시도 (저장한 방은 그대로 둔다)
      writeHostSave(saved);
      this.onStatus('reconnecting');
      this.retryTimer = setTimeout(() => !this.closed && this.reopenHost(saved), 4000);
      console.warn('[방장] 방을 다시 열지 못함', err?.type || err);
      return;
    }
    if (this.closed) {
      host.close();
      writeHostSave(saved);
      return;
    }
    Host.current?.close();
    Host.current = host;
    this.attachLocal(room);
  }

  attachLocal(room) {
    this.room = room;
    try {
      this.unsubscribe = room.subscribe(this.token, (view) => this.accept(view));
    } catch (err) {
      this.onStatus('gone', err.message);
      return;
    }
    this.onStatus('online');
  }

  async connectRemote() {
    if (this.closed) return;
    let conn;
    try {
      conn = await connectTo(this.code);
    } catch (err) {
      if (this.closed) return;
      // 처음부터 방이 없으면 그만두고, 하던 게임이면 방장이 돌아올 때까지 다시 시도한다
      if (err?.type === 'peer-unavailable' && !this.everConnected) {
        this.onStatus('gone', peerErrorMessage(err));
        return;
      }
      this.onStatus('reconnecting');
      this.retryTimer = setTimeout(() => this.connectRemote(), 3000);
      return;
    }
    if (this.closed) {
      conn.close();
      return;
    }
    this.link = new Link(conn, {
      onView: (view) => {
        this.everConnected = true;
        this.onStatus('online');
        this.accept(view);
      },
      onError: (msg) => {
        if (msg.status === 403 || msg.status === 404) {
          this.close();
          this.onStatus('gone', msg.error);
        }
      },
      onClose: () => {
        if (this.closed) return;
        this.link = null;
        this.onStatus('reconnecting');
        this.retryTimer = setTimeout(() => this.connectRemote(), 1500);
      },
    });
    try {
      this.link.send({ t: 'hello', token: this.token });
    } catch {
      // onClose가 다시 연결한다
    }
  }

  accept(view) {
    // 방장이 방을 다시 열면 epoch가 바뀐다
    if (view.epoch !== undefined && view.epoch !== this.epoch) {
      this.epoch = view.epoch;
      this.version = -1;
    }
    if (view.version !== undefined && view.version < this.version) return;
    if (view.version !== undefined) this.version = view.version;
    this.onView(view);
  }

  async request(kind, body) {
    let data;
    if (this.room) {
      try {
        if (kind === 'act') {
          this.room.act(this.token, body.action);
          data = this.room.view(this.room.seatOf(this.token));
        } else if (kind === 'chat') {
          this.room.say(this.token, body.text);
          data = this.room.view(this.room.seatOf(this.token));
        } else if (kind === 'cheer') {
          this.room.cheer(this.token, body.hex);
          data = this.room.view(this.room.seatOf(this.token));
        } else {
          this.room.lobby(this.token, body.op, body.data);
          const seat = this.room.seats.findIndex((s) => s.token === this.token);
          data = seat < 0 ? { removed: true } : this.room.view(seat);
        }
      } catch (err) {
        if (err instanceof RoomError) throw new NetError(err.message, err.status);
        throw err;
      }
    } else {
      if (!this.link) throw new NetError('방장과 연결하는 중이에요. 잠시 후 다시 시도해 주세요.');
      data = await this.link.request({ t: kind, token: this.token, ...body });
    }
    if (data && !data.removed) this.accept(data);
    return data;
  }

  act(action) {
    return this.request('act', { action });
  }

  lobby(op, data = {}) {
    return this.request('lobby', { op, data });
  }

  say(text) {
    return this.request('chat', { text });
  }

  // 도둑 추천: 지형 하나에 따봉
  cheer(hex) {
    return this.request('cheer', { hex });
  }

  close() {
    this.closed = true;
    clearTimeout(this.retryTimer);
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.room = null;
    this.link?.close();
    this.link = null;
  }
}
