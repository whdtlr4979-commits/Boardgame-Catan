/**
 * 카탄 개척자: 닉네임·게임 기록 저장소 (구글 시트 + Apps Script 웹 앱)
 *
 * 시트에 붙은 Apps Script에 이 파일을 통째로 붙여 넣고 '웹 앱'으로 배포하면,
 * 게임이 그 주소로 기록을 보내고(POST) 전적·순위를 읽어 갑니다(GET).
 * 설정 방법은 apps-script/README.md 를 보세요.
 *
 * 시트 3개는 처음 요청 때 저절로 만들어집니다.
 *   닉네임: 닉네임 | 처음 플레이 | 마지막 플레이 | 게임 수 | 승리
 *   게임:   게임 ID | 날짜 | 방식 | 방 코드 | 인원 | 플레이 시간(초) | 턴 수 | 승자
 *   참가:   게임 ID | 닉네임 | 컴퓨터 | 점수 | 순위 | 최장 교역로 | 최강 기사단
 */

var SHEETS = {
  players: { name: '닉네임', header: ['닉네임', '처음 플레이', '마지막 플레이', '게임 수', '승리'] },
  games: { name: '게임', header: ['게임 ID', '날짜', '방식', '방 코드', '인원', '플레이 시간(초)', '턴 수', '승자'] },
  seats: { name: '참가', header: ['게임 ID', '닉네임', '컴퓨터', '점수', '순위', '최장 교역로', '최강 기사단'] },
};
var NAME_MAX = 10;
var RECENT = 5;
var BOARD_SIZE = 10;

// ---------- 웹 앱 입구 ----------
function doGet(e) {
  var p = (e && e.parameter) || {};
  try {
    if (p.action === 'stats') return json({ ok: true, stats: stats(cleanName(p.name)) });
    if (p.action === 'leaderboard') return json({ ok: true, leaderboard: leaderboard() });
    if (p.action === 'ping') return json({ ok: true });
    return json({ ok: false, error: '알 수 없는 요청입니다.' });
  } catch (err) {
    return json({ ok: false, error: String(err && err.message || err) });
  }
}

function doPost(e) {
  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (data.action === 'record') return json(record(data.game));
    return json({ ok: false, error: '알 수 없는 요청입니다.' });
  } catch (err) {
    return json({ ok: false, error: String(err && err.message || err) });
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- 시트 ----------
function sheet(key) {
  var def = SHEETS[key];
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(def.name);
  if (!sh) {
    sh = ss.insertSheet(def.name);
    sh.appendRow(def.header);
    sh.setFrozenRows(1);
  }
  return sh;
}

// 머리글을 뺀 모든 줄
function rows(key) {
  var values = sheet(key).getDataRange().getValues();
  return values.slice(1);
}

function cleanName(name) {
  var n = String(name == null ? '' : name).replace(/[\u0000-\u001f<>]/g, '').trim();
  // 시트 수식으로 읽히지 않게
  if (/^[=+\-@]/.test(n)) n = "'" + n;
  return n.slice(0, NAME_MAX);
}

function num(v, min, max) {
  var n = Math.round(Number(v));
  if (!isFinite(n) || n < min || n > max) throw new Error('잘못된 값입니다.');
  return n;
}

// ---------- 기록 저장 ----------
// game: { id, mode: 'online'|'local', room, playMs, turns, seats: [{ name, isAI, points, rank, longestRoad, largestArmy }] }
function record(game) {
  if (!game || typeof game !== 'object') throw new Error('기록이 없습니다.');
  var id = String(game.id || '').replace(/[^0-9a-zA-Z_-]/g, '').slice(0, 40);
  if (id.length < 8) throw new Error('게임 ID가 올바르지 않습니다.');
  var mode = game.mode === 'online' ? '온라인' : '이 기기';
  var room = String(game.room || '').replace(/[^A-Z]/g, '').slice(0, 4);
  var playSec = num((game.playMs || 0) / 1000, 0, 7 * 24 * 3600);
  var turns = num(game.turns || 0, 0, 10000);
  var seats = (game.seats || []).map(function (s) {
    return {
      name: cleanName(s.name) || '이름 없음',
      isAI: !!s.isAI,
      points: num(s.points, 0, 30),
      rank: num(s.rank, 1, 6),
      longestRoad: !!s.longestRoad,
      largestArmy: !!s.largestArmy,
    };
  });
  if (seats.length < 2 || seats.length > 6) throw new Error('인원이 올바르지 않습니다.'); // 5~6인 확장판까지
  if (!seats.some(function (s) { return !s.isAI; })) return { ok: true, skipped: '사람 플레이어가 없는 게임은 저장하지 않습니다.' };
  var winner = seats.filter(function (s) { return s.rank === 1; })[0];

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    // 같은 게임을 두 번 보내도(새로고침 등) 한 번만 저장한다
    var done = rows('games').some(function (r) { return String(r[0]) === id; });
    if (done) return { ok: true, duplicate: true };
    var now = new Date();
    sheet('games').appendRow([id, now, mode, room, seats.length, playSec, turns, winner ? winner.name : '']);
    var seatSheet = sheet('seats');
    seats.forEach(function (s) {
      seatSheet.appendRow([id, s.name, s.isAI ? 'O' : '', s.points, s.rank, s.longestRoad ? 'O' : '', s.largestArmy ? 'O' : '']);
    });
    // 닉네임 시트: 사람 플레이어만 (처음·마지막 플레이, 게임 수, 승리)
    var ps = sheet('players');
    var list = rows('players');
    seats.forEach(function (s) {
      if (s.isAI) return;
      var at = -1;
      for (var i = 0; i < list.length; i++) if (String(list[i][0]) === s.name) at = i;
      var win = s.rank === 1 ? 1 : 0;
      if (at < 0) {
        ps.appendRow([s.name, now, now, 1, win]);
        list.push([s.name, now, now, 1, win]);
      } else {
        var r = list[at];
        r[2] = now;
        r[3] = Number(r[3] || 0) + 1;
        r[4] = Number(r[4] || 0) + win;
        ps.getRange(at + 2, 1, 1, 5).setValues([r]);
      }
    });
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

// ---------- 읽기 ----------
function gameMap() {
  var map = {};
  rows('games').forEach(function (r) {
    map[String(r[0])] = { date: r[1] instanceof Date ? r[1].toISOString() : String(r[1]), mode: r[2], players: Number(r[4]), playSec: Number(r[5]), turns: Number(r[6]), winner: String(r[7]) };
  });
  return map;
}

// 한 닉네임의 전적: 게임 수, 승리, 평균 점수, 총 플레이 시간, 최근 게임
function stats(name) {
  if (!name) throw new Error('닉네임을 입력해 주세요.');
  var games = gameMap();
  var mine = rows('seats').filter(function (r) { return String(r[1]) === name && r[2] !== 'O'; });
  var wins = 0;
  var points = 0;
  var playSec = 0;
  var recent = [];
  mine.forEach(function (r) {
    var g = games[String(r[0])] || {};
    if (Number(r[4]) === 1) wins++;
    points += Number(r[3]) || 0;
    playSec += g.playSec || 0;
    recent.push({ date: g.date || '', players: g.players || 0, points: Number(r[3]), rank: Number(r[4]), winner: g.winner || '', playSec: g.playSec || 0, mode: g.mode || '' });
  });
  recent.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
  return {
    name: name,
    games: mine.length,
    wins: wins,
    avgPoints: mine.length ? Math.round((points / mine.length) * 10) / 10 : 0,
    playSec: playSec,
    recent: recent.slice(0, RECENT),
  };
}

// 순위: 사람 플레이어만, 승리 많은 순 → 승률 → 게임 수
function leaderboard() {
  var by = {};
  rows('seats').forEach(function (r) {
    if (r[2] === 'O') return;
    var n = String(r[1]);
    var o = by[n] || (by[n] = { name: n, games: 0, wins: 0, points: 0 });
    o.games++;
    o.points += Number(r[3]) || 0;
    if (Number(r[4]) === 1) o.wins++;
  });
  var list = Object.keys(by).map(function (k) {
    var o = by[k];
    return { name: o.name, games: o.games, wins: o.wins, rate: o.games ? Math.round((o.wins / o.games) * 100) : 0, avgPoints: Math.round((o.points / o.games) * 10) / 10 };
  });
  list.sort(function (a, b) { return b.wins - a.wins || b.rate - a.rate || b.games - a.games; });
  return list.slice(0, BOARD_SIZE);
}
