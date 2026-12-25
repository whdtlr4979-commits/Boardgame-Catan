// 온라인 방: 대기실, 방장 권한 게임 진행, 플레이어 간 교역 제안, AI 진행, 비밀 정보 가리기
// P2P 모드에서는 방장의 브라우저가 이 방을 돌리고, 다른 플레이어에게는 각자 볼 수 있는 화면만 보낸다.
import { Game, RuleError, handTotal, resumeClock, tickClock, playTime } from './game.js';
import { PLAYER_COLORS } from './constants.js';
import { chooseAction, respondToTrade } from './ai.js';
import { RESOURCES } from './constants.js';
import { secureRandom } from './random.js';

export class RoomError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const MIN_PLAYERS = 3;
const MAX_PLAYERS = 6;
const AI_NAMES = ['컴퓨터 A', '컴퓨터 B', '컴퓨터 C', '컴퓨터 D'];
export const CODE_RE = /^[A-Z]{4}$/;
const SAVE_FORMAT = 1;
// 채팅: 방에 최근 메시지만 남기고, 한 사람이 너무 빨리 보내지 못하게 한다
export const CHAT_KEEP = 50;
export const CHAT_MAX_LEN = 120;
const CHAT_GAP_MS = 400;
// 도둑 추천(따봉): 저장하지 않는 잠깐 보이는 신호. 최근 것만 보내고, 너무 빠른 연타만 막는다
const CHEER_KEEP = 30;
const CHEER_SHOW_MS = 5000;
const CHEER_GAP_MS = 100;

// 브라우저와 Node 모두에서 쓰는 무작위 값
const randomHex = (bytes) => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');

export function newRoomCode() {
  const n = globalThis.crypto.getRandomValues(new Uint32Array(4));
  return Array.from(n, (v) => CODE_CHARS[v % CODE_CHARS.length]).join('');
}

// 클라이언트가 직접 보낼 수 있는 엔진 행동
const CLIENT_ACTIONS = new Set([
  'rollOrder', 'placeSettlement', 'placeRoad', 'rollDice', 'discard', 'moveRobber', 'buildRoad', 'buildSettlement',
  'buildCity', 'buyDevCard', 'playDev', 'bankTrade', 'endRoadBuilding', 'endTurn', 'endSpecialBuild',
]);

function cleanName(name, fallback) {
  const n = String(name ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 10);
  return n || fallback;
}

function cleanCards(cards) {
  const out = {};
  for (const r of RESOURCES) {
    const n = Number(cards?.[r] ?? 0);
    if (!Number.isInteger(n) || n < 0 || n > 19) throw new RoomError('카드 수가 올바르지 않습니다.');
    out[r] = n;
  }
  return out;
}

export class Room {
  constructor(code, { aiDelay = 700, autoAI = true, rng = secureRandom } = {}) {
    this.code = code;
    this.seats = []; // { name, isAI, token, connections }
    this.game = null;
    this.trade = null;
    this.version = 0;
    this.listeners = new Set();
    this.aiDelay = aiDelay;
    this.autoAI = autoAI;
    this.rng = rng;
    this.aiTimer = null;
    this.touched = Date.now();
    // 방장이 방을 다시 열면 바뀌는 값. 참가자는 이 값이 바뀌면 버전 비교를 새로 시작한다.
    this.epoch = randomHex(4);
    this.onPersist = null;
    this.chat = []; // { id, seat, name, text, at }
    this.chatSeq = 0;
    this.cheers = []; // { id, seat, hex, at } 도둑 추천 (저장하지 않음)
    this.cheerSeq = 0;
  }

  // ---------- 저장/복원 ----------
  toJSON() {
    return {
      format: SAVE_FORMAT,
      code: this.code,
      seats: this.seats.map(({ name, isAI, token, color }) => ({ name, isAI, token, color })),
      state: this.game ? this.game.state : null,
      trade: this.trade,
      version: this.version,
      closed: !!this.closed,
      touched: this.touched,
      chat: this.chat,
      chatSeq: this.chatSeq,
    };
  }

  static fromJSON(data, opts = {}) {
    if (data?.format !== SAVE_FORMAT) throw new Error('알 수 없는 저장 형식입니다.');
    const room = new Room(data.code, opts);
    room.seats = data.seats.map((s, i) => ({ name: s.name, isAI: s.isAI, token: s.token, connections: 0, color: s.color ?? i }));
    room.game = data.state ? new Game(data.state, room.rng) : null;
    // 방장이 방을 다시 열면 닫혀 있던 동안은 빼고 이어서 잰다
    if (room.game) resumeClock(room.game.state);
    room.trade = data.trade ?? null;
    if (room.trade) for (const [i, r] of Object.entries(room.trade.responses)) if (r === 'cannot') room.trade.responses[i] = 'decline';
    room.version = data.version ?? 0;
    room.closed = !!data.closed;
    room.touched = data.touched ?? Date.now();
    room.chat = Array.isArray(data.chat) ? data.chat.slice(-CHAT_KEEP) : [];
    room.chatSeq = data.chatSeq ?? room.chat.at(-1)?.id ?? 0;
    return room;
  }

  get started() {
    return this.game !== null;
  }

  newToken() {
    return randomHex(16);
  }

  // ---------- 대기실 ----------
  join(name) {
    if (this.started) throw new RoomError('이미 시작한 게임입니다.', 409);
    if (this.seats.length >= MAX_PLAYERS) throw new RoomError('방이 가득 찼습니다.', 409);
    const token = this.newToken();
    this.seats.push({ name: cleanName(name, `플레이어 ${this.seats.length + 1}`), isAI: false, token, connections: 0, color: this.freeColor() });
    this.changed();
    return { token, seat: this.seats.length - 1 };
  }

  seatOf(token) {
    const i = this.seats.findIndex((s) => s.token && s.token === token);
    if (i < 0) throw new RoomError('이 방의 참가자가 아닙니다.', 403);
    return i;
  }

  requireHost(token) {
    const i = this.seatOf(token);
    if (i !== 0) throw new RoomError('방장만 할 수 있습니다.', 403);
    return i;
  }

  // 아직 아무도 쓰지 않는 첫 색
  freeColor() {
    const used = new Set(this.seats.map((s) => s.color));
    return PLAYER_COLORS.findIndex((_, i) => !used.has(i));
  }

  // 대기실에서 자기 말 색 고르기 (다른 사람이 쓰는 색은 안 된다)
  setColor(token, color) {
    const seat = this.seatOf(token);
    if (this.started) throw new RoomError('이미 시작한 게임입니다.', 409);
    const c = Number(color);
    if (!Number.isInteger(c) || c < 0 || c >= PLAYER_COLORS.length) throw new RoomError('없는 색입니다.');
    if (this.seats.some((s, i) => i !== seat && s.color === c)) throw new RoomError('다른 사람이 고른 색입니다.');
    this.seats[seat].color = c;
    this.changed();
    return null;
  }

  lobby(token, op, data = {}) {
    if (op === 'leave') return this.leave(token);
    if (op === 'color') return this.setColor(token, data.color);
    this.requireHost(token);
    if (op === 'takeover') return this.takeover(data.seat);
    if (op === 'rematch') return this.rematch();
    if (this.started) throw new RoomError('이미 시작한 게임입니다.', 409);
    if (op === 'addAI') {
      if (this.seats.length >= MAX_PLAYERS) throw new RoomError('방이 가득 찼습니다.');
      const used = new Set(this.seats.map((s) => s.name));
      const name = AI_NAMES.find((n) => !used.has(n)) ?? `컴퓨터 ${this.seats.length + 1}`;
      this.seats.push({ name, isAI: true, token: null, connections: 0, color: this.freeColor() });
    } else if (op === 'remove') {
      const i = Number(data.seat);
      if (!Number.isInteger(i) || i <= 0 || i >= this.seats.length) throw new RoomError('내보낼 수 없는 자리입니다.');
      this.seats.splice(i, 1);
    } else if (op === 'start') {
      if (this.seats.length < MIN_PLAYERS) throw new RoomError(`${MIN_PLAYERS}명 이상이어야 시작할 수 있습니다. 컴퓨터를 추가해 보세요.`);
      this.game = Game.create({
        players: this.seats.map((s, i) => ({ name: s.name, isAI: s.isAI, color: s.color ?? i })),
        rng: this.rng,
      });
      resumeClock(this.game.state);
      this.game.log('온라인 게임을 시작합니다!');
    } else {
      throw new RoomError('알 수 없는 요청입니다.');
    }
    this.changed();
    return null;
  }

  leave(token) {
    const i = this.seatOf(token);
    if (!this.started) {
      if (i === 0) {
        // 방장이 나가면 대기실을 닫는다
        this.seats = [];
        this.closed = true;
      } else {
        this.seats.splice(i, 1);
      }
      this.changed();
    }
    return null;
  }

  // 게임이 끝나면 같은 방(같은 코드·자리·색·채팅)으로 대기실에 돌아가 다시 시작할 수 있다
  rematch() {
    if (!this.started || this.game.state.phase !== 'gameOver') throw new RoomError('게임이 끝난 뒤에 다시 할 수 있습니다.', 409);
    clearTimeout(this.aiTimer);
    this.aiTimer = null;
    this.game = null;
    this.trade = null;
    this.cheers = [];
    this.changed();
    return null;
  }

  // 연결이 끊긴 사람 자리를 컴퓨터에게 넘긴다
  takeover(seat) {
    const i = Number(seat);
    const s = this.seats[i];
    if (!this.started || !s || s.isAI || i === 0) throw new RoomError('대체할 수 없는 자리입니다.');
    if (s.connections > 0) throw new RoomError('접속 중인 플레이어입니다.');
    s.isAI = true;
    s.token = null;
    this.game.state.players[i].isAI = true;
    this.game.log(`${s.name}의 자리를 컴퓨터가 이어받습니다.`);
    if (this.trade && this.trade.responses[i] === 'pending') this.trade.responses[i] = 'decline';
    this.changed();
    return null;
  }

  // ---------- 게임 ----------
  act(token, action) {
    const p = this.seatOf(token);
    if (!this.started) throw new RoomError('게임이 아직 시작되지 않았습니다.');
    if (!action || typeof action !== 'object' || typeof action.type !== 'string') throw new RoomError('잘못된 요청입니다.');
    switch (action.type) {
      case 'offerTrade':
        return this.offerTrade(p, action);
      case 'respondTrade':
        return this.respondTrade(p, !!action.accept);
      case 'confirmTrade':
        return this.confirmTrade(p, Number(action.partner));
      case 'cancelTrade':
        if (!this.trade || this.trade.from !== p) throw new RoomError('취소할 제안이 없습니다.');
        this.trade = null;
        this.changed();
        return null;
      default:
        if (!CLIENT_ACTIONS.has(action.type)) throw new RoomError('허용되지 않는 행동입니다.');
        this.applyGameAction(p, sanitizeAction(action));
        return null;
    }
  }

  applyGameAction(p, action) {
    const snapshot = structuredClone(this.game.state);
    try {
      this.game.act(p, action);
    } catch (err) {
      // 실패하면 상태를 그대로 되돌린다
      this.game.state = snapshot;
      if (err instanceof RuleError) throw new RoomError(err.message);
      throw new RoomError('잘못된 요청입니다.');
    }
    // 교역 제안은 제안자의 상태가 바뀌면 무효
    if (this.trade && action.type !== 'discard') this.trade = null;
    this.changed();
  }

  offerTrade(p, action) {
    const s = this.game.state;
    if (s.phase !== 'main' || s.current !== p) throw new RoomError('자기 차례에 주사위를 굴린 뒤 제안할 수 있습니다.');
    const give = cleanCards(action.give);
    const get = cleanCards(action.get);
    if (handTotal(give) === 0 || handTotal(get) === 0) throw new RoomError('주고받는 카드가 모두 있어야 합니다.');
    for (const r of RESOURCES) {
      if (give[r] && get[r]) throw new RoomError('같은 자원을 주고받을 수 없습니다.');
      if (give[r] > s.players[p].resources[r]) throw new RoomError('제안한 카드가 부족합니다.');
    }
    // 누가 그 카드를 가졌는지는 알리지 않는다: 사람은 모두 '기다리는 중'으로 시작하고,
    // 카드가 없는 컴퓨터는 다른 이유로 거절할 때와 똑같이 '거절'로 보인다
    const responses = {};
    s.players.forEach((pl, i) => {
      if (i === p) return;
      if (pl.isAI) responses[i] = respondToTrade(this.game, i, p, give, get) ? 'accept' : 'decline';
      else responses[i] = 'pending';
    });
    this.trade = { id: this.game.nextEventId(), from: p, give, get, responses };
    this.changed();
    return null;
  }

  respondTrade(p, accept) {
    const t = this.trade;
    if (!t || t.from === p || t.responses[p] === undefined) throw new RoomError('응답할 제안이 없습니다.');
    if (accept) {
      const res = this.game.state.players[p].resources;
      if (!RESOURCES.every((r) => t.get[r] <= res[r])) throw new RoomError('카드가 부족해 수락할 수 없습니다.');
    }
    t.responses[p] = accept ? 'accept' : 'decline';
    this.changed();
    return null;
  }

  confirmTrade(p, partner) {
    const t = this.trade;
    if (!t || t.from !== p) throw new RoomError('진행 중인 제안이 없습니다.');
    if (t.responses[partner] !== 'accept') throw new RoomError('수락한 플레이어와만 교역할 수 있습니다.');
    this.trade = null;
    this.applyGameAction(p, { type: 'playerTrade', partner, give: t.give, get: t.get });
    return null;
  }

  // ---------- AI ----------
  pendingAI() {
    if (!this.started) return null;
    const s = this.game.state;
    if (s.phase === 'gameOver') return null;
    if (s.phase === 'discard') {
      const p = Object.keys(s.pendingDiscards).map(Number).find((i) => s.players[i].isAI);
      return p ?? null;
    }
    return s.players[s.current].isAI ? s.current : null;
  }

  aiStep() {
    const p = this.pendingAI();
    if (p === null) return false;
    const action = chooseAction(this.game, p);
    const snapshot = structuredClone(this.game.state);
    try {
      this.game.act(p, action);
    } catch (err) {
      this.game.state = snapshot;
      if (this.game.state.phase === 'main' && this.game.state.current === p) this.game.act(p, { type: 'endTurn' });
      else if (this.game.state.phase === 'specialBuild' && this.game.state.current === p) this.game.act(p, { type: 'endSpecialBuild' });
      else throw err;
    }
    this.trade = null;
    this.changed();
    return true;
  }

  scheduleAI() {
    if (!this.autoAI || this.aiTimer || this.pendingAI() === null) return;
    const s = this.game.state;
    const delay = s.phase === 'setup' ? this.aiDelay * 0.7 : this.aiDelay;
    this.aiTimer = setTimeout(() => {
      this.aiTimer = null;
      try {
        this.aiStep();
      } catch (err) {
        console.error(`[room ${this.code}] AI 오류`, err);
      }
    }, delay);
  }

  // ---------- 채팅 ----------
  say(token, text) {
    const seat = this.seatOf(token);
    const clean = String(text ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, CHAT_MAX_LEN);
    if (!clean) throw new RoomError('메시지를 입력해 주세요.');
    const s = this.seats[seat];
    const now = Date.now();
    if (s.lastChat && now - s.lastChat < CHAT_GAP_MS) throw new RoomError('조금 천천히 보내 주세요.', 429);
    s.lastChat = now;
    this.chat.push({ id: ++this.chatSeq, seat, name: s.name, text: clean, at: now });
    if (this.chat.length > CHAT_KEEP) this.chat.splice(0, this.chat.length - CHAT_KEEP);
    this.changed();
  }

  // ---------- 도둑 추천 ----------
  // 도둑을 옮기는 차례에 다른 플레이어가 지형을 눌러 '여기!'(따봉)를 보낸다
  cheer(token, hex) {
    const seat = this.seatOf(token);
    if (!this.started) throw new RoomError('게임이 시작되지 않았습니다.');
    const s = this.game.state;
    if (s.phase !== 'robber') throw new RoomError('지금은 도둑을 옮기는 때가 아닙니다.');
    if (seat === s.current) throw new RoomError('도둑을 옮기는 사람은 추천할 수 없습니다.');
    const h = Number(hex);
    if (!this.game.legalRobberHexes().includes(h)) throw new RoomError('도둑을 놓을 수 없는 곳입니다.');
    const st = this.seats[seat];
    const now = Date.now();
    if (st.lastCheer && now - st.lastCheer < CHEER_GAP_MS) return;
    st.lastCheer = now;
    this.cheers.push({ id: ++this.cheerSeq, seat, hex: h, at: now });
    if (this.cheers.length > CHEER_KEEP) this.cheers.splice(0, this.cheers.length - CHEER_KEEP);
    this.changed({ persist: false });
  }

  // ---------- 동기화 ----------
  changed({ persist = true } = {}) {
    if (this.game) tickClock(this.game.state);
    this.version++;
    this.touched = Date.now();
    if (persist) this.onPersist?.(this);
    for (const l of this.listeners) {
      const seat = this.seats.findIndex((s) => s.token === l.token);
      l.send(seat < 0 ? { code: this.code, version: this.version, removed: true, closed: !!this.closed } : this.view(seat));
    }
    this.scheduleAI();
  }

  subscribe(token, send) {
    this.seatOf(token);
    const listener = { token, send };
    this.listeners.add(listener);
    this.seats.find((s) => s.token === token).connections++;
    this.changed({ persist: false });
    return () => {
      this.listeners.delete(listener);
      const seat = this.seats.find((s) => s.token === token);
      if (seat) seat.connections--;
      this.changed({ persist: false });
    };
  }

  view(seat) {
    const meta = {
      code: this.code,
      version: this.version,
      epoch: this.epoch,
      you: seat,
      host: 0,
      closed: !!this.closed,
      seats: this.seats.map((s, i) => ({ name: s.name, isAI: s.isAI, online: s.isAI || s.connections > 0, color: s.color ?? i })),
      started: this.started,
      trade: this.trade,
      chat: this.chat.slice(),
      cheers: this.cheers.filter((c) => Date.now() - c.at < CHEER_SHOW_MS),
      // 플레이 시간: 방장 시계 기준 '지금까지' 값을 보낸다 (기기마다 시계가 달라도 맞게)
      playMs: this.game ? playTime(this.game.state) : 0,
    };
    if (!this.started) return { ...meta, state: null };
    const st = structuredClone(this.game.state);
    const reveal = st.phase === 'gameOver';
    st.players.forEach((pl, i) => {
      if (i === seat || reveal) return;
      pl.resources = { ...Object.fromEntries(RESOURCES.map((r) => [r, 0])), hidden: handTotal(pl.resources) };
      pl.devCards = pl.devCards.map((c) => ({ type: 'hidden', turn: c.turn }));
    });
    st.devDeck = st.devDeck.map(() => 'hidden');
    // 지난 기록은 보내지 않는다. 방금 일어난 몇 가지만 보낸다 (알림 한 줄과 효과음에 쓴다)
    st.log = st.log.slice(-8);
    if (st.lastSteal && seat !== st.lastSteal.thief && seat !== st.lastSteal.victim) st.lastSteal = { ...st.lastSteal, resource: null };
    if (st.lastDevBought && st.lastDevBought.player !== seat) st.lastDevBought = { ...st.lastDevBought, type: null };
    return { ...meta, state: st };
  }
}

// 클라이언트 입력에서 필요한 필드만 골라낸다
function sanitizeAction(a) {
  const num = (v) => (v === undefined || v === null ? undefined : Number(v));
  const out = { type: a.type };
  if ('vertex' in a) out.vertex = num(a.vertex);
  if ('edge' in a) out.edge = num(a.edge);
  if ('hex' in a) out.hex = num(a.hex);
  if ('victim' in a) out.victim = num(a.victim);
  if ('card' in a) out.card = String(a.card);
  if ('resource' in a) out.resource = String(a.resource);
  if ('give' in a) out.give = typeof a.give === 'string' ? a.give : undefined;
  if ('get' in a) out.get = typeof a.get === 'string' ? a.get : undefined;
  if (Array.isArray(a.resources)) out.resources = a.resources.slice(0, 2).map(String);
  if (a.type === 'discard') out.cards = cleanCards(a.cards);
  return out;
}
