import { test } from 'node:test';
import assert from 'node:assert/strict';
import { soundForLog, SOUND_NAMES } from '../js/sound.js';
import { Game } from '../js/game.js';
import { chooseAction } from '../js/ai.js';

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

const human = () => true;
const at = (text, player = null) => ({ text, player });

test('게임 기록 → 효과음', () => {
  const o = { viewer: 0, isHuman: human };
  assert.equal(soundForLog(at('나: 도로 건설', 0), o), 'road');
  assert.equal(soundForLog(at('나: 도로 건설 (무료)', 0), o), 'road');
  assert.equal(soundForLog(at('나: 개척지 건설', 0), o), 'settlement');
  assert.equal(soundForLog(at('나: 두 번째 개척지 건설, 초기 자원 획득 (나무 1)', 0), o), 'settlement');
  assert.equal(soundForLog(at('나: 도시 건설', 0), o), 'city');
  assert.equal(soundForLog(at('나: 발전 카드 구매', 0), o), 'card');
  assert.equal(soundForLog(at('나: [기사] 카드 사용', 0), o), 'knight');
  assert.equal(soundForLog(at('나: [독점] 카드 사용', 0), o), 'card');
  assert.equal(soundForLog(at('나: 양모 3장 독점', 0), o), 'steal');
  assert.equal(soundForLog(at('나: 도둑을 옮김', 0), o), 'robber');
  assert.equal(soundForLog(at('나: 민준에게서 카드 1장을 빼앗음', 0), o), 'steal');
  assert.equal(soundForLog(at('나: 카드 4장 버림', 0), o), 'discard');
  assert.equal(soundForLog(at('나: 해상 교역 나무 4 → 밀 1', 0), o), 'trade');
  assert.equal(soundForLog(at('나 ⇄ 민준: 나무 1 ↔ 밀 1', 0), o), 'trade');
  assert.equal(soundForLog(at('나: 최장 교역로 획득! (5)', 0), o), 'achieve');
  assert.equal(soundForLog(at('민준: 최강 기사단 획득! (기사 3)', 1), o), 'achieve');
  assert.equal(soundForLog(at('민준 승리! (10점)', 1), o), 'win');
  // 자원 획득은 내 것만, 내 차례 알림도 내 차례만
  assert.equal(soundForLog(at('나: 나무 1, 밀 2 획득', 0), o), 'gain');
  assert.equal(soundForLog(at('민준: 나무 1 획득', 1), o), null);
  assert.equal(soundForLog(at('— 나의 차례 —', 0), o), 'turn');
  assert.equal(soundForLog(at('— 민준의 차례 —', 1), o), null);
  assert.equal(soundForLog(at('— 민준의 차례 —', 1), { viewer: 0, isHuman: (p) => p === 0 }), null);
  assert.equal(soundForLog(at('초기 배치 완료! 나부터 시작합니다.'), { ...o, current: 0 }), 'turn');
  assert.equal(soundForLog(at('초기 배치 완료! 민준부터 시작합니다.'), { ...o, current: 1 }), null);
  // 주사위는 애니메이션에서 소리를 내므로 기록에서는 소리 없음
  assert.equal(soundForLog(at('나: 주사위 3 + 4 = 7', 0), o), null);
  assert.equal(soundForLog(at('7! 도둑을 옮기세요.'), o), null);
});

test('AI 게임 전체 기록이 모두 알맞은 효과음으로 바뀐다', () => {
  const seen = new Set();
  for (const n of [3, 4, 6]) {
    const game = Game.create({ players: Array.from({ length: n }, (_, i) => ({ name: 'P' + i, isAI: true })), rng: seeded(n * 13) });
    const all = [];
    for (let i = 0; i < 20000 && game.state.phase !== 'gameOver'; i++) {
      const before = game.state.logSeq ?? 0;
      const s = game.state;
      const p = s.phase === 'discard' ? Number(Object.keys(s.pendingDiscards)[0]) : s.current;
      game.act(p, chooseAction(game, p));
      all.push(...game.state.log.filter((e) => e.seq > before));
    }
    // 화면 주인이 0번 사람이라고 보고 (사람이라고 가정)
    for (const e of all) {
      const name = soundForLog(e, { viewer: 0, current: game.state.current, isHuman: (p) => p === 0 });
      if (name) {
        assert.ok(SOUND_NAMES.includes(name), name);
        seen.add(name);
      }
      if (name === 'gain') assert.equal(e.player, 0);
    }
  }
  for (const name of ['road', 'settlement', 'city', 'card', 'robber', 'steal', 'trade', 'gain', 'turn', 'win']) {
    assert.ok(seen.has(name), `${name} 소리가 한 번도 안 남`);
  }
});
