import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOPO, generateBoard, CORNER_HEXES, spiralOrder } from '../js/board.js';
import { Game, RuleError, resumeClock, tickClock, playTime } from '../js/game.js';
import { chooseAction } from '../js/ai.js';
import { PIPS, LETTERED_TOKENS } from '../js/constants.js';

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const players = (n, ai = true) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, isAI: ai }));

test('보드 위상: 헥스 19, 꼭짓점 54, 변 72, 해안 30', () => {
  assert.equal(TOPO.hexes.length, 19);
  assert.equal(TOPO.vertices.length, 54);
  assert.equal(TOPO.edges.length, 72);
  assert.equal(TOPO.coastEdges.length, 30);
});

test('보드 생성: 지형/숫자/항구 개수와 6·8 비인접', () => {
  for (let i = 0; i < 30; i++) {
    const b = generateBoard(seeded(i));
    const count = {};
    b.hexes.forEach((h) => (count[h.terrain] = (count[h.terrain] || 0) + 1));
    assert.deepEqual(count, { forest: 4, pasture: 4, fields: 4, hills: 3, mountains: 3, desert: 1 });
    assert.equal(b.hexes.filter((h) => h.number).length, 18);
    assert.equal(b.hexes[b.robber].terrain, 'desert');
    assert.equal(b.ports.length, 9);
    const portVertices = b.ports.flatMap((p) => p.vertices);
    assert.equal(new Set(portVertices).size, 18);
    for (const h of TOPO.hexes) {
      const n = b.hexes[h.id].number;
      if (n === 6 || n === 8) {
        for (const nb of h.neighbors) assert.ok(![6, 8].includes(b.hexes[nb].number));
      }
    }
    assert.ok(b.hexes.every((h) => h.number === null || PIPS[h.number]));
  }
});

test('숫자 토큰: 바깥 모서리에서 A부터 시계 반대 방향 나선, 사막은 건너뜀', () => {
  assert.equal(CORNER_HEXES.length, 6);
  for (const c of CORNER_HEXES) {
    const order = spiralOrder(c);
    assert.equal(new Set(order).size, 19);
    for (let i = 1; i < order.length; i++) assert.ok(TOPO.hexes[order[i]].neighbors.includes(order[i - 1]));
  }
  for (let i = 0; i < 30; i++) {
    const b = generateBoard(seeded(100 + i));
    const matches = CORNER_HEXES.filter((c) => {
      const seq = spiralOrder(c).filter((id) => b.hexes[id].terrain !== 'desert').map((id) => b.hexes[id].number);
      return seq.join() === LETTERED_TOKENS.join();
    });
    assert.ok(matches.length >= 1);
  }
});

function setupGame(seed = 1) {
  const game = Game.create({ players: players(3), rng: seeded(seed), firstPlayer: 0 });
  return game;
}

test('선 정하기: 모두 주사위를 굴려 가장 큰 사람이 선, 동점이면 그 사람들만 다시 굴린다', () => {
  const game = Game.create({ players: players(4), rng: seeded(11) });
  const s = game.state;
  assert.equal(s.phase, 'order');
  assert.equal(s.current, 0);
  assert.throws(() => game.act(1, { type: 'rollOrder' }), RuleError); // 차례대로
  assert.throws(() => game.act(0, { type: 'placeSettlement', vertex: 0 }), RuleError);
  game.act(0, { type: 'rollOrder', dice: [3, 4] }); // 7
  game.act(1, { type: 'rollOrder', dice: [5, 6] }); // 11
  game.act(2, { type: 'rollOrder', dice: [2, 2] }); // 4
  assert.equal(s.current, 3);
  game.act(3, { type: 'rollOrder', dice: [6, 5] }); // 11 → 1과 3 동점
  assert.equal(s.phase, 'order');
  assert.equal(s.order.round, 2);
  assert.deepEqual(s.order.contenders, [1, 3]);
  assert.equal(s.current, 1);
  assert.equal(s.order.rolls[0], 7); // 떨어진 사람 결과는 남는다
  game.act(1, { type: 'rollOrder', dice: [1, 2] });
  game.act(3, { type: 'rollOrder', dice: [4, 4] });
  assert.equal(s.phase, 'setup');
  assert.equal(s.firstPlayer, 3);
  assert.equal(s.order.winner, 3);
  assert.deepEqual(s.setup.order, [3, 0, 1, 2, 2, 1, 0, 3]);
  assert.equal(s.current, 3);
  // 선 정하기 굴림은 주사위 기록에 세지 않는다
  assert.equal(s.rollCounts.reduce((a, b) => a + b, 0), 0);
});

test('선 정하기: 컴퓨터끼리도 끝까지 정해진다', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const game = Game.create({ players: players(3).map((p) => ({ ...p, isAI: true })), rng: seeded(seed) });
    while (game.state.phase === 'order') game.act(game.state.current, chooseAction(game, game.state.current));
    const s = game.state;
    assert.equal(s.phase, 'setup');
    // 마지막으로 겨룬 사람들 중 가장 큰 수 (동점 다시 굴림에서는 그 사람들끼리만 비교)
    const best = Math.max(...s.order.contenders.map((c) => s.order.rolls[c]));
    assert.equal(s.order.rolls[s.firstPlayer], best);
    assert.equal(s.current, s.firstPlayer);
  }
});

test('초기 배치: 거리 규칙과 스네이크 순서, 두 번째 개척지 자원', () => {
  const game = setupGame();
  const s = game.state;
  assert.deepEqual(s.setup.order, [0, 1, 2, 2, 1, 0]);
  const v0 = 0;
  game.act(0, { type: 'placeSettlement', vertex: v0 });
  assert.throws(() => game.act(0, { type: 'placeSettlement', vertex: 1 }), RuleError);
  const nb = TOPO.vertices[v0].neighbors[0];
  game.act(0, { type: 'placeRoad', edge: TOPO.vertices[v0].edges[0] });
  assert.equal(s.current, 1);
  assert.throws(() => game.act(1, { type: 'placeSettlement', vertex: nb }), /개척지/);
  while (s.phase === 'setup') {
    const p = s.current;
    game.act(p, chooseAction(game, p));
  }
  assert.equal(s.phase, 'roll');
  assert.equal(s.current, 0);
  for (let p = 0; p < 3; p++) {
    assert.equal(s.players[p].settlementsLeft, 3);
    assert.equal(s.players[p].roadsLeft, 13);
  }
  const totalCards = s.players.reduce((a, pl) => a + Object.values(pl.resources).reduce((x, y) => x + y, 0), 0);
  const bankTotal = Object.values(s.bank).reduce((a, b) => a + b, 0);
  assert.equal(totalCards + bankTotal, 95);
});

test('주사위 생산: 개척지 1장, 도시 2장, 도둑 칸 제외', () => {
  const game = setupGame(3);
  const s = game.state;
  while (s.phase === 'setup') game.act(s.current, chooseAction(game, s.current));
  // 숫자 칸 하나를 골라 수동 검증
  const hexId = TOPO.hexes.findIndex((h, i) => s.board.hexes[i].number && h.vertices.some((v) => s.buildings[v]) && s.board.robber !== i);
  const hex = s.board.hexes[hexId];
  const before = s.players.map((p) => ({ ...p.resources }));
  const sum = hex.number;
  const d1 = Math.min(6, sum - 1);
  game.act(0, { type: 'rollDice', dice: [d1, sum - d1] });
  const r = { forest: 'wood', hills: 'brick', pasture: 'wool', fields: 'grain', mountains: 'ore' }[hex.terrain];
  for (const v of TOPO.hexes[hexId].vertices) {
    const b = s.buildings[v];
    if (b) assert.ok(s.players[b.player].resources[r] > before[b.player][r]);
  }
});

test('7: 8장 이상이면 절반 버리고 도둑 이동', () => {
  const game = setupGame(4);
  const s = game.state;
  while (s.phase === 'setup') game.act(s.current, chooseAction(game, s.current));
  s.players[1].resources = { wood: 3, brick: 3, wool: 3, grain: 0, ore: 0 };
  game.act(0, { type: 'rollDice', dice: [3, 4] });
  assert.equal(s.phase, 'discard');
  assert.equal(s.pendingDiscards[1], 4);
  assert.throws(() => game.act(1, { type: 'discard', cards: { wood: 3 } }), RuleError);
  game.act(1, { type: 'discard', cards: { wood: 2, brick: 2 } });
  for (const p of Object.keys(s.pendingDiscards)) game.act(Number(p), chooseAction(game, Number(p)));
  assert.equal(s.phase, 'robber');
  assert.throws(() => game.act(0, { type: 'moveRobber', hex: s.board.robber }), RuleError);
  game.act(0, chooseAction(game, 0));
  assert.equal(s.phase, 'main');
});

test('도둑: 상대가 둘이면 고른 사람에게서만 빼앗고, 카드 없는 사람은 고를 수 없다', () => {
  const game = setupGame(5);
  const s = game.state;
  while (s.phase === 'setup') game.act(s.current, chooseAction(game, s.current));
  // 빈 지형 하나에 1·2번 개척지를 마주 보게 놓는다
  const hex = TOPO.hexes.find((h) => h.id !== s.board.robber);
  for (const v of hex.vertices) delete s.buildings[v];
  s.buildings[hex.vertices[0]] = { player: 1, type: 'settlement' };
  s.buildings[hex.vertices[3]] = { player: 2, type: 'settlement' };
  s.players[0].resources = { wood: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
  s.players[1].resources = { wood: 2, brick: 0, wool: 0, grain: 0, ore: 0 };
  s.players[2].resources = { wood: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
  s.phase = 'robber';
  s.current = 0;
  assert.deepEqual(game.robberTargets(hex.id, 0).sort(), [1, 2]);
  assert.deepEqual(game.robberVictims(hex.id, 0), [1]);
  assert.throws(() => game.act(0, { type: 'moveRobber', hex: hex.id }), /고르세요/);
  assert.throws(() => game.act(0, { type: 'moveRobber', hex: hex.id, victim: 2 }), /고르세요/);
  s.players[2].resources = { wood: 0, brick: 0, wool: 0, grain: 0, ore: 3 };
  game.act(0, { type: 'moveRobber', hex: hex.id, victim: 2 });
  assert.equal(s.players[1].resources.wood, 2);
  assert.equal(s.players[2].resources.ore, 2);
  assert.equal(s.players[0].resources.ore, 1);
  assert.equal(s.lastSteal.victim, 2);
});

test('주사위 기록: 굴릴 때마다 합별 횟수를 센다', () => {
  const game = setupGame(6);
  const s = game.state;
  assert.deepEqual(s.rollCounts, Array(11).fill(0));
  while (s.phase === 'setup') game.act(s.current, chooseAction(game, s.current));
  game.act(s.current, { type: 'rollDice', dice: [3, 5] });
  assert.equal(s.rollCounts[8 - 2], 1);
  assert.equal(s.rollCounts.reduce((a, b) => a + b, 0), 1);
  // 기록이 없던 예전 저장 게임은 지금부터 센다
  const old = setupGame(7);
  while (old.state.phase === 'setup') old.act(old.state.current, chooseAction(old, old.state.current));
  delete old.state.rollCounts;
  old.act(old.state.current, { type: 'rollDice', dice: [6, 6] });
  assert.equal(old.state.rollCounts[10], 1);
  assert.equal(old.state.rollCountsFrom, old.state.turn);
});

test('플레이 시간: 열려 있는 동안만 쌓이고, 닫혀 있던 시간은 빼며, 게임이 끝나면 멈춘다', () => {
  const s = setupGame(8).state;
  assert.equal(playTime(s, 1000), 0);
  resumeClock(s, 1000);
  assert.equal(playTime(s, 61000), 60000);
  tickClock(s, 61000); // 저장
  // 앱을 닫았다가 한 시간 뒤 다시 열면 그 사이는 세지 않는다
  resumeClock(s, 3661000);
  assert.equal(playTime(s, 3671000), 70000);
  s.phase = 'gameOver';
  tickClock(s, 3681000);
  assert.equal(playTime(s, 9999999), 80000);
  // 예전 저장 게임(시계 없음)도 지금부터 잰다
  const old = setupGame(9).state;
  delete old.clock;
  assert.equal(playTime(old, 5), 0);
  resumeClock(old, 0);
  assert.equal(playTime(old, 5000), 5000);
});

test('최장 교역로: 5개 이상, 상대 개척지로 끊김', () => {
  const game = setupGame(5);
  const s = game.state;
  s.phase = 'main';
  s.turn = 1;
  // 해안을 따라 이어진 도로 6개를 깔기
  const path = [];
  let v = TOPO.hexes[0].vertices[0];
  const hex = TOPO.hexes[0];
  for (let i = 0; i < 6; i++) path.push(hex.edges[i]);
  s.buildings[v] = { player: 0, type: 'settlement' };
  path.forEach((e) => (s.roads[e] = 0));
  game.updateLongestRoad();
  assert.equal(game.longestRoadLength(0), 6);
  assert.equal(s.longestRoad.holder, 0);
  // 상대 개척지가 고리 중간을 끊음 (고리이므로 끊긴 뒤에도 5)
  s.buildings[hex.vertices[3]] = { player: 1, type: 'settlement' };
  game.updateLongestRoad();
  assert.equal(game.longestRoadLength(0), 6);
  delete s.roads[path[5]];
  game.updateLongestRoad();
  // 0-1-2-3 | 3-4-5 : 상대가 꼭짓점 3을 막음 → 3
  assert.equal(game.longestRoadLength(0), 3);
  assert.equal(s.longestRoad.holder, null);
});

test('발전 카드: 산 턴에는 사용 불가, 다음 턴부터 사용', () => {
  const game = setupGame(6);
  const s = game.state;
  while (s.phase === 'setup') game.act(s.current, chooseAction(game, s.current));
  game.act(0, { type: 'rollDice', dice: [1, 2] });
  s.players[0].resources = { wood: 0, brick: 0, wool: 1, grain: 1, ore: 1 };
  s.devDeck.push('monopoly');
  game.act(0, { type: 'buyDevCard' });
  assert.deepEqual(game.playableDevCards(0), []);
  game.act(0, { type: 'endTurn' });
  s.current = 0; // 다시 0번 차례로 가정
  s.phase = 'main';
  assert.deepEqual(game.playableDevCards(0), ['monopoly']);
  s.players[1].resources.ore = 3;
  s.players[2].resources.ore = 2;
  game.act(0, { type: 'playDev', card: 'monopoly', resource: 'ore' });
  assert.equal(s.players[0].resources.ore, 5);
  // 누가 몇 장을 잃었는지 기록해 둔다 (잃은 사람에게 안내 창)
  assert.deepEqual(s.lastMonopoly.lost, { 1: 3, 2: 2 });
  assert.equal(s.lastMonopoly.total, 5);
  assert.equal(s.lastMonopoly.player, 0);
  assert.equal(s.lastMonopoly.resource, 'ore');
  assert.deepEqual(game.playableDevCards(0), []);
});

test('해상 교역 비율: 기본 4:1', () => {
  const game = setupGame(7);
  const s = game.state;
  s.phase = 'main';
  s.players[0].resources.wood = 4;
  game.act(0, { type: 'bankTrade', give: 'wood', get: 'ore' });
  assert.equal(s.players[0].resources.wood, 0);
  assert.equal(s.players[0].resources.ore, 1);
});

test('AI끼리 끝까지 플레이하면 승자가 나온다', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const n = seed % 2 ? 4 : 3;
    const game = Game.create({ players: players(n), rng: seeded(seed * 97) });
    const s = game.state;
    let steps = 0;
    while (s.phase !== 'gameOver' && steps < 20000) {
      steps++;
      if (s.phase === 'discard') {
        const p = Number(Object.keys(s.pendingDiscards)[0]);
        game.act(p, chooseAction(game, p));
        continue;
      }
      game.act(s.current, chooseAction(game, s.current));
      // 자원 보존 법칙
      for (const r of ['wood', 'brick', 'wool', 'grain', 'ore']) {
        const sum = s.bank[r] + s.players.reduce((a, pl) => a + pl.resources[r], 0);
        assert.equal(sum, 19);
        assert.ok(s.players.every((pl) => pl.resources[r] >= 0));
      }
    }
    assert.equal(s.phase, 'gameOver', `seed ${seed} did not finish (turn ${s.turn})`);
    assert.ok(game.victoryPoints(s.winner) >= 10);
  }
});

test('5~6인 확장판: 30칸 판, 사막 2곳, 숫자 28개, 항구 11개, 발전 카드 34장, 은행 24장씩', () => {
  for (const n of [5, 6]) {
    const game = Game.create({ players: players(n), rng: seeded(n), firstPlayer: 0 });
    const s = game.state;
    assert.equal(s.board.layout, 'ext');
    assert.equal(game.isExt, true);
    assert.equal(game.T.hexes.length, 30);
    const count = {};
    s.board.hexes.forEach((h) => (count[h.terrain] = (count[h.terrain] || 0) + 1));
    assert.deepEqual(count, { forest: 6, pasture: 6, fields: 6, hills: 5, mountains: 5, desert: 2 });
    assert.equal(s.board.hexes.filter((h) => h.number).length, 28);
    assert.equal(s.board.hexes[s.board.robber].terrain, 'desert');
    assert.equal(s.board.ports.length, 11);
    assert.equal(new Set(s.board.ports.flatMap((p) => p.vertices)).size, 22);
    assert.equal(s.devDeck.length, 34);
    assert.equal(s.devDeck.filter((c) => c === 'knight').length, 20);
    assert.deepEqual(Object.values(s.bank), [24, 24, 24, 24, 24]);
    // 6·8은 서로 붙지 않는다
    for (const h of game.T.hexes) {
      if ([6, 8].includes(s.board.hexes[h.id].number)) for (const nb of h.neighbors) assert.ok(![6, 8].includes(s.board.hexes[nb].number));
    }
  }
  // 3~4명은 그대로 기본판
  assert.equal(Game.create({ players: players(4), rng: seeded(1) }).state.board.layout, 'base');
});

function extGameInMain(seed = 3) {
  const game = Game.create({ players: players(5), rng: seeded(seed), firstPlayer: 0 });
  const s = game.state;
  while (s.phase === 'setup') game.act(s.current, chooseAction(game, s.current));
  game.act(0, { type: 'rollDice', dice: [1, 2] });
  if (s.phase !== 'main') throw new Error('main 단계가 아님');
  return game;
}

test('특별 건설 단계: 차례가 끝나면 지을 수 있는 사람만 차례대로 건설, 교역·발전 카드는 안 되고, 끝나면 다음 차례', () => {
  const game = extGameInMain();
  const s = game.state;
  const empty = { wood: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
  s.players.forEach((pl) => (pl.resources = { ...empty }));
  s.players[2].resources = { ...empty, wool: 1, grain: 1, ore: 1 }; // 카드 1장 살 수 있음
  s.players[4].resources = { ...empty, wood: 1, brick: 1, ore: 4 }; // 도로 가능
  game.act(0, { type: 'endTurn' });
  assert.equal(s.phase, 'specialBuild');
  assert.equal(s.current, 2); // 1번은 지을 게 없어 건너뜀
  assert.deepEqual(s.special.queue, [2, 3, 4]);
  assert.throws(() => game.act(2, { type: 'bankTrade', give: 'ore', get: 'wood' }), RuleError);
  assert.throws(() => game.act(3, { type: 'endSpecialBuild' }), RuleError);
  game.act(2, { type: 'buyDevCard' }); // 더 지을 게 없으니 저절로 다음 사람(4번)
  assert.equal(s.players[2].devCards.length, 1);
  assert.equal(s.current, 4);
  assert.throws(() => game.act(4, { type: 'playDev', card: 'knight' }), RuleError);
  game.act(4, { type: 'endSpecialBuild' });
  assert.equal(s.phase, 'roll');
  assert.equal(s.current, 1);
  assert.equal(s.special, null);
  // 특별 건설 때 산 카드는 자기 다음 차례부터 쓸 수 있다
  assert.ok(s.players[2].devCards[0].turn < s.turn);
});

test('특별 건설 단계: 10점이 되어도 자기 차례가 시작될 때 이긴다', () => {
  const game = extGameInMain(5);
  const s = game.state;
  const empty = { wood: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
  s.players.forEach((pl) => (pl.resources = { ...empty }));
  // 3번: 점수 카드로 9점까지, 도시 하나로 10점
  s.players[3].devCards = Array(7).fill(0).map(() => ({ type: 'victoryPoint', turn: 0 }));
  s.players[3].resources = { ...empty, grain: 2, ore: 3 };
  assert.equal(game.victoryPoints(3), 9);
  game.act(0, { type: 'endTurn' });
  assert.equal(s.current, 3);
  const v = game.legalCityVertices(3)[0];
  game.act(3, { type: 'buildCity', vertex: v });
  assert.equal(game.victoryPoints(3), 10);
  assert.notEqual(s.phase, 'gameOver'); // 아직 1번 차례 (자기 차례가 아님)
  assert.equal(s.current, 1);
  // 1·2번 차례가 지나 3번 차례가 시작되면 승리
  for (const p of [1, 2]) {
    game.act(p, { type: 'rollDice', dice: [1, 2] });
    game.act(p, { type: 'endTurn' });
    while (s.phase === 'specialBuild') game.act(s.current, { type: 'endSpecialBuild' });
  }
  assert.equal(s.phase, 'gameOver');
  assert.equal(s.winner, 3);
});

test('5·6명 컴퓨터끼리 끝까지 플레이하면 승자가 나온다 (자원 보존)', () => {
  for (let seed = 1; seed <= 8; seed++) {
    const n = seed % 2 ? 6 : 5;
    const game = Game.create({ players: players(n), rng: seeded(seed * 31) });
    const s = game.state;
    let steps = 0;
    while (s.phase !== 'gameOver' && steps < 40000) {
      steps++;
      if (s.phase === 'discard') {
        const p = Number(Object.keys(s.pendingDiscards)[0]);
        game.act(p, chooseAction(game, p));
        continue;
      }
      game.act(s.current, chooseAction(game, s.current));
      const inHands = s.players.reduce((a, pl) => a + Object.values(pl.resources).reduce((x, y) => x + y, 0), 0);
      const inBank = Object.values(s.bank).reduce((a, b) => a + b, 0);
      assert.equal(inHands + inBank, 120);
    }
    assert.equal(s.phase, 'gameOver', `seed ${seed}: ${steps} steps`);
    assert.ok(game.victoryPoints(s.winner) >= 10);
  }
});
