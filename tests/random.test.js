import { test } from 'node:test';
import assert from 'node:assert/strict';
import { secureInt, secureRandom, randInt, rollDie } from '../js/random.js';
import { Game } from '../js/game.js';

test('암호용 주사위는 1~6만 나오고 고르게 나온다', () => {
  const counts = Array(7).fill(0);
  const N = 60000;
  for (let i = 0; i < N; i++) counts[rollDie(secureRandom)]++;
  assert.equal(counts[0], 0);
  // 카이제곱(자유도 5): 0.1% 유의수준 기준값 20.5
  const e = N / 6;
  const chi = counts.slice(1).reduce((a, c) => a + (c - e) ** 2 / e, 0);
  assert.ok(chi < 20.5, `치우침 의심: ${counts.slice(1)} (χ²=${chi.toFixed(1)})`);
});

test('secureInt는 범위를 지키고, 거절 샘플링 끝부분 값은 버린다', () => {
  const orig = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
  const seq = [255, 252, 253, 7];
  globalThis.crypto.getRandomValues = (arr) => {
    if (arr instanceof Uint8Array) { arr[0] = seq.shift(); return arr; }
    return orig(arr);
  };
  try {
    assert.equal(secureInt(6), 7 % 6); // 255·252·253은 버리고 7 → 1
    assert.equal(seq.length, 0);
  } finally {
    globalThis.crypto.getRandomValues = orig;
  }
  for (const n of [1, 2, 6, 19, 255, 256, 257, 1000, 100000]) {
    for (let i = 0; i < 200; i++) {
      const v = secureInt(n);
      assert.ok(Number.isInteger(v) && v >= 0 && v < n, `${n}: ${v}`);
    }
  }
  for (let i = 0; i < 1000; i++) {
    const x = secureRandom();
    assert.ok(x >= 0 && x < 1);
  }
});

test('시드 난수(테스트용)는 기존처럼 곱해서 쓴다', () => {
  assert.equal(randInt(() => 0.999, 6), 5);
  assert.equal(randInt(() => 0, 6), 0);
});

test('기본 난수로 만든 게임은 암호용 난수로 주사위를 굴린다', () => {
  const game = Game.create({ players: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] });
  assert.equal(game.rng, secureRandom);
  assert.equal(game.state.board.hexes.length, 19);
});
