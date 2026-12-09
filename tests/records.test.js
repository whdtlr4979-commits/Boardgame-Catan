import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAppsScript } from './gas-mock.js';

const game = (id, seats, extra = {}) => ({ action: 'record', game: { id, mode: 'online', room: 'ABCD', playMs: 1_800_000, turns: 40, seats, ...extra } });
const seat = (name, points, rank, more = {}) => ({ name, isAI: false, points, rank, longestRoad: false, largestArmy: false, ...more });

test('전적 저장소: 게임을 저장하고 같은 게임은 한 번만, 닉네임 시트를 갱신한다', () => {
  const gas = loadAppsScript();
  const r1 = gas.post(game('game0001', [seat('민지', 10, 1, { longestRoad: true }), seat('준호', 7, 2), seat('컴퓨터 A', 5, 3, { isAI: true })]));
  assert.equal(r1.ok, true);
  assert.equal(gas.post(game('game0001', [seat('민지', 10, 1), seat('준호', 7, 2)])).duplicate, true);
  const games = gas.rows('게임');
  assert.deepEqual(games[0], ['게임 ID', '날짜', '방식', '방 코드', '인원', '플레이 시간(초)', '턴 수', '승자']);
  assert.equal(games.length, 2);
  assert.deepEqual(games[1].slice(2), ['온라인', 'ABCD', 3, 1800, 40, '민지']);
  const seats = gas.rows('참가');
  assert.equal(seats.length, 4);
  assert.deepEqual(seats[1].slice(1), ['민지', '', 10, 1, 'O', '']);
  assert.equal(seats[3][2], 'O'); // 컴퓨터 표시
  // 닉네임 시트: 사람만, 게임 수·승리
  gas.post(game('game0002', [seat('준호', 10, 1), seat('민지', 8, 2)], { mode: 'local', room: null }));
  const players = gas.rows('닉네임');
  assert.deepEqual(players.slice(1).map((r) => [r[0], r[3], r[4]]), [['민지', 2, 1], ['준호', 2, 1]]);
});

test('전적 저장소: 내 전적과 순위', () => {
  const gas = loadAppsScript();
  gas.post(game('g-000001', [seat('민지', 10, 1), seat('준호', 7, 2), seat('서연', 6, 3)]));
  gas.post(game('g-000002', [seat('준호', 10, 1), seat('민지', 9, 2), seat('서연', 4, 3)]));
  gas.post(game('g-000003', [seat('민지', 11, 1), seat('서연', 5, 2), seat('컴퓨터 B', 8, 2, { isAI: true })]));
  const st = gas.get({ action: 'stats', name: '민지' }).stats;
  assert.equal(st.games, 3);
  assert.equal(st.wins, 2);
  assert.equal(st.avgPoints, 10);
  assert.equal(st.playSec, 5400);
  assert.equal(st.recent.length, 3);
  const board = gas.get({ action: 'leaderboard' }).leaderboard;
  assert.deepEqual(board.map((r) => [r.name, r.wins, r.games, r.rate]), [['민지', 2, 3, 67], ['준호', 1, 2, 50], ['서연', 0, 3, 0]]);
  assert.equal(gas.get({ action: 'stats', name: '없는사람' }).stats.games, 0);
});

test('전적 저장소: 잘못된 기록은 받지 않고, 수식 같은 이름은 글자로 저장한다', () => {
  const gas = loadAppsScript();
  assert.equal(gas.post(game('x', [seat('a', 10, 1), seat('b', 2, 2)])).ok, false); // 짧은 ID
  assert.equal(gas.post(game('game0009', [seat('a', 99, 1), seat('b', 2, 2)])).ok, false); // 점수 범위
  assert.equal(gas.post(game('game0010', [seat('a', 10, 1)])).ok, false); // 인원
  assert.equal(gas.post(game('game0011', [seat('컴퓨터 A', 10, 1, { isAI: true }), seat('컴퓨터 B', 3, 2, { isAI: true })])).skipped !== undefined, true);
  gas.post(game('game0012', [seat('=HYPERLINK("x")', 10, 1), seat('b', 3, 2)]));
  assert.equal(gas.rows('참가')[1][1].startsWith("'="), true);
  assert.equal(gas.post({ action: 'nope' }).ok, false);
});

test('전적 저장소: 5~6인 게임도 저장한다', () => {
  const gas = loadAppsScript();
  const six = ['가', '나', '다', '라', '마', '바'].map((n, i) => seat(n, 10 - i, i + 1));
  assert.equal(gas.post(game('game6666', six)).ok, true);
  assert.equal(gas.rows('참가').length, 7);
  assert.equal(gas.post(game('game7777', [...six, seat('사', 1, 6)])).ok, false); // 7명은 안 됨
});
