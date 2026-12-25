import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room, RoomError, newRoomCode, CODE_RE, CHAT_KEEP, CHAT_MAX_LEN } from '../js/room.js';
import { chooseAction } from '../js/ai.js';

function setupRoom() {
  const room = new Room('TEST', { autoAI: false });
  const a = room.join('철수');
  const b = room.join('영희');
  room.lobby(a.token, 'addAI');
  room.lobby(a.token, 'start');
  return { room, a, b };
}

// 사람 차례는 AI 판단을 빌려 자동으로 진행한다
function playUntil(room, tokens, cond, limit = 5000) {
  for (let i = 0; i < limit && !cond(); i++) {
    const s = room.game.state;
    if (room.pendingAI() !== null) {
      room.aiStep();
      continue;
    }
    let p = s.current;
    if (s.phase === 'discard') p = Number(Object.keys(s.pendingDiscards)[0]);
    room.act(tokens[p], chooseAction(room.game, p));
  }
}

test('대기실: 방장만 시작, 3명 이상 필요', () => {
  const room = new Room('ABCD', { autoAI: false });
  const a = room.join('철수');
  const b = room.join('영희');
  assert.throws(() => room.lobby(b.token, 'start'), (e) => e instanceof RoomError && e.status === 403);
  assert.throws(() => room.lobby(a.token, 'start'), /3명 이상/);
  room.lobby(a.token, 'addAI');
  room.lobby(a.token, 'start');
  assert.ok(room.started);
  assert.throws(() => room.join('늦은 사람'), /이미 시작/);
});

test('차례가 아니면 행동할 수 없고, 실패한 행동은 상태를 바꾸지 않는다', () => {
  const { room, a, b } = setupRoom();
  const s = room.game.state;
  const tokens = { 0: a.token, 1: b.token };
  const other = s.current === 0 ? 1 : 0;
  while (room.pendingAI() !== null) room.aiStep();
  const cur = room.game.state.current;
  assert.equal(room.game.state.players[cur].isAI, false);
  const notMe = tokens[cur === 0 ? 1 : 0];
  assert.throws(() => room.act(notMe, { type: 'placeSettlement', vertex: 0 }), /차례/);
  const before = JSON.stringify(room.game.state);
  assert.throws(() => room.act(tokens[cur], { type: 'placeRoad', edge: 0 }));
  assert.throws(() => room.act(tokens[cur], { type: 'playerTrade', partner: other }), /허용되지/);
  assert.equal(JSON.stringify(room.game.state), before);
});

test('상대 손패와 발전 카드는 가려진다', () => {
  const { room, a, b } = setupRoom();
  const tokens = { 0: a.token, 1: b.token };
  playUntil(room, tokens, () => room.game.state.phase === 'main');
  const s = room.game.state;
  s.players[1].resources.ore = 3;
  s.players[1].devCards.push({ type: 'victoryPoint', turn: 0 });
  const v0 = room.view(0);
  assert.equal(v0.you, 0);
  assert.equal(v0.state.players[1].resources.ore, 0);
  assert.ok(v0.state.players[1].resources.hidden >= 3);
  assert.deepEqual(v0.state.players[1].devCards.map((c) => c.type), ['hidden']);
  assert.ok(v0.state.devDeck.every((c) => c === 'hidden'));
  // 지난 기록은 보내지 않고 방금 일어난 몇 가지(최대 8줄)만 보낸다
  assert.ok(room.game.state.log.length > 8);
  assert.equal(v0.state.log.length, 8);
  assert.deepEqual(v0.state.log, room.game.state.log.slice(-8));
  const v1 = room.view(1);
  assert.equal(v1.state.players[1].resources.ore, s.players[1].resources.ore);
  assert.equal(v1.state.players[1].devCards[0].type, 'victoryPoint');
});

test('교역 제안 → 수락 → 확정', () => {
  const { room, a, b } = setupRoom();
  const tokens = { 0: a.token, 1: b.token };
  playUntil(room, tokens, () => {
    const s = room.game.state;
    return s.phase === 'main' && !s.players[s.current].isAI;
  });
  const s = room.game.state;
  const me = s.current;
  const you = me === 0 ? 1 : 0;
  s.players[me].resources = { wood: 2, brick: 0, wool: 0, grain: 0, ore: 0 };
  s.players[you].resources = { wood: 0, brick: 0, wool: 0, grain: 0, ore: 1 };
  assert.throws(() => room.act(tokens[you], { type: 'offerTrade', give: { ore: 1 }, get: { wood: 1 } }), /자기 차례/);
  room.act(tokens[me], { type: 'offerTrade', give: { wood: 2 }, get: { ore: 1 } });
  assert.equal(room.trade.responses[you], 'pending');
  assert.throws(() => room.act(tokens[me], { type: 'confirmTrade', partner: you }), /수락한/);
  room.act(tokens[you], { type: 'respondTrade', accept: true });
  room.act(tokens[me], { type: 'confirmTrade', partner: you });
  assert.equal(s.players[me].resources.ore, 1);
  assert.equal(s.players[you].resources.wood, 2);
  assert.equal(room.trade, null);
});

test('사람 둘 + 컴퓨터 하나가 온라인으로 끝까지 플레이', () => {
  const { room, a, b } = setupRoom();
  const tokens = { 0: a.token, 1: b.token };
  playUntil(room, tokens, () => room.game.state.phase === 'gameOver', 30000);
  assert.equal(room.game.state.phase, 'gameOver');
  // 게임이 끝나면 모든 정보 공개
  const v = room.view(0);
  assert.equal(v.state.players[1].resources.hidden, undefined);
});

test('연결이 끊긴 자리를 방장이 컴퓨터로 대체', () => {
  const { room, a, b } = setupRoom();
  assert.throws(() => room.lobby(b.token, 'takeover', { seat: 1 }), /방장/);
  room.lobby(a.token, 'takeover', { seat: 1 });
  assert.equal(room.game.state.players[1].isAI, true);
  assert.throws(() => room.act(b.token, { type: 'endTurn' }), /참가자가 아닙니다/);
});

test('게임이 끝나면 방장이 같은 방으로 다시 하기: 같은 자리·색으로 대기실에 돌아간다', () => {
  const { room, a, b } = setupRoom();
  const seatsBefore = room.seats.map((s) => [s.name, s.isAI, s.color, s.token]);
  // 끝나기 전에는 안 된다
  assert.throws(() => room.lobby(a.token, 'rematch'), /끝난 뒤/);
  room.game.state.phase = 'gameOver';
  room.game.state.winner = 0;
  // 방장만
  assert.throws(() => room.lobby(b.token, 'rematch'), (e) => e instanceof RoomError && e.status === 403);
  const views = [];
  room.subscribe(b.token, (v) => views.push(v));
  room.lobby(a.token, 'rematch');
  assert.equal(room.started, false);
  assert.equal(room.code, 'TEST');
  assert.deepEqual(room.seats.map((s) => [s.name, s.isAI, s.color, s.token]), seatsBefore);
  assert.equal(views.at(-1).started, false);
  assert.equal(views.at(-1).state, null);
  // 대기실에서 새 사람도 들어올 수 있고, 다시 시작하면 새 게임
  room.join('민지');
  room.lobby(a.token, 'start');
  assert.equal(room.game.state.players.length, 4);
  assert.notEqual(room.game.state.phase, 'gameOver');
});

test('방 코드는 대문자 4글자', () => {
  for (let i = 0; i < 50; i++) assert.match(newRoomCode(), CODE_RE);
});

test('구독한 참가자는 바뀔 때마다 자기 화면을 받고, 내보내지면 알림을 받는다', () => {
  const room = new Room('SUBS', { autoAI: false });
  const a = room.join('철수');
  const b = room.join('영희');
  const got = [];
  const unsubscribe = room.subscribe(b.token, (v) => got.push(v));
  assert.equal(got.at(-1).you, 1);
  assert.equal(got.at(-1).seats[1].online, true);
  room.lobby(a.token, 'remove', { seat: 1 });
  assert.equal(got.at(-1).removed, true);
  unsubscribe();
  assert.throws(() => room.subscribe('없는 토큰', () => {}), (e) => e instanceof RoomError && e.status === 403);
});

test('방장 브라우저가 저장한 방을 그대로 다시 열 수 있다 (새로고침 복구)', () => {
  const { room, a, b } = setupRoom();
  const tokens = { 0: a.token, 1: b.token };
  playUntil(room, tokens, () => room.game.state.phase === 'main');
  const saved = JSON.parse(JSON.stringify(room));
  const restored = Room.fromJSON(saved, { autoAI: false });
  assert.equal(restored.code, room.code);
  // 플레이 시간은 쌓인 값은 그대로, 다시 연 때부터 이어서 잰다 (닫혀 있던 동안은 빼고)
  const { clock: c1, ...rest1 } = restored.game.state;
  const { clock: c0, ...rest0 } = room.game.state;
  assert.deepEqual(rest1, rest0);
  assert.equal(c1.ms, c0.ms);
  assert.equal(restored.seatOf(b.token), 1);
  assert.notEqual(restored.epoch, room.epoch);
  // 복구한 방에서도 이어서 끝까지 플레이할 수 있다
  playUntil(restored, tokens, () => restored.game.state.phase === 'gameOver', 30000);
  assert.equal(restored.game.state.phase, 'gameOver');
});

test('채팅: 참가자 모두에게 이름과 함께 전달되고, 다듬어지고, 최근 것만 남는다', () => {
  const room = new Room('CHAT', { autoAI: false });
  const a = room.join('철수');
  const b = room.join('영희');
  const got = [];
  room.subscribe(b.token, (v) => got.push(v));
  room.say(a.token, '  안녕\n하세요  ');
  const last = got.at(-1);
  assert.deepEqual(last.chat.map((m) => [m.seat, m.name, m.text]), [[0, '철수', '안녕 하세요']]);
  assert.equal(last.chat[0].id, 1);
  // 빈 메시지, 참가자가 아닌 사람, 너무 긴 메시지
  assert.throws(() => room.say(b.token, '   '), RoomError);
  assert.throws(() => room.say('nope', 'hi'), (e) => e.status === 403);
  room.seats[1].lastChat = 0;
  room.say(b.token, 'x'.repeat(500));
  assert.equal(room.chat.at(-1).text.length, CHAT_MAX_LEN);
  // 너무 빨리 연달아 보내면 거절
  assert.throws(() => room.say(b.token, '또'), (e) => e.status === 429);
  // 최근 CHAT_KEEP개만 남는다
  for (let i = 0; i < CHAT_KEEP + 5; i++) {
    room.seats[0].lastChat = 0;
    room.say(a.token, `m${i}`);
  }
  assert.equal(room.chat.length, CHAT_KEEP);
  assert.equal(room.chat.at(-1).text, `m${CHAT_KEEP + 4}`);
  // 게임 중에도 보이고, 방장이 다시 열어도 남아 있다
  room.lobby(a.token, 'addAI');
  room.lobby(a.token, 'start');
  assert.equal(room.view(1).chat.length, CHAT_KEEP);
  const again = Room.fromJSON(JSON.parse(JSON.stringify(room.toJSON())), { autoAI: false });
  assert.equal(again.chat.length, CHAT_KEEP);
  again.seats[0].lastChat = 0;
  again.say(a.token, '다시');
  assert.equal(again.chat.at(-1).id, room.chatSeq + 1);
});

test('교역 제안은 상대가 그 카드를 가졌는지 드러내지 않는다', () => {
  const room = new Room('HIDE', { autoAI: false });
  const a = room.join('철수');
  const b = room.join('영희');
  const c = room.join('민수');
  room.lobby(a.token, 'addAI');
  room.lobby(a.token, 'start');
  const tokens = { 0: a.token, 1: b.token, 2: c.token };
  playUntil(room, tokens, () => {
    const s = room.game.state;
    return s.phase === 'main' && !s.players[s.current].isAI;
  });
  const s = room.game.state;
  const me = s.current;
  const [has, lacks] = [0, 1, 2].filter((i) => i !== me);
  const ai = 3;
  s.players[me].resources = { wood: 2, brick: 0, wool: 0, grain: 0, ore: 0 };
  s.players[has].resources = { wood: 0, brick: 0, wool: 0, grain: 0, ore: 3 };
  s.players[lacks].resources = { wood: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
  s.players[ai].resources = { wood: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
  room.act(tokens[me], { type: 'offerTrade', give: { wood: 2 }, get: { ore: 1 } });
  // 카드가 있든 없든 사람은 똑같이 '기다리는 중', 카드 없는 컴퓨터는 그냥 '거절'
  for (const seat of [me, has, lacks]) {
    const t = room.view(seat).trade;
    assert.equal(t.responses[has], 'pending');
    assert.equal(t.responses[lacks], 'pending');
    assert.equal(t.responses[ai], 'decline');
    assert.ok(!JSON.stringify(t).includes('cannot'));
  }
  // 카드가 없는 사람은 수락할 수 없고(본인에게만 오류), 거절은 할 수 있다
  assert.throws(() => room.act(tokens[lacks], { type: 'respondTrade', accept: true }), RoomError);
  assert.equal(room.trade.responses[lacks], 'pending');
  room.act(tokens[lacks], { type: 'respondTrade', accept: false });
  room.act(tokens[has], { type: 'respondTrade', accept: true });
  room.act(tokens[me], { type: 'confirmTrade', partner: has });
  assert.equal(s.players[me].resources.ore, 1);
});

test('도둑 추천: 도둑을 옮길 때 다른 사람만 놓을 수 있는 지형에 따봉을 보내고, 모두에게 보인다', () => {
  const { room, a, b } = setupRoom();
  const s = room.game.state;
  // 도둑 옮기기 단계가 아닐 때는 보낼 수 없다
  assert.throws(() => room.cheer(b.token, 0), RoomError);
  s.phase = 'robber';
  s.current = 0;
  const legal = room.game.legalRobberHexes();
  // 도둑을 옮기는 사람(0)은 추천하지 않는다, 지금 도둑이 있는 곳은 안 된다
  assert.throws(() => room.cheer(a.token, legal[0]), RoomError);
  assert.throws(() => room.cheer(b.token, s.board.robber), RoomError);
  assert.throws(() => room.cheer(b.token, 99), RoomError);
  const v0 = room.version;
  room.cheer(b.token, legal[0]);
  assert.equal(room.version, v0 + 1);
  const seen = room.view(0).cheers;
  assert.equal(seen.length, 1);
  assert.deepEqual({ seat: seen[0].seat, hex: seen[0].hex }, { seat: 1, hex: legal[0] });
  assert.deepEqual(room.view(2).cheers.map((c) => c.id), seen.map((c) => c.id));
  // 저장하지 않는 신호
  assert.equal(JSON.stringify(room.toJSON()).includes('cheer'), false);
});

test('플레이 시간: 게임을 시작하면 방장 시계로 재고, 모두에게 지금까지의 시간을 보낸다', () => {
  const room = new Room('TIME', { autoAI: false });
  const a = room.join('철수');
  room.join('영희');
  room.lobby(a.token, 'addAI');
  assert.equal(room.view(0).playMs, 0);
  room.lobby(a.token, 'start');
  const s = room.game.state;
  assert.notEqual(s.clock.since, null);
  s.clock.since -= 90_000; // 90초가 흐른 것처럼
  room.changed();
  assert.ok(room.view(1).playMs >= 90_000);
  assert.ok(s.clock.ms >= 90_000);
});

test('말 색: 들어오는 순서대로 빈 색을 받고, 대기실에서 겹치지 않게 바꿀 수 있으며, 게임과 저장에 그대로 쓰인다', () => {
  const room = new Room('COLR', { autoAI: false });
  const a = room.join('철수');
  const b = room.join('영희');
  room.lobby(a.token, 'addAI');
  assert.deepEqual(room.view(0).seats.map((s) => s.color), [0, 1, 2]);
  // 손님도 자기 색은 바꿀 수 있다 (방장만 할 수 있는 다른 일과 달리)
  room.lobby(b.token, 'color', { color: 6 });
  assert.equal(room.view(1).seats[1].color, 6);
  assert.throws(() => room.lobby(a.token, 'color', { color: 6 }), /다른 사람/);
  assert.throws(() => room.lobby(a.token, 'color', { color: 99 }), /없는 색/);
  room.lobby(a.token, 'color', { color: 7 });
  const saved = Room.fromJSON(JSON.parse(JSON.stringify(room)), { autoAI: false });
  assert.deepEqual(saved.view(0).seats.map((s) => s.color), [7, 6, 2]);
  room.lobby(a.token, 'start');
  assert.deepEqual(room.game.state.players.map((p) => p.color), [7, 6, 2]);
  assert.throws(() => room.lobby(b.token, 'color', { color: 3 }), /이미 시작/);
  // 나간 자리의 색은 다음 사람이 쓸 수 있다
  const r2 = new Room('COL2', { autoAI: false });
  const h = r2.join('방장');
  const g = r2.join('손님');
  r2.lobby(h.token, 'remove', { seat: 1 });
  r2.join('새 손님');
  assert.deepEqual(r2.view(0).seats.map((s) => s.color), [0, 1]);
  assert.ok(g);
});

test('온라인 6인: 사람 둘 + 컴퓨터 넷이 확장판(특별 건설 포함)으로 끝까지 플레이', () => {
  const room = new Room('SIXP', { autoAI: false });
  const a = room.join('철수');
  const b = room.join('영희');
  for (let i = 0; i < 4; i++) room.lobby(a.token, 'addAI');
  assert.throws(() => room.join('일곱째'), /가득/);
  room.lobby(a.token, 'start');
  assert.equal(room.game.state.board.layout, 'ext');
  assert.equal(new Set(room.game.state.players.map((p) => p.color)).size, 6);
  const tokens = { 0: a.token, 1: b.token };
  let sawSpecial = false;
  playUntil(room, tokens, () => {
    if (room.game.state.phase === 'specialBuild') sawSpecial = true;
    return room.game.state.phase === 'gameOver';
  }, 60000);
  assert.equal(room.game.state.phase, 'gameOver');
  assert.ok(sawSpecial);
});
