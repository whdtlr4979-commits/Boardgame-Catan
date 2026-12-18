// "테이블" 스타일: 실제 보드게임처럼 두꺼운 판지 타일, 나무 말, 크림색 숫자 토큰, 그림 카드 (모두 캔버스 벡터)
// art.js가 요소마다 이 그림과 기존 평면 그림 중 하나를 고른다.
import { CORNER_OFFSETS } from './board.js';
import { PIPS } from './constants.js';

const SERIF = '"Noto Serif KR", Georgia, "Times New Roman", serif';
const SANS = '"IBM Plex Sans KR", "Noto Sans KR", system-ui, sans-serif';
const INK = '#2a2118';
const RED = '#b3261e';
const CREAM = '#f5ead0';
const HEX_T = -CORNER_OFFSETS[0][1]; // 타일 중심 → 위 꼭짓점

// ---------- 그림 파일 (assets/table, 그림 생성 도구로 만든 그림) ----------
// 그림이 오기 전에는 아래 벡터 그림으로 그리고, 다 오면 다시 그린다.
const IMG_NAMES = [
  'sea', 'token', 'port', 'settlement', 'city', 'road', 'robber', 'card-back',
  ...['forest', 'pasture', 'fields', 'hills', 'mountains', 'desert'].map((t) => 'tile-' + t),
  ...['wood', 'brick', 'wool', 'grain', 'ore', 'knight', 'victoryPoint', 'roadBuilding', 'yearOfPlenty', 'monopoly'].map((c) => 'card-' + c),
  // 손패에 보여 줄 자원 카드 한 장 통째 (틀 포함)
  ...['wood', 'brick', 'wool', 'grain', 'ore'].map((r) => 'card-full-' + r),
];
const IMG = {};
let imgVersion = 0;
const imgListeners = new Set();
let imgTimer = null;
export const imageURL = (name) => new URL(`../assets/table/${name}.webp`, import.meta.url).href;
export const imageVersion = () => imgVersion;
export const hasImage = (name) => !!IMG[name];
export function onImagesLoaded(cb) {
  imgListeners.add(cb);
}
export function loadImages() {
  if (typeof Image === 'undefined') return;
  for (const name of IMG_NAMES) {
    if (IMG[name] || IMG[name] === null) continue;
    IMG[name] = null; // 받는 중
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      IMG[name] = img;
      imgVersion++;
      // 여러 장이 잇달아 오면 한 번만 다시 그린다
      clearTimeout(imgTimer);
      imgTimer = setTimeout(() => imgListeners.forEach((cb) => cb()), 80);
    };
    img.onerror = () => {
      delete IMG[name];
    };
    img.src = imageURL(name);
  }
}

// 도둑 그림 + 둘레의 크림색 테두리 (그림자 부분은 빼고 말 몸통만 두른다)
let litCache = null;
function litRobber() {
  const img = IMG.robber;
  if (litCache?.img === img) return litCache;
  const pad = Math.round(img.height * 0.055);
  const sil = document.createElement('canvas');
  sil.width = img.width;
  sil.height = img.height;
  const sx = sil.getContext('2d');
  sx.drawImage(img, 0, 0);
  const id = sx.getImageData(0, 0, sil.width, sil.height);
  for (let i = 0; i < id.data.length; i += 4) {
    const solid = id.data[i + 3] > 170;
    id.data[i] = 255;
    id.data[i + 1] = 246;
    id.data[i + 2] = 222;
    id.data[i + 3] = solid ? 255 : 0;
  }
  sx.putImageData(id, 0, 0);
  const canvas = document.createElement('canvas');
  canvas.width = img.width + pad * 2;
  canvas.height = img.height + pad * 2;
  const x = canvas.getContext('2d');
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    x.drawImage(sil, pad + Math.cos(a) * pad, pad + Math.sin(a) * pad);
  }
  x.drawImage(img, pad, pad);
  litCache = { img, canvas, pad };
  return litCache;
}

// 흰 나무 말 그림에 플레이어 색을 입힌다 (곱하기로 나뭇결은 살리고, 원래 모양만 남긴다)
const tintCache = new Map();
function tinted(name, color) {
  const key = name + color;
  let c = tintCache.get(key);
  if (c) return c;
  const img = IMG[name];
  c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const x = c.getContext('2d');
  x.drawImage(img, 0, 0);
  x.globalCompositeOperation = 'multiply';
  x.fillStyle = color;
  x.fillRect(0, 0, c.width, c.height);
  x.globalCompositeOperation = 'destination-in';
  x.drawImage(img, 0, 0);
  tintCache.set(key, c);
  return c;
}

// ---------- 도우미 ----------
// 색을 밝게(+)·어둡게(-) 섞는다
export function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const to = amt < 0 ? 0 : 255;
  const k = Math.abs(amt);
  const mix = (c) => Math.round(c + (to - c) * k);
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return `rgb(${r},${g},${b})`;
}

// 같은 타일은 늘 같은 그림이 되도록 시드 난수
function rng(seed) {
  let s = (seed * 9301 + 49297) % 233280 || 1;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function hexPath(ctx, cx, cy, scale) {
  ctx.beginPath();
  CORNER_OFFSETS.forEach(([dx, dy], i) => (i ? ctx.lineTo(cx + dx * scale, cy + dy * scale) : ctx.moveTo(cx + dx * scale, cy + dy * scale)));
  ctx.closePath();
}

function poly(ctx, pts) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

// ---------- 지형 그림 ----------
// 타일 색: 바탕 위(밝은 쪽)·아래(어두운 쪽)
export const TABLE_TERRAIN = {
  forest: ['#4f7d3c', '#2f5a2b'],
  pasture: ['#a3cc62', '#79a843'],
  fields: ['#f0c95a', '#d39f33'],
  hills: ['#cf7548', '#a54e2c'],
  mountains: ['#9aa3ab', '#6c757e'],
  desert: ['#eed9a0', '#d6b56e'],
};

// 숫자 토큰 자리(가운데)를 비워 두고 그 둘레에 그림을 흩뿌린다
function spots(rand, n, R, keep = 0.42, gap = 0.2) {
  const out = [];
  let guard = 0;
  while (out.length < n && guard++ < 400) {
    const x = (rand() * 2 - 1) * R * 0.82;
    const y = (rand() * 2 - 1) * R * 0.9;
    if (Math.hypot(x / 1.05, y) < R * keep) continue; // 토큰 자리
    if (Math.abs(x) > R * 0.86 - Math.abs(y) * 0.45) continue; // 육각형 밖
    if (out.some((p) => Math.hypot(p[0] - x, p[1] - y) < R * gap)) continue;
    out.push([x, y]);
  }
  return out.sort((a, b) => a[1] - b[1]); // 뒤(위)부터 그린다
}

function tree(ctx, x, y, s) {
  ctx.fillStyle = '#5a3b22';
  ctx.fillRect(x - s * 0.09, y - s * 0.1, s * 0.18, s * 0.35);
  for (const [dy, w] of [[0, 0.55], [-0.38, 0.44], [-0.72, 0.32]]) {
    const top = y + (dy - 0.55) * s;
    const bot = y + dy * s;
    poly(ctx, [[x, top], [x - w * s, bot], [x, bot]]);
    ctx.fillStyle = '#3f7a3a';
    ctx.fill();
    poly(ctx, [[x, top], [x + w * s, bot], [x, bot]]);
    ctx.fillStyle = '#1f4a25';
    ctx.fill();
  }
}

function sheep(ctx, x, y, s, flip) {
  ctx.fillStyle = 'rgba(40,60,20,0.25)';
  ctx.beginPath();
  ctx.ellipse(x, y + s * 0.42, s * 0.62, s * 0.16, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#3a3330';
  for (const dx of [-0.3, 0.25]) ctx.fillRect(x + dx * s, y + s * 0.1, s * 0.1, s * 0.32);
  ctx.fillStyle = '#f7f3e8';
  for (const [dx, dy, r] of [[-0.28, 0, 0.3], [0.05, -0.1, 0.34], [0.3, 0.02, 0.28], [0, 0.12, 0.3]]) {
    ctx.beginPath();
    ctx.arc(x + dx * s, y + dy * s, r * s, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#3a3330';
  ctx.beginPath();
  ctx.ellipse(x + (flip ? -0.62 : 0.62) * s, y - 0.08 * s, s * 0.17, s * 0.22, flip ? 0.5 : -0.5, 0, Math.PI * 2);
  ctx.fill();
}

function peak(ctx, x, y, w, h) {
  poly(ctx, [[x, y - h], [x - w, y], [x, y]]);
  ctx.fillStyle = '#b4bcc3';
  ctx.fill();
  poly(ctx, [[x, y - h], [x + w, y], [x, y]]);
  ctx.fillStyle = '#5d666f';
  ctx.fill();
  // 눈 덮인 꼭대기
  const k = 0.3;
  poly(ctx, [[x, y - h], [x - w * k, y - h * (1 - k)], [x - w * k * 0.35, y - h * (1 - k * 0.75)], [x, y - h * (1 - k)], [x + w * k * 0.5, y - h * (1 - k * 0.8)], [x + w * k, y - h * (1 - k)]]);
  ctx.fillStyle = '#f4f6f7';
  ctx.fill();
}

function brickStack(ctx, x, y, s) {
  const bw = s * 0.42;
  const bh = s * 0.2;
  const rows = [[-1, 0, 1], [-0.5, 0.5], [0]];
  rows.forEach((row, ri) => {
    for (const c of row) {
      const bx = x + c * bw - bw / 2;
      const by = y - ri * bh;
      ctx.fillStyle = '#8a3a22';
      ctx.fillRect(bx, by - bh, bw, bh);
      ctx.fillStyle = '#b5583a';
      ctx.fillRect(bx, by - bh, bw, bh * 0.35);
      ctx.strokeStyle = '#e9c9a8';
      ctx.lineWidth = s * 0.035;
      ctx.strokeRect(bx, by - bh, bw, bh);
    }
  });
}

// 지형 그림 하나 (가운데 cx, cy, 반지름 R). 호출하는 쪽에서 모양대로 잘라(clip) 준다.
// big: 카드처럼 작은 창에 크게 몇 개만 그릴 때 (그림 배율)
export function paintTerrain(ctx, terrain, cx, cy, R, seed = 1, { keepCenter = true, big = 1 } = {}) {
  const [hi, lo] = TABLE_TERRAIN[terrain];
  const g = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
  g.addColorStop(0, hi);
  g.addColorStop(1, lo);
  ctx.fillStyle = g;
  ctx.fillRect(cx - R * 1.2, cy - R * 1.2, R * 2.4, R * 2.4);
  const rand = rng(seed + terrain.length * 31);
  const keep = keepCenter ? 0.42 : 0;
  const s = (R / 24) * big; // 기본 타일(반지름 약 24) 기준 배율
  const few = (n) => Math.max(1, Math.round(n / (big * big)));
  const gap = 0.2 * big;

  if (terrain === 'forest') {
    // 땅 얼룩 + 나무
    ctx.fillStyle = 'rgba(30,60,25,0.35)';
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.ellipse(cx + (rand() * 2 - 1) * R * 0.7, cy + (rand() * 2 - 1) * R * 0.7, R * 0.25, R * 0.1, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const [x, y] of spots(rand, few(11), R, keep, gap)) tree(ctx, cx + x, cy + y + 3 * s, (5.2 + rand() * 1.6) * s);
  } else if (terrain === 'pasture') {
    ctx.strokeStyle = 'rgba(70,110,30,0.55)';
    ctx.lineWidth = 0.6 * s;
    ctx.lineCap = 'round';
    for (let i = 0; i < 26; i++) {
      const x = cx + (rand() * 2 - 1) * R * 0.9;
      const y = cy + (rand() * 2 - 1) * R * 0.95;
      ctx.beginPath();
      ctx.moveTo(x - s, y);
      ctx.lineTo(x - 0.4 * s, y - 1.6 * s);
      ctx.moveTo(x + 0.2 * s, y);
      ctx.lineTo(x + 0.6 * s, y - 1.8 * s);
      ctx.stroke();
    }
    spots(rand, few(3) + (big > 1 ? 1 : 0), R, keep + 0.05, gap).forEach(([x, y], i) => sheep(ctx, cx + x, cy + y, 4.4 * s, i % 2 === 1));
  } else if (terrain === 'fields') {
    // 비스듬한 밭이랑
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.5);
    for (let i = -8; i <= 8; i++) {
      ctx.fillStyle = i % 2 ? 'rgba(255,236,150,0.55)' : 'rgba(170,110,20,0.35)';
      ctx.fillRect(-R * 1.4, i * 3.2 * s, R * 2.8, 1.6 * s);
    }
    ctx.restore();
    // 밀 다발
    for (const [x, y] of spots(rand, few(5) + (big > 1 ? 1 : 0), R, keep, gap)) {
      const px = cx + x;
      const py = cy + y + 2 * s;
      ctx.strokeStyle = '#9a6a16';
      ctx.lineWidth = 0.5 * s;
      for (const a of [-0.35, 0, 0.35]) {
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.sin(a) * 4.5 * s, py - Math.cos(a) * 4.5 * s);
        ctx.stroke();
        ctx.fillStyle = '#b98320';
        ctx.beginPath();
        ctx.ellipse(px + Math.sin(a) * 5 * s, py - Math.cos(a) * 5 * s, 0.75 * s, 1.6 * s, a, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (terrain === 'hills') {
    // 계단식 언덕 + 벽돌 더미
    ctx.strokeStyle = 'rgba(110,40,15,0.45)';
    ctx.lineWidth = 0.9 * s;
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      const y = cy - R * 0.7 + i * R * 0.38;
      ctx.moveTo(cx - R, y + 3 * s);
      ctx.quadraticCurveTo(cx, y - 4 * s, cx + R, y + 2 * s);
      ctx.stroke();
    }
    for (const [x, y] of spots(rand, 2, R, keep + 0.1, gap)) brickStack(ctx, cx + x, cy + y + 3 * s, 7.5 * s);
  } else if (terrain === 'mountains') {
    const ps = spots(rand, big > 1 ? 3 : 4, R, keep - 0.05, gap * 0.8);
    for (const [x, y] of ps) peak(ctx, cx + x, cy + y + 6 * s, (5.5 + rand() * 2) * s, (9 + rand() * 4) * s);
    ctx.fillStyle = '#dfe7ec';
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.arc(cx + (rand() * 2 - 1) * R * 0.75, cy + (rand() * 2 - 1) * R * 0.75, 0.55 * s, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (terrain === 'desert') {
    ctx.strokeStyle = 'rgba(160,115,45,0.55)';
    ctx.lineWidth = 0.9 * s;
    ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      const y = cy - R * 0.75 + i * R * 0.3;
      const x = cx + (rand() * 2 - 1) * R * 0.3;
      ctx.beginPath();
      ctx.moveTo(x - R * 0.55, y);
      ctx.quadraticCurveTo(x, y - 5 * s, x + R * 0.55, y);
      ctx.stroke();
    }
    // 돌과 선인장
    ctx.fillStyle = '#a58c66';
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.ellipse(cx + (rand() * 2 - 1) * R * 0.6, cy + (rand() * 2 - 1) * R * 0.6, 1.6 * s, 1 * s, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    const cxs = cx + R * 0.42;
    const cys = cy + R * 0.35;
    ctx.fillStyle = '#5f8a3e';
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#5f8a3e';
    ctx.lineWidth = 1.6 * s;
    ctx.beginPath();
    ctx.moveTo(cxs, cys + 3 * s);
    ctx.lineTo(cxs, cys - 4 * s);
    ctx.moveTo(cxs, cys - 0.5 * s);
    ctx.lineTo(cxs - 2 * s, cys - 1 * s);
    ctx.lineTo(cxs - 2 * s, cys - 3 * s);
    ctx.moveTo(cxs, cys + 0.5 * s);
    ctx.lineTo(cxs + 2 * s, cys);
    ctx.lineTo(cxs + 2 * s, cys - 2 * s);
    ctx.stroke();
  }
}

// ---------- 판: 바다 + 나무 테두리 ----------
export function drawSea(ctx, frame) {
  if (IMG.sea) {
    // 그림은 나무 테두리까지 포함한 육각형 판
    const w = frame.w + 3.5;
    const h = frame.h + 3.5;
    ctx.drawImage(IMG.sea, -w, -h, w * 2, h * 2);
    return;
  }
  const top = frame.w - frame.h / Math.sqrt(3);
  const outline = (pad) => {
    const w = frame.w + pad;
    const h = frame.h + pad * 0.87;
    const t = w - h / Math.sqrt(3);
    poly(ctx, [[w, 0], [t, h], [-t, h], [-w, 0], [-t, -h], [t, -h]]);
  };
  // 나무 테두리
  outline(5);
  ctx.fillStyle = '#7a4c27';
  ctx.fill();
  outline(3.6);
  ctx.fillStyle = '#a87443';
  ctx.fill();
  // 물
  outline(0);
  const g = ctx.createRadialGradient(0, 0, frame.h * 0.3, 0, 0, frame.w);
  g.addColorStop(0, '#3a86a8');
  g.addColorStop(1, '#24607d');
  ctx.fillStyle = g;
  ctx.fill();
  // 물결
  ctx.save();
  outline(0);
  ctx.clip();
  const rand = rng(7);
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 0.7;
  ctx.lineCap = 'round';
  for (let i = 0; i < 90; i++) {
    const x = (rand() * 2 - 1) * frame.w;
    const y = (rand() * 2 - 1) * frame.h;
    ctx.beginPath();
    ctx.moveTo(x - 2.5, y);
    ctx.quadraticCurveTo(x - 1.2, y - 1.4, x, y);
    ctx.quadraticCurveTo(x + 1.2, y - 1.4, x + 2.5, y);
    ctx.stroke();
  }
  ctx.restore();
  void top;
}

// 판지 타일: 그림자 → 그림 → 빛 받는 가장자리
export function drawTile(ctx, h, terrain) {
  ctx.save();
  ctx.translate(0.7, 1.1);
  hexPath(ctx, h.x, h.y, 0.99);
  ctx.fillStyle = 'rgba(10,30,40,0.45)';
  ctx.fill();
  ctx.restore();
  const img = IMG['tile-' + terrain];
  if (img) {
    const k = 0.985;
    ctx.save();
    hexPath(ctx, h.x, h.y, k);
    ctx.clip();
    ctx.drawImage(img, h.x - 24 * k, h.y - HEX_T * k, 48 * k, HEX_T * 2 * k);
    ctx.restore();
    hexPath(ctx, h.x, h.y, k);
    ctx.strokeStyle = 'rgba(40,25,10,0.45)';
    ctx.lineWidth = 0.4;
    ctx.stroke();
    return;
  }
  ctx.save();
  hexPath(ctx, h.x, h.y, 0.97);
  ctx.clip();
  paintTerrain(ctx, terrain, h.x, h.y, 26, h.id + 1);
  ctx.restore();
  // 가장자리: 왼쪽 위는 밝게, 오른쪽 아래는 어둡게
  const pts = CORNER_OFFSETS.map(([dx, dy]) => [h.x + dx * 0.93, h.y + dy * 0.93]);
  ctx.lineWidth = 1.1;
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 6];
    const lit = i === 4 || i === 5 || i === 0;
    ctx.strokeStyle = lit ? 'rgba(255,255,240,0.4)' : 'rgba(0,0,0,0.22)';
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }
  hexPath(ctx, h.x, h.y, 0.97);
  ctx.strokeStyle = 'rgba(40,25,10,0.55)';
  ctx.lineWidth = 0.5;
  ctx.stroke();
}

// ---------- 숫자 토큰: 크림색 판지 원판 ----------
export function drawToken(ctx, x, y, n, r = 9.6) {
  if (IMG.token) tokenImage(ctx, x, y, r);
  else diskToken(ctx, x, y, r);
  tokenText(ctx, x, y, n, r);
}

// 원판 그림은 그림 전체가 원판이다. 그림자는 직접 그린다.
function tokenImage(ctx, x, y, r) {
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(x + 0.5, y + 1, r, r * 0.97, 0, 0, Math.PI * 2);
  ctx.fill();
  const w = (2 * r) / 0.98;
  ctx.drawImage(IMG.token, x - w / 2, y - w / 2, w, w);
}

function diskToken(ctx, x, y, r) {
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(x + 0.6, y + 1.1, r, r * 0.96, 0, 0, Math.PI * 2);
  ctx.fill();
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  g.addColorStop(0, '#fffaf0');
  g.addColorStop(1, '#eadbb5');
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = 0.6;
  ctx.strokeStyle = '#b59a63';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, r - 1.3, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(150,120,70,0.35)';
  ctx.lineWidth = 0.35;
  ctx.stroke();
}

function tokenText(ctx, x, y, n, r) {
  const red = n === 6 || n === 8;
  ctx.fillStyle = red ? RED : INK;
  ctx.font = `700 ${red ? r * 1.08 : r * 0.98}px ${SERIF}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(n), x, y - r * 0.12);
  const pips = PIPS[n];
  for (let i = 0; i < pips; i++) {
    ctx.beginPath();
    ctx.arc(x + (i - (pips - 1) / 2) * r * 0.17, y + r * 0.55, r * 0.07, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ---------- 항구: 나무 부두 두 개 + 배지 ----------
const RES_TERRAIN = { wood: 'forest', brick: 'hills', wool: 'pasture', grain: 'fields', ore: 'mountains' };

function portSpot(topo, edgeId) {
  const e = topo.edges[edgeId];
  const h = topo.hexes[e.hexes[0]];
  const nx = e.x - h.x;
  const ny = e.y - h.y;
  const len = Math.hypot(nx, ny);
  return { x: e.x + (nx / len) * 14, y: e.y + (ny / len) * 14 };
}

// 자원 기호 하나 (항구 배지 등 작은 자리): 나무 한 그루, 양 한 마리, 벽돌 더미, 밀 다발, 산 하나
export function resourceSymbol(ctx, res, x, y, k = 1) {
  if (res === 'wood') tree(ctx, x, y + 2.2 * k, 3.6 * k);
  else if (res === 'wool') sheep(ctx, x, y + 0.2 * k, 2.7 * k, false);
  else if (res === 'brick') brickStack(ctx, x, y + 1.6 * k, 4.4 * k);
  else if (res === 'ore') peak(ctx, x, y + 2 * k, 3.4 * k, 4.6 * k);
  else if (res === 'grain') {
    ctx.strokeStyle = '#9a6a16';
    ctx.lineWidth = 0.4 * k;
    for (const a of [-0.4, 0, 0.4]) {
      ctx.beginPath();
      ctx.moveTo(x, y + 2.4 * k);
      ctx.lineTo(x + Math.sin(a) * 3 * k, y + 2.4 * k - Math.cos(a) * 3 * k);
      ctx.stroke();
      ctx.fillStyle = '#c8901f';
      ctx.beginPath();
      ctx.ellipse(x + Math.sin(a) * 3.4 * k, y + 2.4 * k - Math.cos(a) * 3.4 * k, 0.7 * k, 1.5 * k, a, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// 항구 그림 속 기준점 (그림 크기에 대한 비율): 배지 중심, 부두 끝
// 항구 그림 속 기준점 (그림 크기에 대한 비율): 배지 중심, 왼쪽·오른쪽 부두 끝
const PORT_PTS = { badge: [0.5, 0.38], pier1: [0.07, 0.74], pier2: [0.93, 0.76] };

function badgeText(ctx, port, x, y, r) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const k = r / 7.8;
  if (port.type === 'generic') {
    ctx.fillStyle = INK;
    ctx.font = `700 ${5.6 * k}px ${SERIF}`;
    ctx.fillText('3:1', x, y + 0.4 * k);
    return;
  }
  ctx.beginPath();
  ctx.arc(x, y - 1.9 * k, 4.1 * k, 0, Math.PI * 2);
  ctx.fillStyle = TABLE_TERRAIN[RES_TERRAIN[port.type]][1];
  ctx.fill();
  ctx.save();
  ctx.clip();
  resourceSymbol(ctx, port.type, x, y - 2.2 * k, 1.25 * k);
  ctx.restore();
  ctx.fillStyle = INK;
  ctx.font = `700 ${4.4 * k}px ${SERIF}`;
  ctx.fillText('2:1', x, y + 4.6 * k);
}

export function drawPort(ctx, topo, port) {
  const g = portSpot(topo, port.edge);
  if (IMG.port) {
    // 그림의 세 기준점(배지·부두 끝 둘)을 판 위 세 점(항구 자리·두 마을 자리 쪽)에 맞춘다
    const img = IMG.port;
    const P = (pt) => [pt[0] * img.width, pt[1] * img.height];
    const B = P(PORT_PTS.badge);
    const u = P(PORT_PTS.pier1).map((v, i) => v - B[i]);
    const w = P(PORT_PTS.pier2).map((v, i) => v - B[i]);
    let [a, b] = port.vertices.map((v) => {
      const vv = topo.vertices[v];
      return [vv.x + (g.x - vv.x) * 0.12 - g.x, vv.y + (g.y - vv.y) * 0.12 - g.y];
    });
    // 뒤집혀 보이지 않게 그림과 같은 방향(시계/반시계)으로 짝을 맞춘다
    const det = u[0] * w[1] - u[1] * w[0];
    if (Math.sign(a[0] * b[1] - a[1] * b[0]) !== Math.sign(det)) [a, b] = [b, a];
    const m00 = (a[0] * w[1] - b[0] * u[1]) / det;
    const m01 = (b[0] * u[0] - a[0] * w[0]) / det;
    const m10 = (a[1] * w[1] - b[1] * u[1]) / det;
    const m11 = (b[1] * u[0] - a[1] * w[0]) / det;
    ctx.save();
    ctx.transform(m00, m10, m01, m11, g.x - (m00 * B[0] + m01 * B[1]), g.y - (m10 * B[0] + m11 * B[1]));
    ctx.drawImage(img, 0, 0);
    ctx.restore();
    // 그림 속 배지 위에 원판을 얹어 비율을 크게 쓴다
    const r = 6.8;
    if (IMG.token) tokenImage(ctx, g.x, g.y, r);
    else diskToken(ctx, g.x, g.y, r);
    badgeText(ctx, port, g.x, g.y, r);
    return;
  }
  for (const v of port.vertices) {
    const vv = topo.vertices[v];
    const ax = g.x + (vv.x - g.x) * 0.3;
    const ay = g.y + (vv.y - g.y) * 0.3;
    const bx = vv.x + (g.x - vv.x) * 0.08;
    const by = vv.y + (g.y - vv.y) * 0.08;
    ctx.lineCap = 'butt';
    ctx.strokeStyle = '#5b3a1e';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.strokeStyle = '#b4834e';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // 널빤지 금
    const len = Math.hypot(bx - ax, by - ay);
    const ux = (bx - ax) / len;
    const uy = (by - ay) / len;
    ctx.strokeStyle = '#5b3a1e';
    ctx.lineWidth = 0.35;
    for (let d = 1.5; d < len; d += 1.6) {
      ctx.beginPath();
      ctx.moveTo(ax + ux * d - uy * 0.8, ay + uy * d + ux * 0.8);
      ctx.lineTo(ax + ux * d + uy * 0.8, ay + uy * d - ux * 0.8);
      ctx.stroke();
    }
  }
  const r = 7.8;
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.arc(g.x + 0.5, g.y + 0.9, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(g.x, g.y, r, 0, Math.PI * 2);
  ctx.fillStyle = CREAM;
  ctx.fill();
  ctx.strokeStyle = '#8a6a3a';
  ctx.lineWidth = 0.6;
  ctx.stroke();
  badgeText(ctx, port, g.x, g.y, r);
}

// ---------- 나무 말 ----------
function shadowBlob(ctx, x, y, rx, ry) {
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

// 박공지붕 집 덩어리 하나: 앞면(박공) + 옆면 + 지붕 (깊이 d만큼 오른쪽 위로)
function gableHouse(ctx, color, x0, base, w, h, roofH, d) {
  const dx = d;
  const dy = -d * 0.55;
  const top = base - h;
  const apex = [x0 + w / 2, top - roofH];
  const line = shade(color, -0.55);
  const faces = [
    // 옆벽
    [[[x0 + w, base], [x0 + w + dx, base + dy], [x0 + w + dx, top + dy], [x0 + w, top]], shade(color, -0.28)],
    // 지붕 (오른쪽 경사면)
    [[apex, [apex[0] + dx, apex[1] + dy], [x0 + w + dx, top + dy], [x0 + w, top]], shade(color, 0.12)],
    // 앞면 박공
    [[[x0, base], [x0 + w, base], [x0 + w, top], apex, [x0, top]], color],
  ];
  for (const [pts, fill] of faces) {
    poly(ctx, pts);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = line;
    ctx.lineWidth = 0.4;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

function flatBox(ctx, color, x0, base, w, h, d) {
  const dx = d;
  const dy = -d * 0.55;
  const top = base - h;
  const line = shade(color, -0.55);
  const faces = [
    [[[x0 + w, base], [x0 + w + dx, base + dy], [x0 + w + dx, top + dy], [x0 + w, top]], shade(color, -0.28)],
    [[[x0, top], [x0 + w, top], [x0 + w + dx, top + dy], [x0 + dx, top + dy]], shade(color, 0.18)],
    [[[x0, base], [x0 + w, base], [x0 + w, top], [x0, top]], color],
  ];
  for (const [pts, fill] of faces) {
    poly(ctx, pts);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = line;
    ctx.lineWidth = 0.4;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

export function drawSettlement(ctx, x, y, color) {
  if (IMG.settlement) {
    // 그림 속 말 몸통: 가로 3.8%~77.5%, 세로 3.8%~92.5% (나머지는 그림자)
    const img = tinted('settlement', color.main);
    const w = 10.5 / 0.737;
    const hh = (w * img.height) / img.width;
    ctx.drawImage(img, x - w * 0.407, y - hh * 0.588, w, hh);
    return;
  }
  shadowBlob(ctx, x + 1.2, y + 4.6, 5.6, 1.6);
  gableHouse(ctx, color.main, x - 4.6, y + 4.6, 6.4, 4.8, 3.6, 3.2);
}

export function drawCity(ctx, x, y, color) {
  if (IMG.city) {
    // 그림 속 말 몸통: 가로 3%~79%, 세로 3.4%~93.9%
    const img = tinted('city', color.main);
    const w = 15 / 0.76;
    const hh = (w * img.height) / img.width;
    ctx.drawImage(img, x - w * 0.41, y - hh * 0.577, w, hh);
    return;
  }
  shadowBlob(ctx, x + 1.2, y + 5.4, 8.6, 2);
  // 오른쪽 낮은 건물 → 왼쪽 높은 건물 (앞)
  flatBox(ctx, color.main, x - 0.6, y + 5.4, 7, 4.6, 3);
  gableHouse(ctx, color.main, x - 7.2, y + 5.4, 6.6, 7.4, 3.6, 3);
}

// 도로 그림 속 막대의 축: 왼쪽 끝·오른쪽 끝 (그림 크기에 대한 비율)
const ROAD_AXIS = [[0.12, 0.72], [0.78, 0.27]];

export function drawRoad(ctx, ax, ay, bx, by, color) {
  const len = Math.hypot(bx - ax, by - ay);
  const ang = Math.atan2(by - ay, bx - ax);
  if (IMG.road) {
    const img = tinted('road', color.main);
    const [[x0, y0], [x1, y1]] = ROAD_AXIS.map(([px, py]) => [px * img.width, py * img.height]);
    const axisLen = Math.hypot(x1 - x0, y1 - y0);
    const a0 = Math.atan2(y1 - y0, x1 - x0);
    const k = (len * 0.68) / axisLen;
    ctx.save();
    ctx.translate((ax + bx) / 2, (ay + by) / 2);
    ctx.rotate(ang);
    ctx.scale(1, 0.72); // 막대를 조금 가늘게
    ctx.rotate(-a0);
    ctx.scale(k, k);
    ctx.drawImage(img, -(x0 + x1) / 2, -(y0 + y1) / 2);
    ctx.restore();
    return;
  }
  const L = len * 0.64;
  const T = 3.2;
  // 화면 아래쪽(두께) 방향을 막대 좌표로 바꾼다
  const dz = 1.3;
  const sx = Math.sin(ang) * dz;
  const sy = Math.cos(ang) * dz;
  ctx.save();
  ctx.translate((ax + bx) / 2, (ay + by) / 2);
  ctx.rotate(ang);
  const rect = (ox, oy) => {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(-L / 2 + ox, -T / 2 + oy, L, T, 0.8);
    else ctx.rect(-L / 2 + ox, -T / 2 + oy, L, T);
  };
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  rect(sx + 0.5, sy + 0.8);
  ctx.fill();
  ctx.fillStyle = shade(color.main, -0.35);
  rect(sx, sy);
  ctx.fill();
  ctx.fillStyle = color.main;
  rect(0, 0);
  ctx.fill();
  ctx.strokeStyle = shade(color.main, -0.55);
  ctx.lineWidth = 0.4;
  ctx.stroke();
  // 나뭇결 빛
  ctx.fillStyle = shade(color.main, 0.3);
  ctx.globalAlpha = 0.55;
  ctx.fillRect(-L / 2 + 1, -T / 2 + 0.5, L - 2, 0.6);
  ctx.globalAlpha = 1;
  ctx.restore();
}

// 도둑: 회색 나무 말 (받침 + 몸통 + 머리)
export function drawRobber(ctx, x, y) {
  if (IMG.robber) {
    // 그림 속 말: 가로 5%~64%, 세로 3.3%~93.5% (오른쪽은 그림자)
    // 어두운 판에서도 보이게 크림색 테두리와 은은한 빛을 두른다
    const lit = litRobber();
    const hh = 18.5 / 0.902;
    const k = hh / IMG.robber.height;
    const w = IMG.robber.width * k;
    ctx.save();
    ctx.shadowColor = 'rgba(255, 250, 230, 1)';
    ctx.shadowBlur = 9 * (ctx.getTransform().a || 1);
    ctx.drawImage(lit.canvas, x - w * 0.345 - lit.pad * k, y + 1 - hh * 0.935 - lit.pad * k, lit.canvas.width * k, lit.canvas.height * k);
    ctx.restore();
    return;
  }
  shadowBlob(ctx, x + 1, y + 0.6, 5.2, 1.7);
  const g = ctx.createLinearGradient(x - 5, 0, x + 5, 0);
  g.addColorStop(0, '#7b7f84');
  g.addColorStop(0.45, '#4a4e54');
  g.addColorStop(1, '#23262a');
  ctx.fillStyle = g;
  ctx.strokeStyle = '#151719';
  ctx.lineWidth = 0.4;
  // 받침
  ctx.beginPath();
  ctx.ellipse(x, y - 0.4, 4.4, 1.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // 몸통
  ctx.beginPath();
  ctx.moveTo(x - 3.6, y - 0.8);
  ctx.bezierCurveTo(x - 3.4, y - 4, x - 1.4, y - 6, x - 1.5, y - 9);
  ctx.lineTo(x + 1.5, y - 9);
  ctx.bezierCurveTo(x + 1.4, y - 6, x + 3.4, y - 4, x + 3.6, y - 0.8);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // 목 테
  ctx.beginPath();
  ctx.ellipse(x, y - 9, 2.2, 0.8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // 머리
  const hg = ctx.createRadialGradient(x - 1, y - 12.2, 0.3, x, y - 11.5, 2.9);
  hg.addColorStop(0, '#9a9ea3');
  hg.addColorStop(1, '#2b2e32');
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.arc(x, y - 11.6, 2.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

// ---------- 카드 (가로 50 × 세로 70) ----------
export const CARD_W = 50;
export const CARD_H = 70;
const RES_NAMES = { wood: '나무', brick: '벽돌', wool: '양모', grain: '밀', ore: '철광석' };
const DEV = {
  knight: { name: '기사', bg: ['#6d5a8f', '#3f3160'] },
  victoryPoint: { name: '승리 점수', bg: ['#c39a3a', '#8a6420'] },
  roadBuilding: { name: '도로 건설', bg: ['#4f8a5b', '#2c5a37'] },
  yearOfPlenty: { name: '풍년', bg: ['#d0a640', '#9c7420'] },
  monopoly: { name: '독점', bg: ['#a8483a', '#6e2a20'] },
};

function rounded(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

function cardFrame(ctx) {
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  rounded(ctx, 0.8, 1.2, CARD_W, CARD_H, 4);
  ctx.fill();
  rounded(ctx, 0, 0, CARD_W, CARD_H, 4);
  ctx.fillStyle = CREAM;
  ctx.fill();
  ctx.strokeStyle = '#a88a55';
  ctx.lineWidth = 0.8;
  ctx.stroke();
}

function cardTitle(ctx, text) {
  ctx.fillStyle = INK;
  ctx.font = `700 ${text.length > 3 ? 6.6 : 7.6}px ${SERIF}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, CARD_W / 2, CARD_H - 9);
}

const EMBLEMS = {
  knight(ctx, x, y) {
    // 방패 + 칼
    ctx.strokeStyle = '#e8e2d2';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x - 9, y + 9);
    ctx.lineTo(x + 9, y - 9);
    ctx.stroke();
    ctx.strokeStyle = '#c9a24a';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(x - 9, y + 3);
    ctx.lineTo(x - 3, y + 9);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 7, y - 9);
    ctx.lineTo(x + 7, y - 9);
    ctx.lineTo(x + 7, y - 1);
    ctx.quadraticCurveTo(x + 7, y + 7, x, y + 11);
    ctx.quadraticCurveTo(x - 7, y + 7, x - 7, y - 1);
    ctx.closePath();
    ctx.fillStyle = '#d9d2c0';
    ctx.fill();
    ctx.strokeStyle = '#2a2118';
    ctx.lineWidth = 0.6;
    ctx.stroke();
    ctx.fillStyle = '#a8483a';
    ctx.fillRect(x - 1.2, y - 7.5, 2.4, 15);
    ctx.fillRect(x - 5.5, y - 2.5, 11, 2.4);
  },
  victoryPoint(ctx, x, y) {
    // 작은 성당
    flatBox(ctx, '#e9dfc6', x - 9, y + 10, 10, 8, 3);
    gableHouse(ctx, '#f1e8d2', x - 2, y + 10, 8, 12, 6, 3);
    ctx.fillStyle = '#c9a24a';
    ctx.fillRect(x + 1.4, y - 14, 1.2, 4);
    ctx.fillRect(x + 0.4, y - 13, 3.2, 1.1);
  },
  roadBuilding(ctx, x, y) {
    drawRoad(ctx, x - 12, y + 6, x + 6, y - 8, { main: '#c98a4b' });
    drawRoad(ctx, x - 6, y + 12, x + 12, y - 2, { main: '#c98a4b' });
  },
  yearOfPlenty(ctx, x, y) {
    // 곡식 바구니
    ctx.fillStyle = '#e9c45a';
    for (const [dx, dy] of [[-5, -4], [0, -7], [5, -4], [-2, -2], [3, -2]]) {
      ctx.beginPath();
      ctx.ellipse(x + dx, y + dy, 2.2, 4.2, dx * 0.06, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#7d4f24';
    ctx.beginPath();
    ctx.moveTo(x - 10, y);
    ctx.lineTo(x + 10, y);
    ctx.lineTo(x + 7, y + 10);
    ctx.lineTo(x - 7, y + 10);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#a6713c';
    ctx.lineWidth = 0.8;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(x - 10 + i * 0.75, y + i * 2.5);
      ctx.lineTo(x + 10 - i * 0.75, y + i * 2.5);
      ctx.stroke();
    }
  },
  monopoly(ctx, x, y) {
    // 동전 주머니
    ctx.fillStyle = '#e3cf9a';
    ctx.beginPath();
    ctx.moveTo(x - 3, y - 8);
    ctx.quadraticCurveTo(x - 12, y + 2, x - 8, y + 10);
    ctx.lineTo(x + 8, y + 10);
    ctx.quadraticCurveTo(x + 12, y + 2, x + 3, y - 8);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#2a2118';
    ctx.lineWidth = 0.6;
    ctx.stroke();
    ctx.fillStyle = '#7d4f24';
    ctx.fillRect(x - 4, y - 9.5, 8, 2.2);
    ctx.fillStyle = '#c9a24a';
    ctx.beginPath();
    ctx.arc(x, y + 3, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#8a6420';
    ctx.font = `700 5px ${SERIF}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('₩', x, y + 3.3);
  },
};

// 카드 한 장 (0,0)~(50,70). name: 자원 이름 · 발전 카드 종류 · 'devBack'
export function drawCard(ctx, name) {
  if (name === 'devBack' && IMG['card-back']) {
    ctx.save();
    rounded(ctx, 0, 0, CARD_W, CARD_H, 4);
    ctx.clip();
    ctx.drawImage(IMG['card-back'], 0, 0, CARD_W, CARD_H);
    ctx.restore();
    return;
  }
  if (name === 'devBack') {
    rounded(ctx, 0, 0, CARD_W, CARD_H, 4);
    const g = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
    g.addColorStop(0, '#2f5f5a');
    g.addColorStop(1, '#173634');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#c9a24a';
    ctx.lineWidth = 0.8;
    rounded(ctx, 3, 3, CARD_W - 6, CARD_H - 6, 3);
    ctx.stroke();
    // 육각형 무늬
    ctx.save();
    rounded(ctx, 3, 3, CARD_W - 6, CARD_H - 6, 3);
    ctx.clip();
    ctx.strokeStyle = 'rgba(201,162,74,0.35)';
    ctx.lineWidth = 0.5;
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 6; c++) {
        const x = c * 10 + (r % 2) * 5;
        const y = r * 8.6;
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = Math.PI / 6 + (i * Math.PI) / 3;
          ctx.lineTo(x + Math.cos(a) * 4.6, y + Math.sin(a) * 4.6);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }
    ctx.restore();
    ctx.fillStyle = '#c9a24a';
    ctx.font = `700 15px ${SERIF}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', CARD_W / 2, CARD_H / 2 + 1);
    return;
  }
  cardFrame(ctx);
  // 그림 창
  ctx.save();
  rounded(ctx, 4, 4, CARD_W - 8, 48, 2.5);
  ctx.clip();
  const art = IMG['card-' + name];
  if (art) {
    // 창(42×48)을 꽉 채우도록 (넘치는 쪽은 잘린다)
    const k = Math.max((CARD_W - 8) / art.width, 48 / art.height);
    const ww = art.width * k;
    const hh = art.height * k;
    ctx.drawImage(art, 4 - (ww - (CARD_W - 8)) / 2, 4 - (hh - 48) / 2, ww, hh);
  } else if (RES_NAMES[name]) {
    paintTerrain(ctx, RES_TERRAIN[name], CARD_W / 2, 28, 26, 11, { keepCenter: false, big: 1.9 });
  } else {
    const [a, b] = DEV[name].bg;
    const g = ctx.createLinearGradient(0, 4, 0, 52);
    g.addColorStop(0, a);
    g.addColorStop(1, b);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, CARD_W, CARD_H);
    EMBLEMS[name](ctx, CARD_W / 2, 28);
  }
  ctx.restore();
  rounded(ctx, 4, 4, CARD_W - 8, 48, 2.5);
  ctx.strokeStyle = '#a88a55';
  ctx.lineWidth = 0.6;
  ctx.stroke();
  cardTitle(ctx, RES_NAMES[name] || DEV[name].name);
}
