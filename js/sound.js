// 효과음: 소리 파일 없이 Web Audio로 그때그때 만들어 낸다.
// 휴대폰 브라우저는 사용자가 화면을 한 번 누르기 전에는 소리를 막으므로, 첫 터치 때 오디오를 깨운다.

let ctx = null;
let master = null;
// 지금 만드는 소리가 나가는 곳 (소리마다 크기를 맞추는 게인 → master)
let out = null;
let enabled = true;
let volume = 0.7;
const lastPlayed = {};

function audio() {
  if (ctx) return ctx;
  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = volume;
  // 소리가 여러 개 겹쳐도 찢어지지 않게 살짝 눌러 준다
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 6;
  master.connect(comp).connect(ctx.destination);
  return ctx;
}

// 첫 터치·키 입력 때 오디오를 깨운다 (iOS·안드로이드 자동 재생 제한)
export function installUnlock(target = globalThis.document) {
  if (!target) return;
  const unlock = () => {
    const c = audio();
    if (!c) return;
    if (c.state === 'suspended') c.resume();
    // iOS 사파리: 무음 버퍼를 한 번 재생해야 이후 소리가 난다
    const b = c.createBuffer(1, 1, 22050);
    const s = c.createBufferSource();
    s.buffer = b;
    s.connect(c.destination);
    s.start(0);
  };
  for (const ev of ['pointerdown', 'touchend', 'keydown']) target.addEventListener(ev, unlock, { passive: true });
}

export function setSoundEnabled(on) {
  enabled = !!on;
}
export function soundEnabled() {
  return enabled;
}
export function setVolume(v) {
  volume = Math.max(0, Math.min(1, v));
  if (master) master.gain.value = volume;
}

// ---------- 소리 재료 ----------
function env(g, t, peak, attack, decay) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

// 음 하나: freq에서 시작해 to로 미끄러질 수 있다
function tone(t, freq, { type = 'sine', gain = 0.3, attack = 0.005, decay = 0.25, to = null, detune = 0 } = {}) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + attack + decay);
  o.detune.value = detune;
  env(g, t, gain, attack, decay);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + attack + decay + 0.05);
}

let noiseBuf = null;
function noiseBuffer() {
  if (noiseBuf) return noiseBuf;
  const len = ctx.sampleRate;
  noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return noiseBuf;
}

// 잡음: 걸러서 나무·종이·바람 소리를 만든다
function noise(t, { gain = 0.3, attack = 0.002, decay = 0.08, filter = 'bandpass', freq = 2000, q = 1, to = null } = {}) {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuffer();
  const f = ctx.createBiquadFilter();
  f.type = filter;
  f.frequency.setValueAtTime(freq, t);
  if (to) f.frequency.exponentialRampToValueAtTime(to, t + attack + decay);
  f.Q.value = q;
  const g = ctx.createGain();
  env(g, t, gain, attack, decay);
  s.connect(f).connect(g).connect(out);
  const offset = Math.random() * 0.5;
  s.start(t, offset);
  s.stop(t + attack + decay + 0.05);
}

const NOTE = (n) => 440 * 2 ** ((n - 69) / 12); // MIDI 번호 → 주파수

// 종 같은 맑은 음 (배음을 조금 섞는다)
function bell(t, midi, gain = 0.18, decay = 0.6) {
  const f = NOTE(midi);
  tone(t, f, { gain, decay });
  tone(t, f * 2.01, { gain: gain * 0.35, decay: decay * 0.6 });
  tone(t, f * 3.02, { gain: gain * 0.12, decay: decay * 0.35 });
}

// 나무 조각이 판에 닿는 소리
function knock(t, pitch = 1, gain = 0.5) {
  tone(t, 190 * pitch, { gain: gain * 0.7, decay: 0.09, to: 120 * pitch });
  noise(t, { gain: gain * 0.5, decay: 0.045, freq: 1400 * pitch, q: 2.5 });
}

// ---------- 효과음 목록 ----------
const SOUNDS = {
  // 주사위가 판에 튈 때 (k: 세기 0~1)
  clack(t, k = 1) {
    noise(t, { gain: 0.35 * k, decay: 0.035, freq: 2600 + Math.random() * 1200, q: 3 });
    tone(t, 700 + Math.random() * 300, { gain: 0.08 * k, decay: 0.04 });
  },
  // 주사위가 멈출 때: 쿵
  land(t) {
    tone(t, 140, { gain: 0.45, decay: 0.14, to: 70 });
    noise(t, { gain: 0.3, decay: 0.06, freq: 1800, q: 2 });
    noise(t + 0.03, { gain: 0.2, decay: 0.04, freq: 2600, q: 3 });
  },
  // 7: 도둑 등장 (낮고 불길하게)
  seven(t) {
    tone(t, NOTE(45), { type: 'sawtooth', gain: 0.09, attack: 0.02, decay: 0.5, to: NOTE(42) });
    tone(t, NOTE(52), { type: 'triangle', gain: 0.12, attack: 0.02, decay: 0.45, to: NOTE(49) });
    tone(t + 0.22, NOTE(40), { type: 'triangle', gain: 0.16, attack: 0.02, decay: 0.6 });
  },
  // 자원을 받았을 때: 띵띵
  gain(t) {
    bell(t, 88, 0.12, 0.25);
    bell(t + 0.08, 93, 0.12, 0.35);
  },
  road(t) {
    knock(t, 1.15, 0.45);
    knock(t + 0.07, 1.3, 0.3);
  },
  settlement(t) {
    knock(t, 1, 0.55);
    bell(t + 0.08, 72, 0.12, 0.35);
    bell(t + 0.16, 76, 0.12, 0.35);
    bell(t + 0.24, 79, 0.13, 0.5);
  },
  city(t) {
    knock(t, 0.8, 0.6);
    knock(t + 0.1, 0.8, 0.5);
    bell(t + 0.2, 60, 0.14, 0.7);
    bell(t + 0.2, 67, 0.1, 0.7);
    bell(t + 0.2, 72, 0.1, 0.8);
  },
  // 카드 뽑기·쓰기: 슥
  card(t) {
    noise(t, { gain: 0.28, attack: 0.02, decay: 0.12, filter: 'bandpass', freq: 1200, to: 5000, q: 0.8 });
    tone(t + 0.1, NOTE(84), { type: 'triangle', gain: 0.06, decay: 0.15 });
  },
  // 기사: 칼 뽑는 소리
  knight(t) {
    noise(t, { gain: 0.22, attack: 0.03, decay: 0.3, filter: 'bandpass', freq: 3000, to: 8000, q: 4 });
    tone(t + 0.02, 2350, { gain: 0.05, decay: 0.5 });
    tone(t + 0.02, 3170, { gain: 0.04, decay: 0.4 });
  },
  // 도둑 말을 옮김: 쿵 (낮게)
  robber(t) {
    tone(t, 95, { gain: 0.5, decay: 0.22, to: 55 });
    noise(t, { gain: 0.25, decay: 0.08, freq: 600, q: 1.5 });
  },
  // 카드를 빼앗음: 휙
  steal(t) {
    noise(t, { gain: 0.3, attack: 0.01, decay: 0.16, filter: 'bandpass', freq: 5000, to: 900, q: 1.2 });
    tone(t + 0.05, NOTE(76), { type: 'triangle', gain: 0.07, decay: 0.12, to: NOTE(69) });
  },
  // 버림: 종이 넘기는 소리
  discard(t) {
    for (let i = 0; i < 3; i++) noise(t + i * 0.06, { gain: 0.16, decay: 0.05, filter: 'highpass', freq: 2500, q: 0.7 });
  },
  // 교역: 동전 짤랑
  trade(t) {
    for (const [dt, f] of [[0, 2637], [0.07, 3136], [0.12, 2794]]) {
      tone(t + dt, f, { gain: 0.07, decay: 0.25 });
      tone(t + dt, f * 1.48, { gain: 0.04, decay: 0.18 });
    }
  },
  // 최장 교역로·최강 기사단 획득
  achieve(t) {
    [72, 76, 79, 84].forEach((n, i) => bell(t + i * 0.08, n, 0.12, 0.4));
  },
  // 내 차례
  turn(t) {
    bell(t, 79, 0.16, 0.4);
    bell(t + 0.14, 84, 0.18, 0.7);
  },
  // 승리
  win(t) {
    [67, 72, 76, 79].forEach((n, i) => bell(t + i * 0.12, n, 0.14, 0.4));
    for (const n of [72, 76, 79, 84]) bell(t + 0.55, n, 0.1, 1.4);
    tone(t + 0.55, NOTE(48), { type: 'triangle', gain: 0.12, decay: 1.4 });
  },
  // 따봉·채팅
  pop(t) {
    tone(t, 520, { gain: 0.18, decay: 0.09, to: 980 });
  },
};

export const SOUND_NAMES = Object.keys(SOUNDS);

// 소리마다 크기 맞추기 (작게 들리는 것을 키운다)
const LEVEL = { seven: 1.6, gain: 1.4, card: 1.8, knight: 1.8, steal: 1.3, trade: 2, achieve: 1.3, pop: 1.3 };

function emit(name, t, arg) {
  const g = ctx.createGain();
  g.gain.value = LEVEL[name] ?? 1;
  g.connect(master);
  out = g;
  try {
    SOUNDS[name](t, arg);
  } finally {
    out = null;
  }
}

// 소리 하나를 화면 밖에서 만들어 본다 (테스트용): 결과 파형을 돌려준다
export async function renderSound(name, seconds = 2.5, arg) {
  const OAC = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  const saved = [ctx, master, noiseBuf];
  ctx = new OAC(1, Math.round(44100 * seconds), 44100);
  noiseBuf = null;
  master = ctx.createGain();
  master.gain.value = 1;
  master.connect(ctx.destination);
  try {
    emit(name, 0.01, arg);
    const buf = await ctx.startRendering();
    return buf.getChannelData(0);
  } finally {
    [ctx, master, noiseBuf] = saved;
  }
}

// 효과음 재생. 같은 소리가 너무 촘촘히 겹치지 않게 한다 (주사위 튀는 소리는 예외).
export function play(name, arg, delay = 0) {
  if (!enabled || !SOUNDS[name]) return;
  globalThis.__sfxLog?.push(name); // 테스트에서 어떤 소리가 났는지 본다
  const c = audio();
  if (!c || c.state !== 'running') return;
  const now = c.currentTime;
  if (name !== 'clack' && now - (lastPlayed[name] ?? -1) < 0.09) return;
  lastPlayed[name] = now;
  try {
    emit(name, now + 0.01 + delay, arg);
  } catch (err) {
    console.warn('효과음 오류', name, err);
  }
}

// 게임 기록 한 줄 → 효과음 이름 (viewer: 이 화면의 주인, humanTurn: 사람 차례인지)
export function soundForLog(entry, { viewer, isHuman, current = null }) {
  const t = entry?.text || '';
  const p = entry?.player;
  const mine = (who) => who !== null && who !== undefined && isHuman(who) && (viewer === null || viewer === who);
  if (/ 승리! \(/.test(t)) return 'win';
  // 초기 배치가 끝나고 첫 차례가 내 차례
  if (/^초기 배치 완료! /.test(t)) return mine(current) ? 'turn' : null;
  if (/최장 교역로 획득!|최강 기사단 획득!/.test(t)) return 'achieve';
  if (/^— .+의 차례 —$/.test(t)) return mine(p) ? 'turn' : null;
  if (/: 도시 건설$/.test(t)) return 'city';
  if (/개척지 건설/.test(t)) return 'settlement';
  if (/: 도로 건설/.test(t)) return 'road';
  if (/\[기사\] 카드 사용$/.test(t)) return 'knight';
  if (/카드 사용$|발전 카드 구매$/.test(t)) return 'card';
  if (/빼앗음$|독점$/.test(t)) return 'steal';
  if (/: 도둑을 옮김$/.test(t)) return 'robber';
  if (/카드 \d+장 버림$/.test(t)) return 'discard';
  if (/해상 교역| ⇄ /.test(t)) return 'trade';
  if (/ 획득$/.test(t) && p === viewer) return 'gain';
  return null;
}
