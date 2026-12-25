// 화면과 게임 진행을 연결하는 컨트롤러
import {
  RESOURCES, RESOURCE_NAMES, COSTS, DEV_NAMES, DEV_DESCRIPTIONS, PLAYER_COLORS, WIN_POINTS, PIECE_LIMITS, EXT_MIN_PLAYERS, MAX_PLAYERS,
} from './constants.js';
import { Game, RuleError, handTotal, resumeClock, tickClock, playTime, newGameId } from './game.js';
import { recordsEnabled, sendRecord, fetchStats, fetchLeaderboard } from './records.js';
import { chooseAction, respondToTrade } from './ai.js';
import { BoardRenderer } from './render.js';
import { iconURL, pieceColors, drawLogo as paintLogo, setArtStyle, loadArtImages, onArtImages, cardArtURL, cardFaceURL } from './art.js';
import { h, $ } from './dom.js';
import { RULES_HTML } from './rules.js';
import { dieEl, startRoll } from './dice.js';
import { p2pSupported, createRoom, joinRoom, OnlineSession, stopHosting } from './net.js';
import { canFullscreen, enterFullscreen, exitFullscreen } from './fullscreen.js';
import { play as playSound, installUnlock, setSoundEnabled, soundForLog } from './sound.js';

const SAVE_KEY = 'pixel-catan-save-v1';
const PREF_KEY = 'pixel-catan-prefs-v1';
const ONLINE_KEY = 'pixel-catan-online-v1';
const DEFAULT_NAMES = ['나', '컴퓨터 1', '컴퓨터 2', '컴퓨터 3', '컴퓨터 4', '컴퓨터 5'];

const app = {
  game: null,
  renderer: null,
  mode: null,
  selected: null,
  hover: null,
  viewer: null,
  aiTimer: null,
  blink: true,
  rolling: false,
  rollShow: null,
  gainRollId: null,
  gainChips: null,
  gainTimer: null,
  tickerKey: null,
  tickerTimer: null,
  viewChain: Promise.resolve(),
  modalOpen: false,
  modalArmed: true,
  prevHand: null,
  dialog: null,
  // 온라인 상태
  net: null,
  room: null,
  stateKey: null,
  seen: null,
  justRolled: false,
  discardSent: null,
  sending: false,
  shownGameOver: false,
  prefs: { speed: 'normal', playerCount: 4, seats: null, sound: true, art: 'table' },
  startView: 'home',
};

// ---------- 저장 ----------
function storage(fn, fallback = null) {
  try {
    return fn(window.localStorage);
  } catch {
    return fallback;
  }
}

function save() {
  if (!app.game || app.net) return;
  tickClock(app.game.state);
  storage((ls) => ls.setItem(SAVE_KEY, JSON.stringify({ state: app.game.state, viewer: app.viewer })));
}

function loadSave() {
  const raw = storage((ls) => ls.getItem(SAVE_KEY));
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    return data?.state?.version === 1 ? data : null;
  } catch {
    return null;
  }
}

function savePrefs() {
  storage((ls) => ls.setItem(PREF_KEY, JSON.stringify(app.prefs)));
}

function loadPrefs() {
  const raw = storage((ls) => ls.getItem(PREF_KEY));
  if (!raw) return;
  try {
    Object.assign(app.prefs, JSON.parse(raw));
  } catch {
    /* 무시 */
  }
}

// ---------- 도우미 ----------
const G = () => app.game;
const S = () => app.game.state;
const color = (p) => PLAYER_COLORS[S().players[p].color];
const humans = () => S().players.map((pl, i) => (pl.isAI ? -1 : i)).filter((i) => i >= 0);
const isHumanTurn = () => !S().players[S().current].isAI && app.viewer === S().current;
const resIcon = (r, size) => h('img', { class: 'px', src: iconURL(r), alt: RESOURCE_NAMES[r], width: size, height: size });

function costIcons(cost) {
  const span = h('span', { class: 'cost' });
  for (const [r, n] of Object.entries(cost)) for (let i = 0; i < n; i++) span.append(resIcon(r, 12));
  return span;
}

let toastTimer = null;
function toast(msg, ms = 1800) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

function aiDelay(base) {
  const f = { slow: 1.6, normal: 1, fast: 0.4 }[app.prefs.speed] ?? 1;
  return base * f;
}

// 창이 열린 직후 이 시간 안에 시작된 누름은 무시한다 (더블클릭의 두 번째 클릭, 휴대폰 탭이 넘어온 클릭)
const MODAL_GUARD_MS = 400;

// ---------- 처음 화면 단계 ----------
// home(메뉴) → local(이 기기에서 새 게임) / online(온라인 대전): 어떤 화면도 스크롤 없이 한 화면에
const START_VIEW_TITLES = { local: '이 기기에서 새 게임', online: '온라인 대전' };
function setStartView(view) {
  app.startView = view;
  $('#start-screen').dataset.view = view;
  $('#start-view-title').textContent = START_VIEW_TITLES[view] || '';
  if (view === 'home') drawLogo();
}

// ---------- 모달 ----------
function openModal(build, { dismissable = false, name = 'misc', wide = false, autofocus = true } = {}) {
  const modal = $('#modal');
  const box = modal.querySelector('.modal-box');
  box.replaceChildren();
  box.classList.toggle('wide', wide);
  box.classList.remove('paged', 'offered');
  // 보드를 탭·더블클릭해서 창이 열리면 그 누름이 창 안의 버튼을 대신 누를 수 있다
  // (휴대폰 브라우저는 손을 뗀 뒤 그 자리로 클릭을 보내고, PC에선 더블클릭의 두 번째 클릭이 창에 닿는다).
  // 그래서 창이 새로 열리고 잠시 뒤 창 안에서 시작된 누름만 받는다 (init의 #modal 클릭 막기)
  if (modal.classList.contains('hidden')) {
    app.modalArmed = false;
    app.modalOpenedAt = performance.now();
  }
  build(box);
  modal.classList.remove('hidden');
  app.modalOpen = true;
  app.dialog = name;
  modal.onclick = dismissable ? (e) => e.target === modal && closeModal() : null;
  const first = box.querySelector('button:not(:disabled)');
  if (autofocus && first && window.matchMedia('(pointer: fine)').matches) first.focus();
}

function closeModal() {
  $('#modal').classList.add('hidden');
  app.modalOpen = false;
  app.dialog = null;
}

// ---------- 시작 화면 ----------
function drawLogo() {
  paintLogo($('#logo'));
  if (!$('#invite-screen').classList.contains('hidden')) paintLogo($('#invite-logo'));
}

function defaultSeats() {
  return DEFAULT_NAMES.map((name, i) => ({ name: i === 0 && app.prefs.onlineName ? app.prefs.onlineName : name, isAI: i !== 0, color: i }));
}

// 말 색 고르기 창: taken = 다른 자리가 쓰는 색 → 그 자리 이름. swap이면 고른 색을 쓰던 자리와 맞바꾼다
function showColorPicker({ title, current, taken, swap = false, onPick, back }) {
  openModal((box) => {
    box.append(h('h2', {}, title));
    const grid = h('div', { class: 'color-grid' });
    PLAYER_COLORS.forEach((c, i) => {
      const owner = taken.get(i);
      grid.append(h('button', {
        type: 'button',
        class: `color-opt${i === current ? ' on' : ''}`,
        disabled: !!owner && !swap,
        'aria-label': `${c.name}${owner ? ` (${owner})` : ''}`,
        onclick: () => onPick(i),
      }, h('i', { style: { background: c.main } }), h('b', {}, c.name), owner ? h('small', {}, owner) : null));
    });
    box.append(grid, swap ? h('p', { class: 'records-note' }, '다른 자리가 쓰는 색을 고르면 서로 바꿔요.') : null,
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: back || closeModal }, '닫기')));
  }, { dismissable: true, autofocus: false });
}

function renderSeats() {
  const list = $('#seat-list');
  list.replaceChildren();
  const seats = app.prefs.seats || defaultSeats();
  app.prefs.seats = seats;
  // 예전 설정(4자리)에서 5~6명을 고르면 자리를 채운다
  const used = new Set(seats.map((s, k) => s.color ?? k));
  while (seats.length < DEFAULT_NAMES.length) {
    const i = seats.length;
    seats.push({ name: DEFAULT_NAMES[i], isAI: true, color: PLAYER_COLORS.findIndex((_, c) => !used.has(c)) });
    used.add(seats[i].color);
  }
  $('#ext-note').classList.toggle('hidden', app.prefs.playerCount < EXT_MIN_PLAYERS);
  // 닉네임을 정해 두었으면 첫 자리의 '나'를 닉네임으로 (전적에 그 이름으로 남는다)
  if (seats[0].name === DEFAULT_NAMES[0] && app.prefs.onlineName) seats[0].name = app.prefs.onlineName;
  for (let i = 0; i < app.prefs.playerCount; i++) {
    const seat = seats[i];
    const input = h('input', { type: 'text', value: seat.name, maxlength: 8, 'aria-label': `플레이어 ${i + 1} 이름` });
    input.addEventListener('input', () => {
      seat.name = input.value;
      savePrefs();
    });
    const sel = h('select', { 'aria-label': `플레이어 ${i + 1} 종류` },
      h('option', { value: 'human', selected: !seat.isAI }, '사람'),
      h('option', { value: 'ai', selected: seat.isAI }, '컴퓨터'));
    sel.addEventListener('change', () => {
      seat.isAI = sel.value === 'ai';
      savePrefs();
    });
    seat.color ??= i;
    const pick = h('button', {
      type: 'button',
      class: 'swatch swatch-btn',
      style: { background: PLAYER_COLORS[seat.color].main },
      title: `말 색: ${PLAYER_COLORS[seat.color].name} (눌러서 바꾸기)`,
      'aria-label': `플레이어 ${i + 1} 말 색 ${PLAYER_COLORS[seat.color].name}, 바꾸기`,
      onclick: () => showColorPicker({
        title: `${seat.name || `플레이어 ${i + 1}`}의 말 색`,
        current: seat.color,
        swap: true,
        taken: new Map(seats.slice(0, app.prefs.playerCount).map((s, k) => [s.color ?? k, k === i ? null : s.name || `플레이어 ${k + 1}`]).filter(([, n]) => n)),
        onPick: (c) => {
          const other = seats.slice(0, app.prefs.playerCount).find((s, k) => k !== i && (s.color ?? k) === c);
          if (other) other.color = seat.color;
          seat.color = c;
          savePrefs();
          closeModal();
          renderSeats();
        },
      }),
    });
    list.append(h('div', { class: 'seat' }, pick, input, sel));
  }
  document.querySelectorAll('#player-count button').forEach((b) => b.classList.toggle('on', Number(b.dataset.n) === app.prefs.playerCount));
}

function showScreen(id) {
  for (const el of document.querySelectorAll('.screen')) el.classList.toggle('hidden', el.id !== id);
  // 게임 화면은 휴대폰에서 가로로만 (세로면 안내 화면이 가린다)
  document.body.classList.toggle('in-game', id === 'game-screen');
}

function showStart() {
  clearTimeout(app.aiTimer);
  closeModal();
  exitFullscreen();
  showScreen('start-screen');
  setStartView('home');
  $('#btn-continue').classList.toggle('hidden', !loadSave());
  $('#btn-rejoin').classList.toggle('hidden', !loadOnlineSession());
  renderSeats();
  drawLogo();
}

function startNewGame() {
  const seats = app.prefs.seats.slice(0, app.prefs.playerCount).map((s, i) => ({
    name: (s.name || '').trim() || DEFAULT_NAMES[i],
    isAI: s.isAI,
    color: s.color ?? i,
  }));
  // 인원을 줄였다 늘리며 색이 겹쳤으면 겹친 자리는 빈 색으로
  const used = new Set();
  for (const s of seats) {
    if (used.has(s.color)) s.color = PLAYER_COLORS.findIndex((_, c) => !used.has(c) && !seats.some((o) => o.color === c));
    used.add(s.color);
  }
  app.game = Game.create({ players: seats });
  app.viewer = null;
  resumeClock(app.game.state);
  enterGame();
}

function continueGame() {
  const data = loadSave();
  if (!data) return;
  app.game = new Game(data.state);
  app.viewer = data.viewer ?? null;
  resumeClock(app.game.state); // 닫혀 있던 동안은 세지 않는다
  enterGame();
}

function enterGame() {
  resetNotices();
  app.mode = null;
  app.selected = null;
  app.prevHand = null;
  app.handKey = null;
  showScreen('game-screen');
  $('#players').style.setProperty('--np', S().players.length);
  // 5~6명: 플레이어 칸을 작게 (휴대폰은 한 줄에 셋)
  $('#game-screen').classList.toggle('many-players', S().players.length >= 5);
  if (humans().length === 1) app.viewer = humans()[0];
  app.gainRollId = S().rollId ?? null;
  app.gainChips = null;
  app.tickerKey = null;
  layout();
  advance();
}

// ---------- 진행 ----------
function schedule(fn, ms) {
  clearTimeout(app.aiTimer);
  app.aiTimer = setTimeout(fn, ms);
}

function advance() {
  if (app.net) {
    onlineAdvance();
    return;
  }
  save();
  const s = S();
  app.mode = null;
  app.selected = null;
  if (s.phase === 'gameOver') {
    refresh();
    showGameOver();
    recordGame();
    return;
  }
  if (s.phase === 'discard') {
    const pending = Object.keys(s.pendingDiscards).map(Number);
    const aiP = pending.find((p) => s.players[p].isAI);
    refresh();
    if (aiP !== undefined) {
      schedule(() => perform(aiP, chooseAction(G(), aiP)), aiDelay(350));
      return;
    }
    ensureViewer(pending[0], () => showDiscardDialog(pending[0]));
    return;
  }
  const cur = s.current;
  if (s.players[cur].isAI) {
    refresh();
    const base = s.phase === 'setup' ? 450 : s.phase === 'roll' || s.phase === 'order' ? 600 : 650;
    schedule(aiStep, aiDelay(base));
    return;
  }
  // 선 정하기는 가릴 손패가 없으니 가림막 없이 바로 넘긴다
  if (s.phase === 'order' && humans().length > 1) app.viewer = cur;
  ensureViewer(cur, () => {
    setHumanMode();
    refresh();
  });
}

function ensureViewer(p, then) {
  if (app.viewer === p || humans().length <= 1) {
    app.viewer = humans().length <= 1 ? humans()[0] ?? null : p;
    then();
    return;
  }
  app.viewer = null;
  refresh();
  const s = S();
  openModal((box) => {
    box.append(
      h('h2', {}, '플레이어 교대'),
      h('div', { class: 'curtain-name', style: { color: color(p).dark } }, `${s.players[p].name}`),
      h('p', {}, s.phase === 'discard' ? '카드를 버릴 차례입니다.' : '당신의 차례입니다. 다른 사람은 화면을 보지 말아 주세요!'),
      h('div', { class: 'modal-actions' }, h('button', {
        class: 'btn primary',
        onclick: () => {
          closeModal();
          app.viewer = p;
          save();
          then();
        },
      }, '준비 완료')),
    );
  });
}

function setHumanMode() {
  const s = S();
  if (s.phase === 'setup') app.mode = s.setup.step === 'settlement' ? 'settlement' : 'road';
  else if (s.phase === 'robber') app.mode = 'robber';
  else if (s.phase === 'roadBuilding') app.mode = 'road';
  else app.mode = null;
}

function aiStep() {
  const s = S();
  const p = s.current;
  if (!s.players[p].isAI || s.phase === 'gameOver') return;
  perform(p, chooseAction(G(), p));
}

function perform(p, action, animated = false) {
  if (!action) return;
  const isRoll = action.type === 'rollDice' || action.type === 'rollOrder';
  if (isRoll && !animated) {
    if (app.rolling || app.sending) return;
    app.rolling = true;
    app.rollShow = startRoll({ speed: rollSpeed() });
    renderDice();
    renderActions();
    setTimeout(() => perform(p, action, true), app.rollShow.tumbleMs);
    return;
  }
  if (app.net) {
    sendOnline(action);
    return;
  }
  const s = S();
  const before = app.viewer !== null ? { ...s.players[app.viewer].resources } : null;
  try {
    G().act(p, action);
  } catch (err) {
    if (err instanceof RuleError) {
      if (s.players[p].isAI) {
        console.warn('AI 행동 실패', action, err.message);
        if (s.phase === 'main') G().act(p, { type: 'endTurn' });
      } else {
        if (app.rollShow) {
          app.rollShow.cancel();
          app.rollShow = null;
        }
        app.rolling = false;
        toast(err.message);
        refresh();
        return;
      }
    } else {
      throw err;
    }
  }
  app.prevHand = before;
  // 주사위는 가운데에서 결과를 보여 준 뒤 화면을 갱신한다
  if (isRoll && app.rollShow) {
    const show = app.rollShow;
    app.rollShow = null;
    const dice = S().dice;
    (dice ? show.land(dice) : Promise.resolve(show.cancel())).then(() => {
      app.rolling = false;
      afterAction(p, action);
      advance();
    });
    return;
  }
  app.rolling = false;
  afterAction(p, action);
  advance();
}

function rollSpeed() {
  return { slow: 1.3, normal: 1, fast: 0.6 }[app.prefs.speed] ?? 1;
}

function afterAction(p, action) {
  const s = S();
  const v = app.viewer;
  if (action.type === 'rollDice' && s.dice && s.dice[0] + s.dice[1] === 7) toast('7! 도둑이 나타났습니다!');
  if (action.type === 'rollOrder' && s.order?.winner !== null && s.order?.winner !== undefined) toast(`${josa(s.players[s.order.winner].name, '이', '가')} 선이에요!`);
  if (action.type === 'moveRobber' && s.lastSteal) {
    const { thief, victim, resource } = s.lastSteal;
    if (thief === v && victim !== undefined) toast(`${s.players[victim].name}에게서 ${josa(RESOURCE_NAMES[resource], '을', '를')} 빼앗았습니다!`);
    // 잃은 사람에게는 안내 창 (같은 기기에서 여럿이 하면 그 사람 차례가 될 때 보여 준다)
    if (victim !== undefined && !s.players[victim].isAI) noticeFor(victim, stealNotice(s, thief, resource));
    s.lastSteal = null;
  }
  if (action.type === 'playDev' && action.card === 'monopoly' && s.lastMonopoly) {
    monopolyEvents(s, s.lastMonopoly, v, (i, n) => !s.players[i].isAI && noticeFor(i, monopolyNotice(s, s.lastMonopoly, n)));
  }
  if (action.type === 'buyDevCard' && s.lastDevBought?.player === v) toast(`발전 카드: [${DEV_NAMES[s.lastDevBought.type]}]`);
}

// ---------- 카드를 잃었을 때 안내 창 ----------
// 받침에 맞는 조사 (한글이 아니면 '이(가)'처럼 둘 다)
function josa(word, withBatchim, without) {
  const last = String(word).trim().slice(-1);
  // 숫자로 끝나면 읽는 소리로 (0 영, 1 일, 3 삼, 6 육, 7 칠, 8 팔은 받침이 있다)
  if (/[0-9]/.test(last)) return word + ('013678'.includes(last) ? withBatchim : without);
  // 영문자로 끝나면 읽는 소리로 (L 엘, M 엠, N 엔, R 알만 받침이 있다)
  if (/[a-z]/i.test(last)) return word + ('LMNR'.includes(last.toUpperCase()) ? withBatchim : without);
  const code = last.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return `${word}${withBatchim}(${without})`;
  return word + (code % 28 ? withBatchim : without);
}

const notices = { queue: [], waiting: {} }; // waiting: 같은 기기 플레이에서 그 사람 차례를 기다리는 안내

function stealNotice(s, thief, resource) {
  const who = s.players[thief].name;
  return {
    title: '도둑에게 카드를 잃었어요',
    text: `${josa(who, '이', '가')} 도둑으로 내 ${resource ? RESOURCE_NAMES[resource] : '카드'} 1장을 가져갔어요.`,
    cards: resource ? { [resource]: 1 } : {},
  };
}

function monopolyNotice(s, m, n) {
  return {
    title: '독점으로 카드를 잃었어요',
    text: `${josa(s.players[m.player].name, '이', '가')} 독점 카드로 ${josa(RESOURCE_NAMES[m.resource], '을', '를')} 모두 가져갔어요. 내 ${RESOURCE_NAMES[m.resource]} ${n}장을 잃었어요.`,
    cards: { [m.resource]: n },
  };
}

// 독점: 쓴 사람과 잃지 않은 사람은 짧은 알림, 잃은 사람은 lost(i, 장수)로 안내 창
function monopolyEvents(s, m, me, lost) {
  const res = RESOURCE_NAMES[m.resource];
  if (m.player === me) toast(`${res} ${m.total}장을 독점했습니다!`);
  else if (me !== null && me !== undefined && !m.lost[me]) toast(`${s.players[m.player].name}: ${res} 독점 (잃은 카드 없음)`);
  for (const [i, n] of Object.entries(m.lost)) lost(Number(i), n);
}

function noticeFor(p, notice) {
  if (app.net) {
    if (p === app.viewer) showNotice(notice);
    return;
  }
  (notices.waiting[p] ||= []).push(notice);
  flushNotices();
}

function flushNotices() {
  const v = app.viewer;
  if (v === null || v === undefined || !notices.waiting[v]?.length) return;
  for (const n of notices.waiting[v].splice(0)) showNotice(n);
}

function showNotice(notice) {
  notices.queue.push(notice);
  if (notices.queue.length === 1) renderNotice();
}

function renderNotice() {
  const n = notices.queue[0];
  const el = $('#notice');
  if (!n) {
    el.classList.add('hidden');
    return;
  }
  const cards = [];
  for (const [r, count] of Object.entries(n.cards)) {
    for (let i = 0; i < Math.min(count, 5); i++) cards.push(h('span', { class: 'lost', 'data-res': r }, resIcon(r, 26)));
    if (count > 5) cards.push(h('span', { class: 'more' }, `+${count - 5}`));
  }
  $('#notice-cards').replaceChildren(...cards);
  $('#notice-title').textContent = n.title;
  $('#notice-text').textContent = n.text;
  el.classList.remove('hidden');
  $('#btn-notice-ok').focus({ preventScroll: true });
}

function closeNotice() {
  notices.queue.shift();
  renderNotice();
}

function resetNotices() {
  notices.queue = [];
  notices.waiting = {};
  renderNotice();
}

// ---------- 화면 갱신 ----------
function refresh() {
  flushNotices();
  if (!app.game) return;
  soundsFromLog();
  renderTopbar();
  renderDice();
  renderTicker();
  renderPlayers();
  renderHand();
  renderActions();
  renderPrompt();
  renderBoard();
}

function applyArtStyle() {
  const style = app.prefs.art === 'flat' ? 'flat' : 'table';
  setArtStyle(style);
  if (style === 'table') loadArtImages();
  app.handKey = null;
}

// 새로 생긴 게임 기록마다 알맞은 효과음을 낸다 (혼자 하기·온라인 모두 같은 길)
function soundsFromLog() {
  const s = S();
  const seq = s.logSeq ?? 0;
  // 다른 게임을 열었거나 처음 보는 상태면 지난 기록은 소리 없이 넘긴다
  // (오래된 저장 게임은 게임 번호가 없어 undefined끼리 같다고 나오므로 app.sfx가 없는 경우를 따로 본다)
  if (!app.sfx || app.sfx.game !== s.id || seq < app.sfx.seq) {
    app.sfx = { game: s.id, seq };
    return;
  }
  if (seq === app.sfx.seq) return;
  const fresh = s.log.filter((e) => (e.seq ?? 0) > app.sfx.seq);
  app.sfx.seq = seq;
  const opts = { viewer: app.viewer, current: s.current, isHuman: (p) => !s.players[p]?.isAI };
  let delay = 0;
  for (const e of fresh) {
    const name = soundForLog(e, opts);
    if (!name) continue;
    playSound(name, undefined, delay);
    delay += 0.14;
  }
}

function boardView() {
  const s = S();
  const view = { blink: app.blink, showRoll: s.phase !== 'setup' && s.dice, hover: app.selected || app.hover };
  if (!isHumanTurn() || app.modalOpen) return view;
  const p = s.current;
  const g = G();
  if (app.mode === 'settlement') view.vertices = g.legalSettlementVertices(p);
  else if (app.mode === 'road') view.edges = g.legalRoadEdges(p);
  else if (app.mode === 'city') view.cityVertices = g.legalCityVertices(p);
  else if (app.mode === 'robber') view.hexes = g.legalRobberHexes();
  if (app.selected?.startsWith('e')) {
    view.ghostEdge = Number(app.selected.slice(1));
    view.ghostColor = s.players[p].color;
  }
  return view;
}

function renderBoard() {
  app.renderer.render(S(), boardView());
}

function phaseLabel(s) {
  switch (s.phase) {
    case 'setup':
      return `초기 배치 ${s.setup.index >= s.players.length ? 2 : 1}/2 · ${s.setup.step === 'settlement' ? '개척지' : '도로'}`;
    case 'order': return s.order.round > 1 ? '선 정하기 (다시)' : '선 정하기';
    case 'roll': return '주사위 굴리기';
    case 'specialBuild': return '특별 건설';
    case 'discard': return `카드 버리기 (${Object.keys(s.pendingDiscards).length}명)`;
    case 'robber': return '도둑 옮기기';
    case 'roadBuilding': return `무료 도로 (${s.freeRoads}개 남음)`;
    case 'main': return '건설 · 교역';
    case 'gameOver': return '게임 끝';
    default: return '';
  }
}

function renderTopbar() {
  const s = S();
  const el = $('#turn-info');
  el.replaceChildren();
  if (s.phase === 'gameOver') {
    el.append(h('span', { class: 'avatar', style: { background: color(s.winner).main } }),
      h('span', { class: 'turn-name' }, `${s.players[s.winner].name} 승리!`));
    return;
  }
  const mine = s.current === app.viewer && !s.players[s.current].isAI;
  el.append(
    h('span', { class: 'avatar', style: { background: color(s.current).main } }),
    h('span', { class: 'turn-name' }, s.phase === 'specialBuild'
      ? (mine ? '나' : s.players[s.current].name)
      : mine ? '나의 차례' : `${s.players[s.current].name}의 차례`),
    h('span', { class: 'phase-chip' }, phaseLabel(s)),
  );
  if (s.turn > 0) el.append(h('span', { class: 'turn-no' }, `${s.turn}턴`));
  renderPlayTime();
}

// ---------- 플레이 시간 ----------
// 혼자 하기: 게임 상태의 시계로 바로 잰다. 온라인: 방장이 보낸 '지금까지' 값에 받은 뒤 흐른 시간을 더한다.
function currentPlayMs() {
  if (!app.game) return 0;
  if (!app.net) return playTime(S());
  const base = app.playBase;
  if (!base) return playTime(S());
  return base.ms + (S().phase === 'gameOver' ? 0 : performance.now() - base.at);
}

function formatPlayTime(ms) {
  const t = Math.floor(ms / 1000);
  const hh = Math.floor(t / 3600);
  const mm = Math.floor((t % 3600) / 60);
  const ss = String(t % 60).padStart(2, '0');
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

function renderPlayTime() {
  const el = $('#play-time');
  if (!app.game) return;
  const text = formatPlayTime(currentPlayMs());
  if (el.dataset.t === text) return;
  el.dataset.t = text;
  el.querySelector('b').textContent = text;
  el.setAttribute('aria-label', `플레이 시간 ${text}`);
}

// 방금 일어난 일 하나만 잠깐 보여 준다 (지난 기록은 남기지 않는다)
function renderTicker() {
  const s = S();
  const el = $('#ticker');
  const last = s.log[s.log.length - 1];
  if (!last || app.rolling) return;
  const key = last.seq ?? `${s.log.length}:${last.text}`;
  if (key === app.tickerKey) return;
  app.tickerKey = key;
  el.replaceChildren(
    h('span', { class: 'dot', style: { background: last.player !== null ? color(last.player).main : 'transparent' } }),
    h('span', { class: 'txt' }, last.text));
  el.classList.remove('show');
  void el.offsetWidth; // 애니메이션 다시 시작
  el.classList.add('show');
  clearTimeout(app.tickerTimer);
  app.tickerTimer = setTimeout(() => el.classList.remove('show'), 5000);
}

function renderDice() {
  const el = $('#dice');
  const s = S();
  el.replaceChildren();
  // 굴리는 동안에는 주사위가 화면 가운데에 있다
  if (!app.rolling && s.dice) el.append(dieEl(s.dice[0], false), dieEl(s.dice[1], true));
}

// 주사위로 받은 자원을 플레이어 칸에 잠깐 띄운다 (생산은 모두에게 공개되는 정보)
function updateGainChips() {
  const s = S();
  if (app.rolling || !s.rollId || s.rollId === app.gainRollId) return;
  app.gainRollId = s.rollId;
  if (!s.lastProduction) return;
  app.gainChips = s.lastProduction;
  clearTimeout(app.gainTimer);
  app.gainTimer = setTimeout(() => {
    app.gainChips = null;
    if (app.game) renderPlayers();
  }, 3200);
}

// 플레이어 카드의 상태 칸: 큰 아이콘과 숫자, 아래에 이름표
function statEl(icon, value, label, title, cls = '', extra = null) {
  return h('div', { class: `stat ${cls}`, title, 'aria-label': `${title}: ${value}` },
    h('span', { class: 'sv' }, h('img', { src: icon, alt: '' }), h('b', {}, value)),
    h('small', {}, label),
    extra);
}

function renderPlayers() {
  const s = S();
  const g = G();
  updateGainChips();
  const wrap = $('#players');
  wrap.replaceChildren();
  s.players.forEach((pl, i) => {
    const pub = g.victoryPoints(i, { includeHidden: false });
    const all = g.victoryPoints(i);
    const showHidden = (i === app.viewer || s.phase === 'gameOver') && all > pub;
    const cards = handTotal(pl.resources);
    const current = i === s.current && s.phase !== 'gameOver';
    const lr = s.longestRoad.holder === i;
    const la = s.largestArmy.holder === i;
    let status = '';
    if (s.phase === 'order') {
      const o = s.order;
      status = o.rolls[i] !== undefined ? `주사위 ${o.rolls[i]}` : !o.contenders.includes(i) ? '' : i === s.current ? '굴리는 중…' : '굴릴 차례 기다림';
    } else if (s.pendingDiscards?.[i]) status = `카드 ${s.pendingDiscards[i]}장 버리는 중`;
    else if (current) status = pl.isAI ? `${phaseLabel(s)} · 생각 중` : phaseLabel(s);
    else if (s.winner === i) status = '승리!';
    const gains = app.gainChips?.[i];
    const gainEls = gains ? RESOURCES.filter((r) => gains[r] > 0).map((r) => h('span', { class: 'gain' }, `+${gains[r]}`, resIcon(r, 16))) : [];
    const card = h('div', { class: `pcard panel${current ? ' current' : ''}${s.winner === i ? ' winner' : ''}` },
      h('div', { class: 'ptop' },
        h('span', { class: 'avatar', style: { background: color(i).main } }),
        h('span', { class: 'nm' }, pl.name),
        app.viewer === i && (app.net || humans().length > 1) ? h('span', { class: 'tag me' }, '나') : null,
        pl.isAI ? h('span', { class: 'tag' }, 'AI') : null,
        s.firstPlayer === i ? h('span', { class: 'tag first', title: '먼저 시작한 사람 (선)' }, '선') : null,
        app.net && !pl.isAI && app.room?.seats[i]?.online === false ? h('span', { class: 'tag off' }, '접속 끊김') : null,
        h('span', { class: 'vp', title: '승리 점수' }, showHidden ? `${pub}+${all - pub}` : `${pub}`, h('small', {}, `/${WIN_POINTS}`))),
      h('div', { class: 'vpbar', title: `${pub} / ${WIN_POINTS}점` },
        h('i', { style: { width: `${Math.min(100, (pub / WIN_POINTS) * 100)}%` } }),
        showHidden ? h('b', { style: { left: `${(pub / WIN_POINTS) * 100}%`, width: `${Math.min(100 - (pub / WIN_POINTS) * 100, ((all - pub) / WIN_POINTS) * 100)}%` } }) : null),
      h('div', { class: 'stats' },
        statEl(iconURL('cards'), cards, '자원', cards > 7 ? '자원 카드 (8장 이상: 7이 나오면 절반을 버려야 해요)' : '자원 카드', cards > 7 ? 'warn' : '', cards > 7 ? h('span', { class: 'plus alert' }, '!') : null),
        statEl(iconURL('devBack'), pl.devCards.length, '발전', '발전 카드'),
        statEl(iconURL('knight'), pl.knights, '기사', la ? '사용한 기사 · 최강 기사단 (+2점)' : '사용한 기사', la ? 'award' : '', la ? h('span', { class: 'plus' }, '+2') : null),
        statEl(iconURL('roadBuilding', { m: color(i).main }), s.longestRoad.lengths[i] ?? 0, '도로', lr ? '가장 긴 도로 · 최장 교역로 (+2점)' : '가장 긴 도로', lr ? 'award' : '', lr ? h('span', { class: 'plus' }, '+2') : null)),
      h('div', { class: `pstatus${status ? '' : ' empty'}` }, status || '\u00a0'),
      gainEls.length ? h('div', { class: 'gains' }, gainEls) : null);
    card.style.setProperty('--pc', color(i).main);
    wrap.append(card);
  });
}

function renderHand() {
  const el = $('#hand');
  const s = S();
  const v = app.viewer;
  // 손패가 그대로면 다시 그리지 않는다 (카드 그림을 새로 만들면 잠깐 깜빡일 수 있다)
  const pl0 = v === null || v === undefined ? null : s.players[v];
  const key = JSON.stringify(pl0 ? [v, pl0.name, pl0.color, pl0.resources, pl0.devCards, s.turn, pl0.settlementsLeft, pl0.citiesLeft, pl0.roadsLeft, humans().length, s.devDeck.length] : [v, humans().length]);
  if (key === app.handKey && !app.prevHand && el.childElementCount) return;
  app.handKey = key;
  el.replaceChildren();
  const supplyPanel = $('#supply-panel');
  supplyPanel.replaceChildren();
  if (v === null || v === undefined) {
    el.append(h('h3', {}, '손패'), h('p', { class: 'hand-note' }, humans().length ? '다음 플레이어를 기다리는 중…' : '관전 모드'));
    return;
  }
  const pl = s.players[v];
  el.append(h('h3', {}, `${pl.name}의 손패 (${handTotal(pl.resources)}장)`));
  const row = h('div', { class: 'hand-row' });
  for (const r of RESOURCES) {
    const n = pl.resources[r];
    const got = app.prevHand && n > app.prevHand[r];
    // 새로 받은 카드는 금색 테두리가 잠깐 반짝인다 ('got': 플레이어 칸의 +1 칩(.gain)과 다른 클래스)
    const cls = `rcard${n === 0 ? ' zero' : ''}${got ? ' got' : ''}`;
    // 보드게임 그림: 카드 한 장을 통째로 보여 주고, 장수는 구석 원에, 이름은 아래 띠에
    const face = cardFaceURL(r);
    if (face) {
      row.append(h('div', { class: cls + ' face', title: RESOURCE_NAMES[r], 'data-res': r, style: { backgroundImage: `url("${face}")` } },
        h('span', { class: 'n' }, n), h('span', { class: 'nm' }, RESOURCE_NAMES[r])));
      continue;
    }
    const art = cardArtURL(r);
    row.append(h('div', { class: cls, title: RESOURCE_NAMES[r], 'data-res': r },
      art ? h('img', { class: 'art', src: art, alt: RESOURCE_NAMES[r] }) : resIcon(r, 28), h('span', { class: 'n' }, n), h('span', { class: 'nm' }, RESOURCE_NAMES[r])));
  }
  el.append(row);
  app.prevHand = null;

  const devs = h('div', { class: 'dev-row' });
  if (pl.devCards.length === 0) devs.append(h('span', { class: 'hand-note' }, '발전 카드 없음'));
  const counts = {};
  for (const c of pl.devCards) {
    const key = c.type + (c.turn >= s.turn && c.type !== 'victoryPoint' ? '_new' : '');
    counts[key] = (counts[key] || 0) + 1;
  }
  for (const [key, n] of Object.entries(counts)) {
    const [type, isNew] = key.split('_');
    devs.append(h('span', { class: `dcard${isNew ? ' new' : ''}`, title: DEV_DESCRIPTIONS[type] },
      h('img', { class: cardArtURL(type) ? 'art' : 'px', src: cardArtURL(type) || iconURL(type), alt: '' }), `${DEV_NAMES[type]}${n > 1 ? ` ×${n}` : ''}`, isNew ? h('span', { class: 'new-tag' }, ' (새 카드)') : null));
  }
  // 남은 발전 카드 (더미에 남은 장수): 늘 오른쪽 끝에 보인다
  const deckLeft = s.devDeck.length;
  const back = cardArtURL('back');
  devs.append(h('span', { class: `deck-left${deckLeft === 0 ? ' empty' : ''}`, title: `발전 카드 더미에 ${deckLeft}장 남음` },
    h('img', { class: back ? 'art' : 'px', src: back || iconURL('devBack'), alt: '남은 발전 카드' }),
    h('span', {}, h('span', { class: 'dl-long' }, '남은 발전 카드 '), String(deckLeft), h('span', { class: 'dl-long' }, '장'))));
  el.append(devs);
  const ports = [];
  for (const r of RESOURCES) {
    const ratio = G().tradeRatio(v, r);
    if (ratio < 4) ports.push(`${RESOURCE_NAMES[r]} ${ratio}:1`);
  }
  // 좁은 화면은 손패 안에, 넓은 PC 화면은 플레이어 상태 아래 칸에 보인다 (CSS가 하나만 보여 준다)
  el.append(renderSupply(pl, color(v)));
  supplyPanel.append(renderSupply(pl, color(v)));
  if (ports.length) el.append(h('div', { class: 'hand-note' }, `항구: ${ports.join(', ')}`));
}

// 남은 말: 아직 놓지 않은 말은 진하게, 이미 놓은 말은 흐린 자국으로 보여 준다
function renderSupply(pl, c) {
  const colors = pieceColors(c);
  const groups = [
    ['settlement', '개척지', pl.settlementsLeft, PIECE_LIMITS.settlement],
    ['city', '도시', pl.citiesLeft, PIECE_LIMITS.city],
    ['road', '도로', pl.roadsLeft, PIECE_LIMITS.road],
  ];
  return h('div', { class: 'supply' },
    h('div', { class: 'supply-title' }, '남은 말'),
    groups.map(([type, name, left, max]) => h('div', { class: `supply-row ${type}`, title: `${name} ${left}개 남음 (전체 ${max}개)` },
      h('span', { class: 'supply-name' }, name, h('b', {}, left)),
      h('span', { class: 'pieces', 'aria-label': `${name} ${left}개 남음` },
        Array.from({ length: max }, (_, n) => h('img', { class: n < left ? 'piece' : 'piece used', src: iconURL(type, colors), alt: '' }))))));
}

// left: 남은 개수 (휴대폰에서는 '남은 말' 칸 대신 버튼 모서리에 보여 준다)
function actionButton(label, { onclick, disabled, cls = '', cost, icon, title, left } = {}) {
  return h('button', { type: 'button', class: `btn ${cls}`, onclick, disabled, title },
    icon ? h('img', { class: 'px', src: icon, alt: '' }) : null, h('span', { class: 'lbl' }, label), cost ? costIcons(cost) : null,
    left !== undefined ? h('span', { class: 'left', title: `${left}개 남음`, 'aria-label': `${left}개 남음` }, left) : null);
}

function renderActions() {
  const el = $('#actions');
  el.replaceChildren();
  const s = S();
  const g = G();
  if (s.phase === 'gameOver') {
    el.append(actionButton('결과 보기', { cls: 'primary wide', onclick: showGameOver }));
    return;
  }
  if (s.phase === 'order' && isHumanTurn() && !app.rolling) {
    const p = s.current;
    el.append(actionButton(s.order.round > 1 ? '다시 굴리기' : '주사위 굴려 선 정하기', { cls: 'primary wide full', icon: iconURL('dice'), onclick: () => perform(p, { type: 'rollOrder' }) }));
    return;
  }
  if (!isHumanTurn() || !['roll', 'main', 'specialBuild'].includes(s.phase) || app.rolling) {
    const cur = s.players[s.current];
    const msg = app.rolling ? '주사위 굴리는 중…' : cur.isAI ? `${cur.name}이(가) 생각 중…` : app.net && s.current !== app.viewer ? `${cur.name}의 차례를 기다리는 중…` : '';
    if (msg) el.append(h('div', { class: 'wide hand-note' }, msg));
    return;
  }
  const p = s.current;
  const playable = g.playableDevCards(p);
  const devBtn = actionButton('발전 카드 사용', {
    icon: iconURL('knight'),
    disabled: playable.length === 0,
    onclick: showDevDialog,
  });
  if (s.phase === 'roll') {
    el.append(actionButton('주사위 굴리기', { cls: 'primary wide', icon: iconURL('dice'), onclick: () => perform(p, { type: 'rollDice' }) }), devBtn);
    return;
  }
  const pl = s.players[p];
  const modeBtn = (mode, label, cost, possible, left) => actionButton(label, {
    cls: app.mode === mode ? 'active' : '',
    cost,
    left,
    disabled: !g.canAfford(p, cost) || !possible,
    onclick: () => {
      app.mode = app.mode === mode ? null : mode;
      app.selected = null;
      refresh();
    },
  });
  const builds = [
    modeBtn('road', '도로', COSTS.road, g.legalRoadEdges(p).length > 0, pl.roadsLeft),
    modeBtn('settlement', '개척지', COSTS.settlement, g.legalSettlementVertices(p).length > 0, pl.settlementsLeft),
    modeBtn('city', '도시', COSTS.city, g.legalCityVertices(p).length > 0, pl.citiesLeft),
    actionButton('카드 구매', {
      cost: COSTS.devCard,
      left: s.devDeck.length,
      disabled: !g.canAfford(p, COSTS.devCard) || s.devDeck.length === 0,
      onclick: () => perform(p, { type: 'buyDevCard' }),
      title: `남은 발전 카드 ${s.devDeck.length}장`,
    }),
  ];
  // 5~6인 특별 건설: 건설과 카드 구매만 (교역·발전 카드 사용은 안 됨)
  if (s.phase === 'specialBuild') {
    el.append(...builds, actionButton('건설 마치기', { cls: 'primary wide full', onclick: () => perform(p, { type: 'endSpecialBuild' }) }));
    return;
  }
  el.append(
    ...builds,
    devBtn,
    actionButton('교역', { disabled: handTotal(pl.resources) === 0, onclick: () => showTradeDialog('bank') }),
    actionButton('턴 종료', { cls: 'primary wide', onclick: () => perform(p, { type: 'endTurn' }) }),
  );
}

function renderPrompt() {
  const el = $('#prompt');
  el.replaceChildren();
  const s = S();
  if (s.phase === 'gameOver') {
    el.textContent = `${s.players[s.winner].name}님이 승리했습니다!`;
    return;
  }
  if (s.phase === 'order') {
    const o = s.order;
    el.textContent = o.round > 1
      ? `동점! ${o.contenders.map((c) => s.players[c].name).join(', ')} 다시 굴려요`
      : '모두 주사위를 굴려 가장 큰 수가 먼저 시작해요';
    return;
  }
  if (!isHumanTurn()) {
    if (s.phase === 'specialBuild') el.textContent = `${josa(s.players[s.current].name, '이', '가')} 특별 건설 중 (${s.special.next === app.viewer ? '내' : s.players[s.special.next].name} 차례 전)`;
    if (s.phase === 'discard') el.textContent = '카드를 버리는 중…';
    else if (canCheer()) el.textContent = `${josa(s.players[s.current].name, '이', '가')} 도둑을 옮기는 중 · 땅을 눌러 추천해 보세요 👍`;
    return;
  }
  const touch = !window.matchMedia('(pointer: fine)').matches;
  const pick = touch ? (app.selected ? '한 번 더 탭하면 확정' : '빛나는 곳을 탭하세요') : '빛나는 곳을 클릭하세요';
  let text = '';
  let cancel = false;
  if (s.phase === 'setup') {
    const round = s.setup.index >= s.players.length ? 2 : 1;
    text = s.setup.step === 'settlement' ? `초기 배치(${round}/2): 개척지를 놓으세요 · ${pick}` : `초기 배치(${round}/2): 개척지에 붙여 도로를 놓으세요`;
  } else if (s.phase === 'robber') text = `도둑을 옮길 지형을 고르세요 · ${pick}`;
  else if (s.phase === 'roadBuilding') text = `무료 도로를 놓으세요 (남은 ${s.freeRoads}개)`;
  else if (s.phase === 'roll') text = '주사위를 굴리세요!';
  else if (app.mode === 'road') (text = `도로를 지을 곳 · ${pick}`), (cancel = true);
  else if (app.mode === 'settlement') (text = `개척지를 지을 곳 · ${pick}`), (cancel = true);
  else if (app.mode === 'city') (text = `도시로 바꿀 개척지 · ${pick}`), (cancel = true);
  else if (s.phase === 'specialBuild') text = `특별 건설: ${s.special.next === app.viewer ? '내' : s.players[s.special.next].name} 차례 전에 건설·카드 구매만 할 수 있어요`;
  else text = '건설하거나 교역한 뒤 턴을 마치세요.';
  el.append(text);
  if (app.selected) el.append(h('button', { class: 'btn small primary cancel', onclick: () => confirmSelection() }, '확정'));
  if (cancel) {
    el.append(h('button', {
      class: 'btn small cancel',
      onclick: () => {
        app.mode = null;
        app.selected = null;
        refresh();
      },
    }, '취소'));
  }
  if (s.phase === 'roadBuilding') {
    el.append(h('button', { class: 'btn small cancel', onclick: () => perform(s.current, { type: 'endRoadBuilding' }) }, '그만 놓기'));
  }
}

// ---------- 보드 입력 ----------
function handlePick(key) {
  if (!key) return;
  const s = S();
  const p = s.current;
  const kind = key[0];
  const id = Number(key.slice(1));
  if (kind === 'v') {
    if (app.mode === 'city') perform(p, { type: 'buildCity', vertex: id });
    else if (s.phase === 'setup') perform(p, { type: 'placeSettlement', vertex: id });
    else perform(p, { type: 'buildSettlement', vertex: id });
  } else if (kind === 'e') {
    if (s.phase === 'setup') perform(p, { type: 'placeRoad', edge: id });
    else perform(p, { type: 'buildRoad', edge: id });
  } else if (kind === 'h') {
    // 상대가 둘 이상 붙어 있으면 카드가 없는 사람까지 보여 주고 직접 고르게 한다
    const targets = G().robberTargets(id, p);
    const victims = G().robberVictims(id, p);
    if (targets.length >= 2 && victims.length >= 1) showVictimDialog(id, targets, victims);
    else perform(p, { type: 'moveRobber', hex: id, victim: victims[0] });
  }
}

function confirmSelection() {
  const key = app.selected;
  app.selected = null;
  handlePick(key);
}

function onBoardPointer(e) {
  if (canCheer() && !app.modalOpen) {
    const key = app.renderer.pick(e.clientX, e.clientY, { hexes: G().legalRobberHexes() });
    if (key) sendCheer(Number(key.slice(1)));
    return;
  }
  if (!isHumanTurn() || app.modalOpen) return;
  const key = app.renderer.pick(e.clientX, e.clientY, boardView());
  if (!key) {
    if (app.selected) {
      app.selected = null;
      refresh();
    }
    return;
  }
  if (e.pointerType === 'mouse' || app.selected === key) {
    app.selected = null;
    handlePick(key);
  } else {
    app.selected = key;
    refresh();
  }
}

function onBoardHover(e) {
  if (e.pointerType !== 'mouse' || !isHumanTurn()) return;
  const key = app.renderer.pick(e.clientX, e.clientY, boardView());
  if (key !== app.hover) {
    app.hover = key;
    renderBoard();
  }
}

// ---------- 대화상자 ----------
function counterGrid({ values, max, min = () => 0, onChange, sub }) {
  const grid = h('div', { class: 'counter-grid' });
  for (const r of RESOURCES) {
    const n = h('span', { class: 'n' }, values[r]);
    const minus = h('button', { type: 'button', 'aria-label': `${RESOURCE_NAMES[r]} 빼기` }, '−');
    const plus = h('button', { type: 'button', 'aria-label': `${RESOURCE_NAMES[r]} 더하기` }, '+');
    const update = () => {
      n.textContent = values[r];
      minus.disabled = values[r] <= min(r);
      plus.disabled = values[r] >= max(r);
    };
    minus.onclick = () => {
      values[r]--;
      onChange();
    };
    plus.onclick = () => {
      values[r]++;
      onChange();
    };
    grid.append(h('div', { class: 'counter' }, resIcon(r, 26), n, h('div', { class: 'row' }, minus, plus), sub ? h('span', { class: 'have' }, sub(r)) : null));
    grid.updaters = (grid.updaters || []).concat(update);
  }
  grid.refresh = () => grid.updaters.forEach((u) => u());
  grid.refresh();
  return grid;
}

function showDiscardDialog(p) {
  const s = S();
  const need = s.pendingDiscards[p];
  const res = s.players[p].resources;
  const values = Object.fromEntries(RESOURCES.map((r) => [r, 0]));
  refresh();
  openModal((box) => {
    const status = h('p', {});
    const ok = h('button', { class: 'btn primary', onclick: () => {
      closeModal();
      app.discardSent = s.rollId;
      perform(p, { type: 'discard', cards: { ...values } });
    } }, '버리기');
    const total = () => RESOURCES.reduce((a, r) => a + values[r], 0);
    const grid = counterGrid({
      values,
      max: (r) => Math.min(res[r], values[r] + need - total()),
      onChange: () => update(),
      sub: (r) => `보유 ${res[r]}`,
    });
    const update = () => {
      grid.refresh();
      status.textContent = `${total()} / ${need}장 선택`;
      ok.disabled = total() !== need;
    };
    box.append(h('h2', {}, `${s.players[p].name}: 카드 ${need}장 버리기`),
      h('p', {}, '7이 나왔고 카드가 8장 이상이라 절반을 버려야 합니다.'), grid, status,
      h('div', { class: 'modal-actions' }, ok));
    update();
  }, { name: 'discard' });
}

function showVictimDialog(hex, targets, victims) {
  const s = S();
  openModal((box) => {
    box.append(h('h2', {}, '누구에게서 빼앗을까요?'));
    const list = h('div', { class: 'response-list' });
    for (const v of targets) {
      const can = victims.includes(v);
      list.append(h('div', { class: 'response' },
        h('span', { class: 'swatch', style: { width: '14px', height: '14px', border: '2px solid #120c08', background: color(v).main } }),
        h('span', { class: 'who' }, `${s.players[v].name} (카드 ${handTotal(s.players[v].resources)}장)`),
        h('button', { class: 'btn small primary', disabled: !can, onclick: () => {
          closeModal();
          perform(s.current, { type: 'moveRobber', hex, victim: v });
        } }, can ? '선택' : '카드 없음')));
    }
    box.append(list, h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: () => {
      closeModal();
      refresh();
    } }, '다른 곳 고르기')));
    // 첫 사람에게 포커스가 가 있으면 Enter·스페이스 한 번에 골라져 버리므로 자동 포커스는 하지 않는다
  }, { autofocus: false });
}

function showDevDialog() {
  const s = S();
  const p = s.current;
  const g = G();
  const playable = g.playableDevCards(p);
  const owned = [...new Set(s.players[p].devCards.map((c) => c.type))].filter((t) => t !== 'victoryPoint');
  openModal((box) => {
    box.append(h('h2', {}, '발전 카드 사용'));
    if (s.devPlayedThisTurn) box.append(h('p', {}, '이번 차례에는 이미 발전 카드를 사용했습니다.'));
    const list = h('div', { class: 'response-list' });
    for (const type of owned) {
      const can = playable.includes(type);
      list.append(h('div', { class: 'response' },
        h('img', { class: 'px', src: iconURL(type), alt: '', width: 24, height: 24 }),
        h('span', { class: 'who' }, DEV_NAMES[type], h('br'), h('small', { style: { fontWeight: 400 } }, can ? DEV_DESCRIPTIONS[type] : '이번 차례에 산 카드는 다음 차례부터 사용 가능')),
        h('button', { class: 'btn small primary', disabled: !can, onclick: () => playDev(type) }, '사용')));
    }
    box.append(list, h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: closeModal }, '닫기')));
  }, { dismissable: true });
}

function playDev(type) {
  const p = S().current;
  if (type === 'knight' || type === 'roadBuilding') {
    closeModal();
    perform(p, { type: 'playDev', card: type });
  } else if (type === 'yearOfPlenty') {
    showYearOfPlenty();
  } else if (type === 'monopoly') {
    showMonopoly();
  }
}

function showYearOfPlenty() {
  const s = S();
  const values = Object.fromEntries(RESOURCES.map((r) => [r, 0]));
  openModal((box) => {
    const total = () => RESOURCES.reduce((a, r) => a + values[r], 0);
    const ok = h('button', { class: 'btn primary', onclick: () => {
      const picks = RESOURCES.flatMap((r) => Array(values[r]).fill(r));
      closeModal();
      perform(s.current, { type: 'playDev', card: 'yearOfPlenty', resources: picks });
    } }, '받기');
    const grid = counterGrid({
      values,
      max: (r) => Math.min(s.bank[r], values[r] + 2 - total()),
      onChange: () => update(),
      sub: (r) => `은행 ${s.bank[r]}`,
    });
    const update = () => {
      grid.refresh();
      ok.disabled = total() !== 2;
    };
    box.append(h('h2', {}, '풍년: 자원 2장 고르기'), grid,
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: showDevDialog }, '뒤로'), ok));
    update();
  });
}

function showMonopoly() {
  const s = S();
  openModal((box) => {
    box.append(h('h2', {}, '독점: 자원 1종류 선언'), h('p', {}, '모든 상대가 그 자원을 전부 당신에게 줍니다.'));
    const grid = h('div', { class: 'counter-grid' });
    for (const r of RESOURCES) {
      grid.append(h('button', { type: 'button', class: 'counter pick', onclick: () => {
        closeModal();
        perform(s.current, { type: 'playDev', card: 'monopoly', resource: r });
      } }, resIcon(r, 26), h('span', { class: 'have' }, RESOURCE_NAMES[r])));
    }
    box.append(grid, h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: showDevDialog }, '뒤로')));
  });
}

// 교역 창 맨 위: 지금 내 손에 있는 카드 (휴대폰에선 창이 손패를 가리므로)
function myHandStrip(p) {
  const res = S().players[p].resources;
  return h('div', { class: 'my-hand', 'aria-label': '내 카드' },
    h('span', { class: 'my-hand-label' }, '내 카드'),
    ...RESOURCES.map((r) => h('span', { class: `mh${res[r] ? '' : ' zero'}`, 'data-res': r, title: RESOURCE_NAMES[r] }, resIcon(r, 18), h('b', {}, res[r]))));
}

function showTradeDialog(tab) {
  const s = S();
  const p = s.current;
  const g = G();
  openModal((box) => {
    const tabs = h('div', { class: 'tabs' },
      h('button', { class: tab === 'bank' ? 'on' : '', onclick: () => showTradeDialog('bank') }, '은행 / 항구'),
      h('button', { class: tab === 'player' ? 'on' : '', onclick: () => showTradeDialog('player') }, '플레이어'));
    box.append(h('h2', {}, '교역'), myHandStrip(p), tabs);
    if (tab === 'bank') buildBankTrade(box, p, g);
    else buildPlayerTrade(box, p, g);
  }, { dismissable: true, wide: true });
}

function buildBankTrade(box, p, g) {
  const s = S();
  const res = s.players[p].resources;
  let give = null;
  let get = null;
  const giveGrid = h('div', { class: 'counter-grid' });
  const getGrid = h('div', { class: 'counter-grid' });
  const ok = h('button', { class: 'btn primary' }, '교환');
  const draw = () => {
    giveGrid.replaceChildren();
    getGrid.replaceChildren();
    for (const r of RESOURCES) {
      const ratio = g.tradeRatio(p, r);
      giveGrid.append(h('button', {
        type: 'button',
        class: `counter pick${give === r ? ' sel' : ''}`,
        disabled: res[r] < ratio,
        onclick: () => {
          give = r;
          if (get === r) get = null;
          draw();
        },
      }, resIcon(r, 26), h('span', { class: 'n' }, `${ratio}:1`), h('span', { class: 'have' }, `보유 ${res[r]}`)));
      getGrid.append(h('button', {
        type: 'button',
        class: `counter pick${get === r ? ' sel' : ''}`,
        disabled: s.bank[r] === 0 || give === r,
        onclick: () => {
          get = r;
          draw();
        },
      }, resIcon(r, 26), h('span', { class: 'have' }, `은행 ${s.bank[r]}`)));
    }
    ok.disabled = !give || !get;
    ok.textContent = give && get ? `${RESOURCE_NAMES[give]} ${g.tradeRatio(p, give)}장 → ${RESOURCE_NAMES[get]} 1장` : '교환';
  };
  ok.onclick = () => {
    ok.disabled = true;
    instantAction({ type: 'bankTrade', give, get })
      .then(() => {
        refresh();
        showTradeDialog('bank');
        toast('교환 완료!', 1000);
      })
      .catch((err) => {
        toast(err.message);
        ok.disabled = false;
      });
  };
  box.append(h('div', { class: 'trade-cols' },
    h('div', {}, h('div', { class: 'section-title' }, '줄 자원'), giveGrid),
    h('div', {}, h('div', { class: 'section-title' }, '받을 자원'), getGrid)),
  h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: () => { closeModal(); refresh(); } }, '닫기'), ok));
  draw();
}

function buildPlayerTrade(box, p, g) {
  const s = S();
  const res = s.players[p].resources;
  const give = Object.fromEntries(RESOURCES.map((r) => [r, 0]));
  const get = Object.fromEntries(RESOURCES.map((r) => [r, 0]));
  const results = h('div', { class: 'response-list' });
  const propose = h('button', { class: 'btn primary' }, '제안하기');
  const update = () => {
    giveGrid.refresh();
    getGrid.refresh();
    const ok = handTotal(give) > 0 && handTotal(get) > 0 && RESOURCES.every((r) => !(give[r] && get[r]));
    propose.disabled = !ok;
    results.replaceChildren();
  };
  const giveGrid = counterGrid({ values: give, max: (r) => res[r], onChange: update, sub: (r) => `보유 ${res[r]}` });
  const getGrid = counterGrid({ values: get, max: () => 9, onChange: update, sub: (r) => `보유 ${res[r]}` });
  // 제안한 뒤에는 고르던 칸 대신 '줄 것 → 받을 것' 한 줄과 응답만 보여 준다 (인원이 많아도 한 화면에)
  const cards = (o) => RESOURCES.filter((r) => o[r] > 0).flatMap((r) => [resIcon(r, 18), h('b', {}, `${o[r]}`)]);
  const summary = h('div', { class: 'offer-summary' });
  const editOffer = () => {
    box.classList.remove('offered');
    results.replaceChildren();
  };
  propose.onclick = () => {
    results.replaceChildren();
    const offer = { give: { ...give }, get: { ...get } };
    if (!app.net) {
      summary.replaceChildren(h('span', { class: 'lab' }, '제안'), ...cards(offer.give), h('span', { class: 'arrow' }, '→'), ...cards(offer.get),
        h('button', { class: 'btn small', onclick: editOffer }, '다시 고르기'));
      box.classList.add('offered');
    }
    if (app.net) {
      propose.disabled = true;
      closeModal();
      app.net.act({ type: 'offerTrade', ...offer }).catch((err) => toast(err.message));
      return;
    }
    s.players.forEach((pl, i) => {
      if (i === p) return;
      const doTrade = () => {
        try {
          g.act(p, { type: 'playerTrade', partner: i, give: offer.give, get: offer.get });
          save();
          closeModal();
          refresh();
          toast(`${pl.name}와(과) 교역 완료!`);
        } catch {
          // 상대 손패를 드러내지 않도록 이유는 말하지 않는다
          toast('교역할 수 없습니다.');
        }
      };
      const row = h('div', { class: 'response' }, h('span', { class: 'who' }, pl.name));
      if (pl.isAI) {
        const yes = respondToTrade(g, i, p, offer.give, offer.get);
        row.append(yes ? h('span', { class: 'ok' }, '수락') : h('span', { class: 'no' }, '거절'));
        if (yes) row.append(h('button', { class: 'btn small primary', onclick: doTrade }, '교역'));
      } else {
        // 같은 기기의 사람 플레이어: 직접 수락 여부를 누른다 (카드가 있는지는 화면에 드러내지 않는다)
        row.append(h('button', { class: 'btn small primary', onclick: doTrade }, `${pl.name} 수락`),
          h('button', { class: 'btn small', onclick: () => row.replaceChildren(h('span', { class: 'who' }, pl.name), h('span', { class: 'no' }, '거절')) }, '거절'));
      }
      results.append(row);
    });
  };
  box.append(h('div', { class: 'trade-cols' },
    h('div', {}, h('div', { class: 'section-title' }, '내가 줄 카드'), giveGrid),
    h('div', {}, h('div', { class: 'section-title' }, '내가 받을 카드'), getGrid)), summary, results,
    h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: () => { closeModal(); refresh(); } }, '닫기'), propose));
  update();
}

function showGameOver() {
  const s = S();
  const g = G();
  const order = s.players.map((_, i) => i).sort((a, b) => g.victoryPoints(b) - g.victoryPoints(a));
  openModal((box) => {
    box.append(h('h2', {}, `${s.players[s.winner].name} 승리!`),
      h('p', {}, `${WIN_POINTS}점을 먼저 달성했습니다. · 플레이 시간 ${formatPlayTime(currentPlayMs())}`));
    const status = recordsEnabled() ? h('p', { class: 'record-status', 'aria-live': 'polite' }) : null;
    const list = h('ol', { class: 'score-list' });
    for (const i of order) {
      const pl = s.players[i];
      const vpCards = pl.devCards.filter((c) => c.type === 'victoryPoint').length;
      const extras = [s.longestRoad.holder === i ? '최장 교역로' : null, s.largestArmy.holder === i ? '최강 기사단' : null, vpCards ? `점수 카드 ${vpCards}` : null].filter(Boolean);
      list.append(h('li', {}, h('span', { class: 'swatch', style: { background: color(i).main } }), h('span', {}, pl.name, extras.length ? h('small', {}, ` (${extras.join(', ')})`) : null), h('span', { class: 'sc' }, `${g.victoryPoints(i)}점`)));
    }
    // 온라인: 방장은 같은 방(같은 코드·자리)으로 대기실에 돌아가 다시 하고, 참가자는 방장을 기다린다
    const online = !!app.net;
    const host = online && app.room?.you === 0;
    const rematch = host ? h('button', { class: 'btn primary', onclick: (e) => {
      e.currentTarget.disabled = true;
      app.net.lobby('rematch').catch((err) => {
        e.currentTarget.disabled = false;
        toast(err.message);
      });
    } }, '같은 방에서 다시하기') : null;
    const wait = online && !host ? h('p', { class: 'hand-note' }, '방장이 다시하기를 누르면 같은 방 대기실로 함께 돌아가요.') : null;
    box.append(list, status, ...(wait ? [wait] : []), h('div', { class: 'modal-actions' },
      h('button', { class: 'btn', onclick: closeModal }, '보드 보기'),
      h('button', { class: online ? 'btn' : 'btn primary', onclick: () => {
        closeModal();
        if (app.net) {
          leaveOnline({ forget: true });
          return;
        }
        storage((ls) => ls.removeItem(SAVE_KEY));
        showStart();
      } }, online ? '방 나가기' : '새 게임'),
      rematch));
  }, { name: 'gameOver' });
  paintRecordStatus();
}

// 주사위 기록: 이번 게임에서 합 2~12가 몇 번 나왔는지 (막대) 와 확률상 예상 횟수 (가는 선)
const ROLL_WAYS = [1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1]; // 합 2~12가 나오는 경우의 수 (36가지 중)
function showRollStats(back) {
  const s = S();
  const counts = s.rollCounts || Array(11).fill(0);
  const total = counts.reduce((a, b) => a + b, 0);
  const expected = ROLL_WAYS.map((w) => (total * w) / 36);
  const max = Math.max(1, ...counts, ...expected);
  const pct = (n) => (total ? `${Math.round((n / total) * 100)}%` : '0%');
  openModal((box) => {
    const info = h('p', { class: 'roll-info', 'aria-live': 'polite' });
    const describe = (i) => {
      const sum = i + 2;
      info.replaceChildren(h('b', {}, `${sum}`), ` 나온 횟수 ${counts[i]}번 (${pct(counts[i])}) · 확률상 ${((ROLL_WAYS[i] / 36) * 100).toFixed(1)}% (약 ${expected[i].toFixed(1)}번)`);
      cols.forEach((c, k) => c.classList.toggle('on', k === i));
    };
    const cols = counts.map((n, i) => {
      const sum = i + 2;
      const col = h('button', {
        type: 'button',
        class: `roll-col${sum === 6 || sum === 8 ? ' hot' : ''}${sum === 7 ? ' seven' : ''}`,
        'aria-label': `${sum}: ${n}번, 확률상 약 ${expected[i].toFixed(1)}번`,
        onclick: () => describe(i),
        onpointerenter: (e) => e.pointerType === 'mouse' && describe(i),
      },
      h('span', { class: 'roll-plot' },
        h('i', { class: 'roll-bar', style: { height: `${(n / max) * 100}%` } }),
        total ? h('i', { class: 'roll-exp', style: { bottom: `${(expected[i] / max) * 100}%` } }) : null),
      h('span', { class: 'roll-sum' }, sum),
      h('span', { class: 'roll-n' }, n));
      return col;
    });
    box.append(
      h('h2', {}, '주사위 기록'),
      h('p', { class: 'roll-sub' }, total ? `이번 게임에서 주사위를 ${total}번 굴렸어요.` : '아직 굴린 주사위가 없어요.',
        s.rollCountsFrom ? ` (${s.rollCountsFrom}턴부터 센 기록)` : ''),
      h('div', { class: 'roll-chart', role: 'group', 'aria-label': '합별로 나온 횟수' }, cols),
      h('div', { class: 'roll-legend', 'aria-hidden': 'true' },
        h('span', {}, h('i', { class: 'lg-bar' }), '나온 횟수'),
        h('span', {}, h('i', { class: 'lg-exp' }), '확률상 예상')),
      info,
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: back || closeModal }, '닫기')));
    // 처음에는 가장 많이 나온 숫자를 설명한다
    if (total) describe(counts.indexOf(Math.max(...counts)));
    else info.textContent = '막대를 누르면 그 숫자가 몇 번 나왔는지 보여 줘요.';
  }, { dismissable: true, autofocus: false });
}

// ---------- 전적 (구글 시트) ----------
// 게임이 끝나면 한 번 저장한다: 혼자 하기는 이 기기, 온라인은 방장 브라우저만 보낸다 (저장소가 같은 게임은 한 번만 받는다)
const recorded = new Map(); // 게임 ID → 'saving' | 'saved' | 오류 메시지

function buildRecord(s, g) {
  const pts = s.players.map((_, i) => g.victoryPoints(i));
  return {
    id: s.id,
    mode: app.net ? 'online' : 'local',
    room: app.net ? app.room?.code ?? app.net.code : null,
    playMs: Math.round(currentPlayMs()),
    turns: s.turn,
    seats: s.players.map((pl, i) => ({
      name: pl.name,
      isAI: pl.isAI,
      points: pts[i],
      // 승자는 1등, 나머지는 점수 순 (같은 점수는 같은 순위)
      rank: i === s.winner ? 1 : 2 + s.players.filter((_, k) => k !== s.winner && k !== i && pts[k] > pts[i]).length,
      longestRoad: s.longestRoad.holder === i,
      largestArmy: s.largestArmy.holder === i,
    })),
  };
}

function recordStatusText() {
  if (!recordsEnabled()) return '';
  const s = S();
  const st = recorded.get(s.id);
  if (app.net && !app.net.room) return '방장 브라우저가 이 게임을 전적에 저장해요.';
  if (st === 'saving') return '전적에 저장하는 중…';
  if (st === 'saved') return '전적에 저장했어요. 처음 화면의 [전적]에서 볼 수 있어요.';
  if (st) return `전적을 저장하지 못했어요: ${st}`;
  return '';
}

function paintRecordStatus() {
  const el = document.querySelector('#modal .record-status');
  if (!el) return;
  const s = S();
  const st = recorded.get(s.id);
  el.replaceChildren(recordStatusText());
  if (st && st !== 'saving' && st !== 'saved') el.append(' ', h('button', { class: 'btn small', onclick: () => recordGame(true) }, '다시 시도'));
}

function recordGame(retry = false) {
  if (!recordsEnabled() || !app.game) return;
  const s = S();
  if (s.phase !== 'gameOver') return;
  if (app.net && !app.net.room) return paintRecordStatus(); // 참가자는 보내지 않는다
  if (!s.id) s.id = newGameId(); // 기록 번호가 없던 예전 게임
  const st = recorded.get(s.id);
  if (st === 'saving' || st === 'saved' || (st && !retry)) return paintRecordStatus();
  if (!s.players.some((pl) => !pl.isAI)) return; // 컴퓨터끼리 한 게임은 저장하지 않는다
  recorded.set(s.id, 'saving');
  paintRecordStatus();
  sendRecord(buildRecord(s, G()))
    .then(() => recorded.set(s.id, 'saved'))
    .catch((err) => recorded.set(s.id, err.message || '알 수 없는 오류'))
    .finally(() => paintRecordStatus());
}

const fmtDate = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()}`;
};
const fmtDuration = (sec) => {
  const m = Math.round(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m}분`;
};

function showRecords(tab = 'me') {
  openModal((box) => {
    box.classList.add('records');
    const tabs = h('div', { class: 'tabs' },
      h('button', { type: 'button', class: tab === 'me' ? 'on' : '', onclick: () => showRecords('me') }, '내 전적'),
      h('button', { type: 'button', class: tab === 'board' ? 'on' : '', onclick: () => showRecords('board') }, '순위'));
    const body = h('div', { class: 'records-body' });
    box.append(h('h2', {}, '전적'), tabs, body,
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: closeModal }, '닫기')));
    if (tab === 'me') renderMyRecords(body);
    else renderLeaderboard(body);
  }, { dismissable: true, autofocus: false });
}

function renderMyRecords(body) {
  const input = h('input', { type: 'text', maxlength: 10, value: app.prefs.onlineName || (app.prefs.seats?.[0]?.name !== DEFAULT_NAMES[0] ? app.prefs.seats?.[0]?.name || '' : ''), placeholder: '닉네임', 'aria-label': '닉네임', enterkeyhint: 'search', autocomplete: 'nickname' });
  const out = h('div', { class: 'records-out' });
  const look = async () => {
    const name = input.value.trim();
    if (!name) {
      out.replaceChildren(h('p', { class: 'records-note' }, '닉네임을 입력하고 [보기]를 누르세요. 온라인 대전의 이름, 이 기기 게임의 첫 자리 이름으로 쓰여요.'));
      return;
    }
    app.prefs.onlineName = name;
    savePrefs();
    out.replaceChildren(h('p', { class: 'records-note' }, '불러오는 중…'));
    try {
      const st = await fetchStats(name);
      if (!out.isConnected) return;
      if (!st.games) {
        out.replaceChildren(h('p', { class: 'records-note' }, `${name}의 기록이 아직 없어요. 게임을 끝까지 하면 저절로 저장돼요.`));
        return;
      }
      const tile = (v, label) => h('div', { class: 'rec-tile' }, h('b', {}, v), h('small', {}, label));
      out.replaceChildren(
        h('div', { class: 'rec-tiles' },
          tile(`${st.games}`, '게임'),
          tile(`${st.wins}승`, `승률 ${Math.round((st.wins / st.games) * 100)}%`),
          tile(`${st.avgPoints}`, '평균 점수'),
          tile(st.playSec >= 3600 ? `${(st.playSec / 3600).toFixed(1)}시간` : `${Math.round(st.playSec / 60)}분`, '총 플레이')),
        h('div', { class: 'rec-recent' },
          h('div', { class: 'rec-title' }, '최근 게임'),
          h('ol', {}, st.recent.map((r) => h('li', { class: r.rank === 1 ? 'win' : '' },
            h('span', { class: 'd' }, fmtDate(r.date)),
            h('span', { class: 'r' }, r.rank === 1 ? '승리' : `${r.rank}등`),
            h('span', { class: 'p' }, `${r.points}점`),
            h('span', { class: 'm' }, `${r.players}명 · ${fmtDuration(r.playSec)}`))))));
    } catch (err) {
      if (out.isConnected) out.replaceChildren(h('p', { class: 'records-note error' }, err.message));
    }
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && look());
  body.append(h('div', { class: 'join-row rec-name' }, input, h('button', { class: 'btn primary', onclick: look }, '보기')), out);
  look();
}

async function renderLeaderboard(body) {
  body.append(h('p', { class: 'records-note' }, '불러오는 중…'));
  try {
    const list = await fetchLeaderboard();
    if (!body.isConnected) return;
    if (!list.length) {
      body.replaceChildren(h('p', { class: 'records-note' }, '아직 저장된 게임이 없어요.'));
      return;
    }
    const me = app.prefs.onlineName;
    body.replaceChildren(h('ol', { class: 'rec-board' },
      h('li', { class: 'head', 'aria-hidden': 'true' }, h('span', {}, ''), h('span', {}, '닉네임'), h('span', {}, '승'), h('span', {}, '게임'), h('span', {}, '승률')),
      list.map((r, i) => h('li', { class: r.name === me ? 'me' : '' },
        h('span', { class: 'n' }, `${i + 1}`), h('span', { class: 'who' }, r.name), h('span', {}, `${r.wins}`), h('span', {}, `${r.games}`), h('span', {}, `${r.rate}%`)))));
  } catch (err) {
    if (body.isConnected) body.replaceChildren(h('p', { class: 'records-note error' }, err.message));
  }
}

function showCostTable() {
  openModal((box) => {
    const row = (icon, name, cost, note) => h('tr', {},
      h('td', {}, h('img', { class: 'px', src: icon, alt: '' })), h('td', {}, h('b', {}, name), note ? h('br') : null, note ? h('small', {}, note) : null),
      h('td', {}, ...Object.entries(cost).flatMap(([r, n]) => Array(n).fill(0).map(() => resIcon(r, 18)))));
    box.append(h('h2', {}, '건설 비용'), h('table', { class: 'cost-table' },
      row(iconURL('roadBuilding', { m: '#c88a4a' }), '도로', COSTS.road, '0점'),
      row(iconURL('settlement', pieceColors(PLAYER_COLORS[0])), '개척지', COSTS.settlement, '1점'),
      row(iconURL('city', pieceColors(PLAYER_COLORS[0])), '도시', COSTS.city, '2점 · 자원 2배'),
      row(iconURL('devBack'), '발전 카드', COSTS.devCard, '')),
    h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: closeModal }, '닫기')));
  }, { dismissable: true });
}

function showRules(back) {
  openModal((box) => {
    const body = h('div', { class: 'rules-body', html: RULES_HTML });
    const close = h('button', { class: 'btn', onclick: back || closeModal }, '닫기');
    box.append(h('h2', {}, '게임 규칙'), body);
    // 스크롤 대신 화면 크기에 맞춰 쪽으로 나누고, 넘기기 버튼이나 밀기로 본다
    box.classList.add('paged');
    const prev = h('button', { class: 'btn', 'aria-label': '이전 쪽' }, '이전');
    const next = h('button', { class: 'btn', 'aria-label': '다음 쪽' }, '다음');
    const count = h('span', { class: 'page-no', 'aria-live': 'polite' });
    box.append(h('div', { class: 'modal-actions pager' }, prev, count, next, close));
    const GAP = 28;
    let page = 0;
    let pages = 1;
    const paint = () => {
      if (!body.isConnected) {
        window.removeEventListener('resize', paint);
        return;
      }
      const w = body.clientWidth;
      const rules = body.firstElementChild;
      rules.style.columnWidth = `${w}px`;
      rules.style.columnGap = `${GAP}px`;
      pages = Math.max(1, Math.round((rules.scrollWidth + GAP) / (w + GAP)));
      page = Math.min(page, pages - 1);
      body.scrollLeft = page * (w + GAP);
      count.textContent = `${page + 1} / ${pages}`;
      prev.disabled = page === 0;
      next.disabled = page === pages - 1;
    };
    const go = (d) => {
      page = Math.max(0, Math.min(pages - 1, page + d));
      paint();
    };
    prev.onclick = () => go(-1);
    next.onclick = () => go(1);
    let x0 = null;
    body.addEventListener('pointerdown', (e) => { x0 = e.clientX; });
    body.addEventListener('pointerup', (e) => {
      if (x0 === null) return;
      const dx = e.clientX - x0;
      x0 = null;
      if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1);
    });
    window.addEventListener('resize', paint);
    requestAnimationFrame(paint);
    document.fonts?.ready.then(paint);
  }, { dismissable: true });
}

function showMenu() {
  openModal((box) => {
    const speeds = { slow: '느림', normal: '보통', fast: '빠름' };
    const speedSeg = h('div', { class: 'seg' }, ...Object.entries(speeds).map(([k, label]) => h('button', {
      type: 'button',
      class: app.prefs.speed === k ? 'on' : '',
      onclick: () => {
        app.prefs.speed = k;
        savePrefs();
        showMenu();
      },
    }, label)));
    const artSeg = h('div', { class: 'seg' }, ...[['table', '보드게임'], ['flat', '단순']].map(([v, label]) => h('button', {
      type: 'button',
      class: (app.prefs.art === 'flat' ? 'flat' : 'table') === v ? 'on' : '',
      onclick: () => {
        app.prefs.art = v;
        savePrefs();
        applyArtStyle();
        refresh();
        showMenu();
      },
    }, label)));
    const soundSeg = h('div', { class: 'seg' }, ...[[true, '켜기'], [false, '끄기']].map(([on, label]) => h('button', {
      type: 'button',
      class: (app.prefs.sound !== false) === on ? 'on' : '',
      onclick: () => {
        app.prefs.sound = on;
        setSoundEnabled(on);
        savePrefs();
        if (on) playSound('turn');
        showMenu();
      },
    }, label)));
    // 온라인: 방장은 접속이 끊긴 사람 자리를 컴퓨터에게 넘길 수 있다
    const takeovers = [];
    if (app.net && app.room?.you === 0 && S().phase !== 'gameOver') {
      app.room.seats.forEach((seat, i) => {
        if (i === 0 || seat.isAI || seat.online) return;
        takeovers.push(h('button', { class: 'btn', onclick: () => {
          app.net.lobby('takeover', { seat: i }).then(() => closeModal()).catch((err) => toast(err.message));
        } }, `${seat.name} 자리를 컴퓨터로 대체`));
      });
    }
    box.append(h('h2', {}, app.net ? `메뉴 · 방 ${app.room?.code ?? ''}` : '메뉴'),
      h('div', { class: 'menu-settings' },
        app.net ? null : h('div', { class: 'setting-row' }, h('span', { class: 'label' }, '컴퓨터 속도'), speedSeg),
        h('div', { class: 'setting-row' }, h('span', { class: 'label' }, '효과음'), soundSeg),
        h('div', { class: 'setting-row' }, h('span', { class: 'label' }, '그림'), artSeg)),
      h('div', { class: 'start-actions' },
        h('button', { class: 'btn primary', onclick: () => { closeModal(); advance(); } }, '계속하기'),
        ...takeovers,
        h('button', { class: 'btn', onclick: () => showRollStats(showMenu) }, '주사위 기록'),
        // 전체 화면 켜기·끄기 (게임을 시작할 때 저절로 켜지만, 다른 앱에 다녀오며 풀렸거나 끄고 싶을 때)
        canFullscreen() ? h('button', { class: 'btn', onclick: () => {
          closeModal();
          if (document.fullscreenElement) exitFullscreen();
          else enterFullscreen();
          if (!app.net) advance();
        } }, document.fullscreenElement ? '전체 화면 끄기' : '전체 화면으로') : null,
        h('button', { class: 'btn', onclick: showCostTable }, '건설 비용'),
        h('button', { class: 'btn', onclick: () => showRules(showMenu) }, '게임 규칙'),
        h('button', { class: 'btn danger', onclick: () => {
          closeModal();
          if (app.net) {
            leaveOnline({ forget: false });
            return;
          }
          save();
          showStart();
        } }, app.net ? '나가기 (나중에 다시 참가 가능)' : '처음 화면으로')));
  });
  if (!app.net) clearTimeout(app.aiTimer);
}

// ---------- 온라인 ----------
function loadOnlineSession() {
  const raw = storage((ls) => ls.getItem(ONLINE_KEY));
  try {
    const data = raw ? JSON.parse(raw) : null;
    return data?.code && data?.token ? data : null;
  } catch {
    return null;
  }
}

function saveOnlineSession(data) {
  storage((ls) => ls.setItem(ONLINE_KEY, JSON.stringify(data)));
}

function forgetOnlineSession() {
  storage((ls) => ls.removeItem(ONLINE_KEY));
}

// 즉시 처리되는 행동 (은행 교역): 로컬은 바로 적용, 온라인은 방장의 응답을 기다린다
function instantAction(action) {
  if (app.net) return app.net.act(action);
  return new Promise((resolve) => {
    G().act(S().current, action);
    save();
    resolve();
  });
}

function sendOnline(action) {
  if (app.sending) return;
  app.sending = true;
  if (action.type === 'rollDice' || action.type === 'rollOrder') app.justRolled = true;
  app.net.act(action)
    .catch((err) => {
      app.justRolled = false;
      app.discardSent = null;
      if (app.rollShow) {
        app.rollShow.cancel();
        app.rollShow = null;
        app.rolling = false;
      }
      toast(err.message);
      onlineAdvance();
    })
    .finally(() => {
      app.sending = false;
    });
}

function setNetStatus(status, message) {
  const el = $('#net-status');
  if (status === 'gone') {
    leaveOnline({ forget: true, message: message || '방에 연결할 수 없습니다.' });
    return;
  }
  el.classList.toggle('hidden', status === 'online');
  el.classList.toggle('bad', status !== 'online');
  el.textContent = status === 'online' ? '' : '재연결 중…';
  const lobbyStatus = $('#lobby-status');
  if (status !== 'online' && !$('#lobby-screen').classList.contains('hidden')) lobbyStatus.textContent = '방장과 다시 연결하는 중…';
}

function connectOnline(code, token, name) {
  if (app.net) app.net.close();
  saveOnlineSession({ code, token, name });
  app.room = null;
  app.game = null;
  app.seen = null;
  app.stateKey = null;
  app.shownGameOver = false;
  resetChat();
  cheers.seen = null;
  app.net = new OnlineSession(code, token, { onView, onStatus: setNetStatus });
  app.net.connect();
  $('#btn-chat').classList.remove('hidden');
}

// 온라인 게임 하나에 딸린 화면 상태를 비운다 (같은 방에서 다시 할 때)
function resetOnlineGame() {
  app.game = null;
  app.seen = null;
  app.stateKey = null;
  app.shownGameOver = false;
  app.sfx = null;
  app.handKey = null;
  app.prevHand = null;
  app.discardSent = null;
  app.mode = null;
  app.selected = null;
  resetNotices();
}

function leaveOnline({ forget = false, message } = {}) {
  const code = app.net?.code ?? loadOnlineSession()?.code;
  if (app.net) app.net.close();
  // 방장이 방을 끝내면 참가자들에게 알리고 방을 닫는다 (나중에 돌아올 때는 방을 계속 열어 둔다)
  if (forget && code) stopHosting(code);
  app.net = null;
  app.room = null;
  app.game = null;
  if (forget) forgetOnlineSession();
  $('#net-status').classList.add('hidden');
  $('#btn-chat').classList.add('hidden');
  resetChat();
  resetNotices();
  clearInviteParam();
  showStart();
  if (message) toast(message, 2600);
}

// ---------- 도둑 추천 (따봉) ----------
// 온라인에서 다른 사람이 도둑을 옮길 때, 나머지 플레이어는 지형을 눌러 '여기!'를 보낼 수 있다.
// 누를 때마다 그 지형에서 따봉이 튀어 오르고, 모두의 화면에 보인다 (누른 사람 색 점과 함께).
const cheers = { seen: null, you: null };

function canCheer() {
  if (!app.net || !app.game) return false;
  const s = S();
  return s.phase === 'robber' && app.viewer !== null && app.viewer !== undefined && app.viewer !== s.current;
}

function sendCheer(hex) {
  popCheer(hex, app.viewer); // 내 따봉은 바로 보여 준다
  app.net.cheer(hex).catch(() => {});
}

function updateCheers(view) {
  if (!Array.isArray(view?.cheers)) return;
  cheers.you = view.you ?? cheers.you;
  const last = view.cheers.at(-1)?.id ?? 0;
  // 처음 받은 목록(접속 전 것)은 다시 띄우지 않는다
  if (cheers.seen === null) {
    cheers.seen = last;
    return;
  }
  for (const c of view.cheers) if (c.id > cheers.seen && c.seat !== cheers.you) popCheer(c.hex, c.seat);
  cheers.seen = Math.max(cheers.seen, last);
}

function popCheer(hex, seat) {
  if (!app.game || $('#game-screen').classList.contains('hidden')) return;
  playSound('pop');
  const wrap = $('#board-wrap');
  const hx = G().T.hexes[hex];
  const at = app.renderer.toClient(hx.x, hx.y);
  const base = wrap.getBoundingClientRect();
  const el = h('span', { class: 'cheer', 'aria-hidden': 'true' },
    h('b', {}, '👍'),
    h('i', { style: { background: color(seat).main } }));
  // 같은 곳을 연달아 눌러도 겹치지 않게 조금씩 흩뜨린다
  const jx = (Math.random() - 0.5) * 18;
  el.style.left = `${at.x - base.left + jx}px`;
  el.style.top = `${at.y - base.top}px`;
  el.style.setProperty('--tilt', `${Math.round((Math.random() - 0.5) * 24)}deg`);
  el.addEventListener('animationend', () => el.remove());
  setTimeout(() => el.remove(), 1600); // '동작 줄이기' 설정으로 애니메이션이 없을 때도 지운다
  wrap.append(el);
}

// ---------- 채팅 ----------
const QUICK_CHAT = ['안녕하세요!', '좋아요', '잘했어요!', 'ㅋㅋㅋ', 'ㅠㅠ', '복수함', '매너', '개꿀~', '한 판 더?'];
const chat = { log: [], seen: null, you: null, open: false, popTimer: null };

function resetChat() {
  chat.log = [];
  chat.seen = null;
  chat.you = null;
  closeChat();
  updateChatBadges();
}

// 방장이 보낸 화면마다 들어 있는 최근 메시지 목록을 반영한다 (주사위 연출을 기다리지 않고 바로)
function updateChat(view) {
  if (!Array.isArray(view?.chat)) return;
  chat.log = view.chat;
  chat.you = view.you ?? chat.you;
  const last = chat.log.at(-1)?.id ?? 0;
  // 처음 받은 목록(지난 대화)은 알림 없이 읽은 것으로 친다
  if (chat.seen === null) chat.seen = last;
  const fresh = chat.log.filter((m) => m.id > chat.seen && m.seat !== chat.you);
  if (fresh.length) playSound('pop');
  if (chat.open) {
    chat.seen = last;
    renderChatLog();
  } else if (fresh.length) {
    popChat(fresh.at(-1));
  }
  updateChatBadges();
}

function unreadChat() {
  return chat.seen === null ? 0 : chat.log.filter((m) => m.id > chat.seen && m.seat !== chat.you).length;
}

function updateChatBadges() {
  const n = chat.open ? 0 : unreadChat();
  for (const el of document.querySelectorAll('.chat-count')) {
    el.textContent = n > 9 ? '9+' : String(n);
    el.classList.toggle('hidden', n === 0);
  }
}

function chatColor(seat) {
  const pl = app.game?.state?.players?.[seat];
  return (pl ? PLAYER_COLORS[pl.color] : PLAYER_COLORS[app.room?.seats?.[seat]?.color ?? seat])?.main ?? '#999';
}

function renderChatLog() {
  const list = $('#chat-log');
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  list.replaceChildren(...(chat.log.length ? chat.log.map((m) => h('li', { class: m.seat === chat.you ? 'mine' : '' },
    m.seat === chat.you ? null : h('span', { class: 'who' }, h('i', { style: { background: chatColor(m.seat) } }), m.name),
    h('span', { class: 'msg' }, m.text))) : [h('li', { class: 'empty' }, '아직 대화가 없어요. 인사를 건네 보세요!')]));
  if (atBottom || !list.dataset.scrolled) list.scrollTop = list.scrollHeight;
}

function popChat(m) {
  const el = $('#chat-pop');
  el.replaceChildren(h('b', {}, m.name), m.text);
  el.classList.add('hidden');
  void el.offsetWidth; // 애니메이션을 처음부터 다시
  el.classList.remove('hidden');
  clearTimeout(chat.popTimer);
  chat.popTimer = setTimeout(() => el.classList.add('hidden'), 3300);
}

function openChat() {
  if (!app.net) return;
  chat.open = true;
  chat.seen = chat.log.at(-1)?.id ?? 0;
  $('#chat-panel').classList.remove('hidden');
  $('#chat-pop').classList.add('hidden');
  delete $('#chat-log').dataset.scrolled;
  renderChatLog();
  updateChatBadges();
  // 손가락 기기는 키보드가 화면을 가리지 않도록 바로 입력하지 않는다
  if (!window.matchMedia('(pointer: coarse)').matches) $('#chat-input').focus();
}

function closeChat() {
  chat.open = false;
  $('#chat-panel').classList.add('hidden');
  updateChatBadges();
}

async function sendChat(text) {
  const msg = String(text || '').trim();
  if (!msg || !app.net) return;
  try {
    await app.net.say(msg);
  } catch (err) {
    toast(err.message);
  }
}

function setupChat() {
  $('#btn-chat').addEventListener('click', () => (chat.open ? closeChat() : openChat()));
  $('#btn-lobby-chat').addEventListener('click', () => (chat.open ? closeChat() : openChat()));
  $('#btn-chat-close').addEventListener('click', closeChat);
  $('#chat-log').addEventListener('scroll', (e) => (e.currentTarget.dataset.scrolled = '1'), { passive: true });
  $('#chat-quick').replaceChildren(...QUICK_CHAT.map((t) => h('button', { type: 'button', onclick: () => sendChat(t) }, t)));
  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#chat-input');
    const text = input.value;
    input.value = '';
    sendChat(text);
  });
}

// 방장에게서 온 화면 상태는 순서대로 처리한다 (주사위 연출이 끝날 때까지 다음 상태를 기다림)
function onView(view) {
  if (typeof view?.playMs === 'number') app.playBase = { ms: view.playMs, at: performance.now() };
  updateChat(view);
  updateCheers(view);
  app.viewChain = app.viewChain.then(() => handleView(view)).catch((err) => console.error(err));
}

async function handleView(view) {
  if (app.net && view.started && app.game && app.seen && view.state?.rollId !== app.seen.roll && view.state?.dice) {
    let show = app.rollShow;
    app.rollShow = null;
    if (!show) {
      app.rolling = true;
      show = startRoll();
      renderDice();
      renderActions();
      await new Promise((r) => setTimeout(r, show.tumbleMs));
    }
    await show.land(view.state.dice);
    app.rolling = false;
  }
  applyView(view);
}

function applyView(view) {
  if (!app.net) return;
  if (view.removed || view.closed) {
    leaveOnline({ forget: true, message: view.closed ? '방장이 방을 닫았습니다.' : '방에서 나왔습니다.' });
    return;
  }
  app.room = view;
  if (!view.started) {
    // 방장이 '같은 방에서 다시하기'를 누르면 끝난 게임을 비우고 대기실로 돌아간다
    if (app.game) resetOnlineGame();
    renderLobby();
    return;
  }
  const prev = app.game?.state ?? null;
  app.game = new Game(view.state);
  app.viewer = view.you;
  if ($('#game-screen').classList.contains('hidden')) {
    closeModal();
    // 대기실에서 열어 둔 채팅 창은 게임이 시작되면 닫아 보드를 보여 준다
    if (!$('#lobby-screen').classList.contains('hidden')) closeChat();
    enterGame();
    onlineEvents(null, view.state);
    return;
  }
  onlineEvents(prev, view.state);
  onlineAdvance();
}

// 새 상태에서 주사위·강탈·카드 구매 알림을 찾는다
function onlineEvents(prev, s) {
  const me = app.viewer;
  if (!app.seen) {
    app.seen = { roll: s.rollId, steal: s.lastSteal?.id, dev: s.lastDevBought?.id, mono: s.lastMonopoly?.id };
    return;
  }
  if (prev) app.prevHand = { ...prev.players[me].resources };
  if (s.rollId !== app.seen.roll) {
    app.seen.roll = s.rollId;
    app.justRolled = false;
    if (s.dice && s.dice[0] + s.dice[1] === 7 && s.rollId !== s.order?.rollId) toast('7! 도둑이 나타났습니다!');
    if (s.order?.rollId === s.rollId && s.order.winner !== null) toast(`${josa(s.players[s.order.winner].name, '이', '가')} 선이에요!`);
  }
  if (s.lastSteal && s.lastSteal.id !== app.seen.steal) {
    app.seen.steal = s.lastSteal.id;
    const { thief, victim, resource } = s.lastSteal;
    if (resource && thief === me) toast(`${s.players[victim].name}에게서 ${josa(RESOURCE_NAMES[resource], '을', '를')} 빼앗았습니다!`);
    else if (victim === me) showNotice(stealNotice(s, thief, resource));
  }
  if (s.lastMonopoly && s.lastMonopoly.id !== app.seen.mono) {
    app.seen.mono = s.lastMonopoly.id;
    monopolyEvents(s, s.lastMonopoly, me, (i, n) => i === me && showNotice(monopolyNotice(s, s.lastMonopoly, n)));
  }
  if (s.lastDevBought && s.lastDevBought.id !== app.seen.dev) {
    app.seen.dev = s.lastDevBought.id;
    if (s.lastDevBought.player === me && s.lastDevBought.type) toast(`발전 카드: [${DEV_NAMES[s.lastDevBought.type]}]`);
  }
}

function onlineAdvance() {
  if (!app.game) return;
  const s = S();
  const me = app.viewer;
  const key = [s.phase, s.current, s.turn, s.setup.index, s.setup.step, s.freeRoads].join('|');
  if (key !== app.stateKey) {
    app.stateKey = key;
    app.selected = null;
    if (isHumanTurn()) setHumanMode();
    else app.mode = null;
  }
  if (!isHumanTurn()) app.mode = null;

  if (s.phase === 'gameOver') {
    refresh();
    if (!app.shownGameOver) {
      app.shownGameOver = true;
      showGameOver();
    }
    recordGame();
    return;
  }

  // 7: 각자 동시에 버린다
  if (s.pendingDiscards[me] && app.discardSent !== s.rollId) {
    if (app.dialog !== 'discard') showDiscardDialog(me);
  } else if (app.dialog === 'discard') {
    closeModal();
  }

  // 교역 제안
  const t = app.room.trade;
  const mine = t && t.from === me;
  const askMe = t && t.responses[me] === 'pending';
  if (t && (mine || askMe || app.dialog === 'tradeStatus')) {
    if (app.dialog === 'tradeStatus' || !app.modalOpen) showTradeStatus(t);
  } else if (app.dialog === 'tradeStatus') {
    closeModal();
  }
  refresh();
}

function cardList(cards) {
  const wrap = h('span', { class: 'trade-offer' });
  for (const r of RESOURCES) for (let i = 0; i < (cards[r] || 0); i++) wrap.append(resIcon(r, 20));
  return wrap;
}

function showTradeStatus(t) {
  const s = S();
  const me = app.viewer;
  const from = s.players[t.from];
  openModal((box) => {
    box.classList.add('offered'); // 응답 목록을 촘촘하게 (5~6명이어도 한 화면에)
    if (t.from === me) {
      box.append(h('h2', {}, '교역 제안 중'), myHandStrip(me),
        h('div', { class: 'trade-offer' }, '내가 주는 카드', cardList(t.give)),
        h('div', { class: 'trade-offer' }, '내가 받는 카드', cardList(t.get)));
      const list = h('div', { class: 'response-list' });
      for (const [i, r] of Object.entries(t.responses)) {
        const row = h('div', { class: 'response' }, h('span', { class: 'who' }, s.players[i].name));
        if (r === 'accept') {
          row.append(h('span', { class: 'ok' }, '수락'), h('button', { class: 'btn small primary', onclick: () => {
            app.net.act({ type: 'confirmTrade', partner: Number(i) }).then(() => toast(`${s.players[i].name}와(과) 교역 완료!`)).catch((err) => toast(err.message));
          } }, '교역하기'));
        } else if (r === 'pending') row.append(h('span', {}, '기다리는 중'));
        else row.append(h('span', { class: 'no' }, '거절'));
        list.append(row);
      }
      box.append(list, h('div', { class: 'modal-actions' }, h('button', { class: 'btn danger', onclick: () => {
        app.net.act({ type: 'cancelTrade' }).catch((err) => toast(err.message));
      } }, '제안 취소')));
    } else {
      const r = t.responses[me];
      box.append(h('h2', {}, `${from.name}의 교역 제안`), myHandStrip(me),
        h('div', { class: 'trade-offer' }, '내가 받는 카드', cardList(t.give)),
        h('div', { class: 'trade-offer' }, '내가 주는 카드', cardList(t.get)));
      if (r === 'pending') {
        // 내 손패는 나만 보므로, 카드가 모자라면 내 화면에서만 수락을 막는다
        const mine = s.players[me].resources;
        const canGive = RESOURCES.every((res) => (t.get[res] || 0) <= (mine[res] || 0));
        if (!canGive) box.append(h('p', { class: 'hand-note' }, '내 카드가 모자라 수락할 수 없어요.'));
        box.append(h('div', { class: 'modal-actions' },
          h('button', { class: 'btn', onclick: () => app.net.act({ type: 'respondTrade', accept: false }).catch((err) => toast(err.message)) }, '거절'),
          h('button', { class: 'btn primary', disabled: !canGive, onclick: () => app.net.act({ type: 'respondTrade', accept: true }).catch((err) => toast(err.message)) }, '수락')));
      } else {
        box.append(h('p', {}, r === 'accept' ? `수락했습니다. ${from.name}의 결정을 기다리는 중…` : '거절했습니다.'),
          h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: closeModal }, '닫기')));
      }
    }
  }, { name: 'tradeStatus' });
}

// 주소의 ?room=... 를 지운다 (새로고침해도 초대 화면이 다시 뜨지 않게)
function clearInviteParam() {
  const url = new URL(location.href);
  if (!url.searchParams.has('room')) return;
  url.searchParams.delete('room');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
}

function inviteLink(code) {
  return `${location.origin}${location.pathname}?room=${code}`;
}

function renderLobby() {
  const room = app.room;
  showScreen('lobby-screen');
  closeModal();
  const host = room.you === 0;
  $('#lobby-code').textContent = room.code;
  $('#invite-link').value = inviteLink(room.code);
  const list = $('#lobby-seats');
  list.replaceChildren();
  // 5~6명: 자리 목록을 촘촘하게 (가로 화면은 두 칸)
  list.classList.toggle('many', room.seats.length >= 4);
  $('#lobby-screen').classList.toggle('many-seats', room.seats.length >= 4);
  for (let i = 0; i < Math.max(4, Math.min(MAX_PLAYERS, room.seats.length + 1)); i++) {
    const seat = room.seats[i];
    if (!seat) {
      list.append(h('li', { class: 'empty' }, h('span', { class: 'swatch', style: { background: 'transparent', borderStyle: 'dashed' } }), h('span', { class: 'who' }, '빈 자리')));
      continue;
    }
    const c = PLAYER_COLORS[seat.color ?? i];
    // 내 자리 색은 눌러서 바꾼다
    const sw = i === room.you
      ? h('button', {
        type: 'button',
        class: 'swatch swatch-btn',
        style: { background: c.main },
        title: `말 색: ${c.name} (눌러서 바꾸기)`,
        'aria-label': `내 말 색 ${c.name}, 바꾸기`,
        onclick: () => showColorPicker({
          title: '내 말 색',
          current: seat.color ?? i,
          taken: new Map(room.seats.map((s, k) => [s.color ?? k, k === i ? null : s.name]).filter(([, n]) => n)),
          onPick: (col) => {
            closeModal();
            app.net.lobby('color', { color: col }).catch((err) => toast(err.message));
          },
          back: () => { closeModal(); renderLobby(); },
        }),
      })
      : h('span', { class: 'swatch', style: { background: c.main }, title: c.name });
    list.append(h('li', {},
      sw,
      h('span', { class: `online-dot${seat.online ? ' on' : ''}`, title: seat.online ? '접속 중' : '접속 끊김' }),
      h('span', { class: 'who' }, seat.name),
      i === 0 ? h('span', { class: 'tag' }, '방장') : null,
      i === room.you ? h('span', { class: 'tag me' }, '나') : null,
      seat.isAI ? h('span', { class: 'tag' }, '컴퓨터') : null,
      host && i > 0 ? h('button', { class: 'btn small', onclick: () => app.net.lobby('remove', { seat: i }).catch((err) => toast(err.message)) }, '내보내기') : null));
  }
  const n = room.seats.length;
  $('#btn-add-ai').classList.toggle('hidden', !host || n >= MAX_PLAYERS);
  $('#btn-start-online').classList.toggle('hidden', !host);
  $('#btn-start-online').disabled = n < 3;
  $('#lobby-status').textContent = host
    ? n < 3 ? '3명 이상이 모이면 시작할 수 있습니다. 빈자리는 컴퓨터로 채울 수 있어요.'
      : n >= EXT_MIN_PLAYERS ? `${n}명: 5~6인 확장판 판과 특별 건설 규칙으로 해요.` : '준비되면 게임을 시작하세요! (5~6명이면 확장판)'
    : '방장이 게임을 시작하기를 기다리는 중…';
}

async function setupOnlineStart() {
  const note = $('#online-note');
  const controls = $('#online-controls');
  const nameInput = $('#online-name');
  const codeInput = $('#room-code');
  const savedName = loadOnlineSession()?.name || app.prefs.onlineName || '';
  nameInput.value = savedName;
  const params = new URLSearchParams(location.search);
  const invited = (params.get('room') || '').toUpperCase().slice(0, 4);
  const validInvite = /^[A-Z]{4}$/.test(invited);
  if (invited) codeInput.value = invited;

  if (!p2pSupported()) {
    note.textContent = '이 브라우저는 온라인 대전을 지원하지 않습니다. 크롬·사파리·삼성 인터넷에서 열어 주세요.';
    if (validInvite) showInvite(invited, savedName, { unsupported: true });
    return;
  }
  note.textContent = '방을 만들고 친구에게 코드를 알려 주세요. 방을 만든 사람의 브라우저가 게임을 진행하니, 게임이 끝날 때까지 화면을 켜 두세요.';
  controls.classList.remove('hidden');

  const getName = (input) => {
    const name = input.value.trim();
    if (!name) {
      toast('이름을 입력해 주세요.');
      input.focus();
      return null;
    }
    app.prefs.onlineName = name;
    savePrefs();
    return name;
  };
  const busy = (buttons, fn) => async () => {
    buttons.forEach((b) => (b.disabled = true));
    try {
      await fn();
    } catch (err) {
      toast(err.message, 4500);
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  };
  // 참가하는 동안 버튼에 지금 단계를 보여 준다 (어디서 멈췄는지 알 수 있게)
  const JOIN_STEPS = { server: '연결 서버 접속 중…', host: '방장 찾는 중…', seat: '자리 받는 중…' };
  // 방에 참가: 같은 방에 참가한 적이 있으면 그 자리로 복귀
  const join = async (code, name, btn) => {
    const saved = loadOnlineSession();
    if (saved?.code === code) {
      connectOnline(code, saved.token, saved.name);
      return;
    }
    const label = btn.textContent;
    try {
      const { token } = await joinRoom(code, name, (step) => (btn.textContent = JOIN_STEPS[step] || label));
      connectOnline(code, token, name);
    } finally {
      btn.textContent = label;
    }
  };

  const startButtons = [...controls.querySelectorAll('button')];
  $('#btn-create-room').addEventListener('click', busy(startButtons, async () => {
    const name = getName(nameInput);
    if (!name) return;
    const { code, token } = await createRoom(name);
    connectOnline(code, token, name);
  }));
  $('#btn-join-room').addEventListener('click', busy(startButtons, async () => {
    const name = getName(nameInput);
    const code = codeInput.value.trim().toUpperCase();
    if (!name) return;
    if (!/^[A-Z]{4}$/.test(code)) {
      toast('방 코드 4글자를 입력해 주세요.');
      codeInput.focus();
      return;
    }
    await join(code, name, $('#btn-join-room'));
  }));
  codeInput.addEventListener('keydown', (e) => e.key === 'Enter' && $('#btn-join-room').click());
  $('#btn-rejoin').addEventListener('click', () => {
    const saved = loadOnlineSession();
    if (saved) connectOnline(saved.code, saved.token, saved.name);
  });

  // 초대 화면: 이름 입력 → 참가하기
  const inviteName = $('#invite-name');
  const inviteJoin = $('#btn-invite-join');
  inviteJoin.addEventListener('click', busy([inviteJoin], async () => {
    const name = getName(inviteName);
    if (!name) return;
    await join(invited, name, inviteJoin);
  }));
  inviteName.addEventListener('keydown', (e) => e.key === 'Enter' && inviteJoin.click());

  // 초대 링크로 들어왔고 같은 방에 참가한 적이 있으면 바로 복귀, 아니면 초대 화면
  const saved = loadOnlineSession();
  if (saved && (!invited || saved.code === invited)) connectOnline(saved.code, saved.token, saved.name);
  else if (validInvite) showInvite(invited, savedName);
}

function showInvite(code, name, { unsupported = false } = {}) {
  showScreen('invite-screen');
  $('#invite-code').value = code;
  $('#invite-name').value = name;
  const note = $('#invite-note');
  note.classList.toggle('hidden', !unsupported);
  note.textContent = unsupported ? '이 브라우저는 온라인 대전을 지원하지 않습니다. 크롬·사파리·삼성 인터넷에서 열어 주세요.' : '';
  $('#btn-invite-join').disabled = unsupported;
  $('#invite-name').disabled = unsupported;
  paintLogo($('#invite-logo'));
  $('#btn-invite-home').onclick = () => {
    clearInviteParam();
    showStart();
  };
  // 휴대폰에서 키보드가 화면을 가리지 않도록, 이름이 비어 있을 때만 바로 입력하게 한다
  if (!unsupported && !name) $('#invite-name').focus();
}

// ---------- 레이아웃 ----------
// 보드 바깥 여백: 캔버스 margin(4px)
const BOARD_FRAME = 4;

function layout() {
  if (!app.renderer || $('#game-screen').classList.contains('hidden')) return;
  if (app.game) app.renderer.setLayout(S().board); // 기본판·확장판 판 크기에 맞춘다
  const wrap = $('#board-wrap');
  const desktop = window.matchMedia('(min-width: 960px) and (min-height: 521px)').matches;
  const landscapePhone = window.matchMedia('(orientation: landscape) and (max-height: 520px)').matches;
  const portraitPhone = window.matchMedia('(orientation: portrait) and (max-width: 600px)').matches;
  // 세로 태블릿도 한 화면에 맞춘다
  const portraitTablet = window.matchMedia('(orientation: portrait) and (min-width: 601px) and (max-width: 959px)').matches;
  // 가로 휴대폰은 보드가 화면 높이를 다 쓰도록 안내 문구를 오른쪽 열 맨 위로 옮긴다
  // 휴대폰·세로 태블릿: 방금 일어난 일은 보드 위에 잠깐 떠오르게 해서 그 줄만큼 보드를 키운다
  const ticker = $('#ticker');
  const tickerHome = (landscapePhone || portraitPhone || portraitTablet) ? wrap : $('#topbar');
  if (ticker.parentElement !== tickerHome) tickerHome.append(ticker);
  const prompt = $('#prompt');
  const promptHome = landscapePhone ? $('#side') : wrap;
  if (prompt.parentElement !== promptHome) {
    if (landscapePhone) promptHome.prepend(prompt);
    else promptHome.append(prompt);
  }
  const availW = wrap.clientWidth - BOARD_FRAME * 2;
  let availH;
  if (desktop || landscapePhone || portraitPhone || portraitTablet) {
    // 격자가 정해 준 보드 영역의 실제 높이에서 안내 문구와 테두리를 뺀다
    const style = getComputedStyle(wrap);
    const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    const promptH = prompt.parentElement === wrap ? prompt.offsetHeight + parseFloat(getComputedStyle(prompt).marginTop) : 0;
    availH = wrap.clientHeight - padding - promptH - BOARD_FRAME * 2;
  } else {
    availH = Math.max(window.innerHeight * 0.62, 260);
  }
  app.renderer.resize(availW, Math.min(availH, (availW * app.renderer.lh) / app.renderer.lw + 1));
  if (app.game) renderBoard();
}

// ---------- 시작 ----------
function init() {
  loadPrefs();
  setSoundEnabled(app.prefs.sound !== false);
  // 그림 스타일: 보드게임 그림(기본) 또는 단순한 그림
  applyArtStyle();
  onArtImages(() => {
    app.handKey = null;
    if (app.game && !$('#game-screen').classList.contains('hidden')) refresh();
  });
  installUnlock();
  if (!app.prefs.seats) app.prefs.seats = defaultSeats();
  app.renderer = new BoardRenderer($('#board'));
  delete app.prefs.ui; // 예전 '화면 방식' 설정은 이제 쓰지 않는다
  setStartView('home');
  $('#btn-go-local').addEventListener('click', () => setStartView('local'));
  $('#btn-go-online').addEventListener('click', () => setStartView('online'));
  $('#btn-start-back').addEventListener('click', () => setStartView('home'));
  // 두 손가락 확대를 막아 앱처럼 (iOS 사파리)
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  document.querySelectorAll('#player-count button').forEach((b) => b.addEventListener('click', () => {
    app.prefs.playerCount = Number(b.dataset.n);
    savePrefs();
    renderSeats();
  }));
  $('#btn-new').addEventListener('click', () => {
    enterFullscreen();
    if (app.prefs.seats.slice(0, app.prefs.playerCount).some((s) => !s.isAI)) {
      startNewGame();
      return;
    }
    openModal((box) => {
      box.append(h('h2', {}, '관전 모드'), h('p', {}, '사람 플레이어가 없습니다. 컴퓨터끼리 대결하는 모습을 볼까요?'),
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn', onclick: closeModal }, '취소'),
          h('button', { class: 'btn primary', onclick: () => { closeModal(); startNewGame(); } }, '관전하기')));
    }, { dismissable: true });
  });
  $('#btn-continue').addEventListener('click', () => {
    enterFullscreen();
    continueGame();
  });
  $('#btn-rules').addEventListener('click', () => showRules());
  $('#btn-records').classList.toggle('hidden', !recordsEnabled());
  $('#btn-records').addEventListener('click', () => showRecords());
  $('#btn-menu').addEventListener('click', showMenu);
  // 위쪽 주사위를 누르면 주사위 기록
  const diceEl = $('#dice');
  diceEl.addEventListener('click', () => app.game && !app.modalOpen && showRollStats());
  diceEl.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), diceEl.click()));
  $('#btn-add-ai').addEventListener('click', () => app.net?.lobby('addAI').catch((err) => toast(err.message)));
  $('#btn-start-online').addEventListener('click', () => {
    enterFullscreen();
    app.net?.lobby('start').catch((err) => toast(err.message));
  });
  $('#btn-leave-room').addEventListener('click', () => {
    const net = app.net;
    if (!net) return showStart();
    net.lobby('leave').catch(() => {}).finally(() => leaveOnline({ forget: true }));
  });
  $('#btn-copy-link').addEventListener('click', () => {
    const input = $('#invite-link');
    const done = () => toast('초대 링크를 복사했습니다.');
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(input.value).then(done).catch(() => {
        input.select();
        toast('링크를 길게 눌러 복사하세요.');
      });
    } else {
      input.select();
      document.execCommand?.('copy');
      done();
    }
  });

  const board = $('#board');
  board.addEventListener('pointerup', onBoardPointer);
  board.addEventListener('pointermove', onBoardHover);
  board.addEventListener('pointerleave', () => {
    app.hover = null;
    if (app.game) renderBoard();
  });

  window.addEventListener('resize', layout);
  // 플레이어 카드나 보드 영역의 크기가 바뀌면(글꼴 로딩, 이름 길이 등) 보드 크기를 다시 맞춘다
  if (window.ResizeObserver) {
    let pending = false;
    const ro = new ResizeObserver(() => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        layout();
      });
    });
    ro.observe($('#players'));
    ro.observe($('#board-wrap'));
  }
  document.fonts?.ready.then(layout);
  setupChat();
  $('#btn-notice-ok').addEventListener('click', closeNotice);
  // 창이 열린 뒤 창 안에서 누르기 시작한 클릭만 통과시킨다 (키보드로 누른 클릭은 detail이 0이라 그대로 통과)
  const modalEl = $('#modal');
  modalEl.addEventListener('pointerdown', () => { app.modalArmed = performance.now() - (app.modalOpenedAt || 0) > MODAL_GUARD_MS; }, true);
  modalEl.addEventListener('click', (e) => {
    if (app.modalArmed || e.detail === 0) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && notices.queue.length) closeNotice();
    else if (e.key === 'Escape' && chat.open && !app.modalOpen) closeChat();
    else if (e.key === 'Escape' && app.modalOpen && $('#modal').onclick) closeModal();
    else if (e.key === 'Escape' && app.mode && S().phase === 'main') {
      app.mode = null;
      app.selected = null;
      refresh();
    }
  });

  // 창을 닫거나 다른 앱으로 갈 때도 저장해서, 그때까지의 플레이 시간이 남게 한다
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => document.hidden && save());
  // 플레이 시간은 1초마다 다시 쓴다
  setInterval(() => {
    if (app.game && !$('#game-screen').classList.contains('hidden')) renderPlayTime();
  }, 1000);

  setInterval(() => {
    if (!app.game || $('#game-screen').classList.contains('hidden')) return;
    const v = boardView();
    if (v.vertices || v.edges || v.hexes || v.cityVertices) {
      app.blink = !app.blink;
      renderBoard();
    } else if (!app.blink) {
      app.blink = true;
      renderBoard();
    }
  }, 480);

  showStart();
  setupOnlineStart();
}

init();
if (new URLSearchParams(location.search).has('debug')) window.pixelCatan = { app, perform, advance };
