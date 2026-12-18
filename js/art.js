// 그림: 평평한 지형 타일과 기호 하나씩, 흰 숫자 토큰·항구, 색 실루엣 말, 아이콘 (모두 캔버스 벡터)
import { CORNER_OFFSETS, layoutOf } from './board.js';
import { PIPS } from './constants.js';
import * as table from './art-table.js';

// 요소마다 그림 스타일: 'flat'(지금의 평면 그림) 또는 'table'(실제 보드게임 같은 그림)
export const ART_ELEMENTS = ['board', 'tokens', 'ports', 'settlement', 'city', 'road', 'robber', 'cards'];
export const artStyle = Object.fromEntries(ART_ELEMENTS.map((k) => [k, 'flat']));
export function setArtStyle(styles = {}) {
  if (typeof styles === 'string') styles = Object.fromEntries(ART_ELEMENTS.map((k) => [k, styles]));
  for (const k of ART_ELEMENTS) if (styles[k] === 'flat' || styles[k] === 'table') artStyle[k] = styles[k];
  iconCache.clear();
  cardCache.clear();
}
// 보드게임 그림 파일: 받기 시작, 다 오면 알림, 판을 다시 그릴지 가늠하는 번호
export function loadArtImages() {
  table.loadImages();
}
export function onArtImages(cb) {
  table.onImagesLoaded(() => {
    iconCache.clear();
    cardCache.clear();
    cb();
  });
}
export const artVersion = () => table.imageVersion() + ':' + ART_ELEMENTS.map((k) => artStyle[k][0]).join('');
// 손패의 자원 카드 한 장 통째 그림 (보드게임 카드 그림이 있을 때만)
export function cardFaceURL(res) {
  return isTable('cards') && table.hasImage('card-full-' + res) ? table.imageURL('card-full-' + res) : null;
}
// 손패에 쓰는 카드 그림 (보드게임 카드 그림이 있을 때만)
export function cardArtURL(name) {
  return isTable('cards') && table.hasImage('card-' + name) ? table.imageURL('card-' + name) : null;
}
const isTable = (k) => artStyle[k] === 'table';

export const INK = '#22303a';
const PAPER = '#ffffff';
const RED = '#c4402f';
const FONT = '"IBM Plex Sans KR", "Noto Sans KR", system-ui, sans-serif';

export const TERRAIN = {
  forest: '#4f7f55',
  pasture: '#9cc56f',
  fields: '#e4c25a',
  hills: '#c9714a',
  mountains: '#8f9aa5',
  desert: '#e2d5ae',
};
// 자원 → 그 자원이 나는 지형
const RES_TERRAIN = { wood: 'forest', brick: 'hills', wool: 'pasture', grain: 'fields', ore: 'mountains' };
const SEA = '#a9c4d4';
const GLYPH = 'rgba(34,48,58,0.55)';

function hexPath(ctx, cx, cy, scale) {
  ctx.beginPath();
  CORNER_OFFSETS.forEach(([dx, dy], i) => (i ? ctx.lineTo(cx + dx * scale, cy + dy * scale) : ctx.moveTo(cx + dx * scale, cy + dy * scale)));
  ctx.closePath();
}

// ---------- 지형 기호 (중심 x, y, 크기 s ≈ 기호 반지름) ----------
export const GLYPHS = {
  forest(ctx, x, y, s) {
    for (const [dx, h] of [[-0.75, 0.9], [0, 1.15], [0.75, 0.9]]) {
      ctx.beginPath();
      ctx.moveTo(x + dx * s, y - h * s);
      ctx.lineTo(x + dx * s + 0.45 * s, y + 0.55 * s);
      ctx.lineTo(x + dx * s - 0.45 * s, y + 0.55 * s);
      ctx.closePath();
      ctx.fill();
    }
  },
  pasture(ctx, x, y, s) {
    for (const [dx, dy, r] of [[-0.45, 0.1, 0.42], [0.05, -0.2, 0.5], [0.5, 0.12, 0.4], [0.02, 0.32, 0.38]]) {
      ctx.beginPath();
      ctx.arc(x + dx * s, y + dy * s, r * s, 0, Math.PI * 2);
      ctx.fill();
    }
  },
  fields(ctx, x, y, s) {
    ctx.lineCap = 'round';
    ctx.lineWidth = 0.16 * s;
    for (const dx of [-0.6, 0, 0.6]) {
      ctx.beginPath();
      ctx.moveTo(x + dx * s, y + 0.8 * s);
      ctx.lineTo(x + dx * s, y - 0.3 * s);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(x + dx * s, y - 0.55 * s, 0.2 * s, 0.42 * s, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  },
  hills(ctx, x, y, s) {
    const w = 0.78 * s;
    const h = 0.42 * s;
    const g = 0.12 * s;
    for (const [bx, by] of [[-w - g / 2, 0.1 * s], [g / 2, 0.1 * s], [-w / 2, -h - g + 0.1 * s]]) ctx.fillRect(x + bx, y + by, w, h);
  },
  mountains(ctx, x, y, s) {
    for (const [dx, h, w] of [[-0.42, 0.85, 0.75], [0.38, 1.2, 0.85]]) {
      ctx.beginPath();
      ctx.moveTo(x + dx * s, y - h * s + 0.3 * s);
      ctx.lineTo(x + dx * s + w * s, y + 0.7 * s);
      ctx.lineTo(x + dx * s - w * s, y + 0.7 * s);
      ctx.closePath();
      ctx.fill();
    }
  },
  desert(ctx, x, y, s) {
    ctx.lineCap = 'round';
    ctx.lineWidth = 0.16 * s;
    for (const [dy, w] of [[-0.25, 0.9], [0.35, 0.6]]) {
      ctx.beginPath();
      ctx.moveTo(x - w * s, y + dy * s);
      ctx.quadraticCurveTo(x, y + dy * s - 0.5 * s, x + w * s, y + dy * s);
      ctx.stroke();
    }
  },
};

function drawToken(ctx, x, y, n) {
  if (isTable('tokens')) return table.drawToken(ctx, x, y, n);
  ctx.beginPath();
  ctx.arc(x, y, 9.4, 0, Math.PI * 2);
  ctx.fillStyle = PAPER;
  ctx.fill();
  const red = n === 6 || n === 8;
  ctx.fillStyle = red ? RED : INK;
  ctx.font = `700 ${red ? 9.4 : 8.6}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(n), x, y - 1.2);
  const pips = PIPS[n];
  for (let i = 0; i < pips; i++) {
    ctx.beginPath();
    ctx.arc(x + (i - (pips - 1) / 2) * 1.6, y + 5, 0.6, 0, Math.PI * 2);
    ctx.fill();
  }
}

function portSpot(topo, edgeId) {
  const e = topo.edges[edgeId];
  const h = topo.hexes[e.hexes[0]];
  const nx = e.x - h.x;
  const ny = e.y - h.y;
  const len = Math.hypot(nx, ny);
  return { x: e.x + (nx / len) * 14, y: e.y + (ny / len) * 14 };
}

function drawPort(ctx, topo, port) {
  if (isTable('ports')) return table.drawPort(ctx, topo, port);
  const g = portSpot(topo, port.edge);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.7;
  ctx.lineCap = 'round';
  for (const v of port.vertices) {
    const vv = topo.vertices[v];
    ctx.beginPath();
    ctx.moveTo(g.x + (vv.x - g.x) * 0.38, g.y + (vv.y - g.y) * 0.38);
    ctx.lineTo(vv.x + (g.x - vv.x) * 0.12, vv.y + (g.y - vv.y) * 0.12);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(g.x, g.y, 7.6, 0, Math.PI * 2);
  ctx.fillStyle = PAPER;
  ctx.fill();
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = INK;
  if (port.type === 'generic') {
    ctx.font = `700 5.4px ${FONT}`;
    ctx.fillText('3:1', g.x, g.y + 0.3);
  } else {
    ctx.fillStyle = TERRAIN[RES_TERRAIN[port.type]];
    GLYPHS[RES_TERRAIN[port.type]](ctx, g.x, g.y - 2.4, 2.6);
    ctx.fillStyle = INK;
    ctx.font = `700 4.2px ${FONT}`;
    ctx.fillText('2:1', g.x, g.y + 4);
  }
}

// 정적 보드: 평평한 바다 → 흰 틈 → 지형 → 기호 → 숫자
export function drawBoardBase(ctx, board) {
  // 판 모양(기본판·5~6인 확장판)에 맞는 위상과 바다 틀
  const { topo, frame } = layoutOf(board);
  if (isTable('board')) {
    table.drawSea(ctx, frame);
    for (const port of board.ports) drawPort(ctx, topo, port);
    for (const h of topo.hexes) table.drawTile(ctx, h, board.hexes[h.id].terrain);
    for (const h of topo.hexes) {
      const { number } = board.hexes[h.id];
      if (number) drawToken(ctx, h.x, h.y + 1.5, number);
    }
    return;
  }
  // 바다: 좌우가 뾰족하고 위아래가 평평한 육각형 (가로 반지름 w, 위아래 변 높이 h)
  const top = frame.w - frame.h / Math.sqrt(3);
  ctx.beginPath();
  ctx.moveTo(frame.w, 0);
  ctx.lineTo(top, frame.h);
  ctx.lineTo(-top, frame.h);
  ctx.lineTo(-frame.w, 0);
  ctx.lineTo(-top, -frame.h);
  ctx.lineTo(top, -frame.h);
  ctx.closePath();
  ctx.fillStyle = SEA;
  ctx.fill();
  for (const port of board.ports) drawPort(ctx, topo, port);
  ctx.fillStyle = PAPER;
  for (const h of topo.hexes) {
    hexPath(ctx, h.x, h.y, 1.03);
    ctx.fill();
  }
  for (const h of topo.hexes) {
    const { terrain, number } = board.hexes[h.id];
    hexPath(ctx, h.x, h.y, 0.955);
    ctx.fillStyle = TERRAIN[terrain];
    ctx.fill();
    ctx.fillStyle = GLYPH;
    ctx.strokeStyle = GLYPH;
    if (number) GLYPHS[terrain](ctx, h.x, h.y - 18.5, 4.6);
    else GLYPHS[terrain](ctx, h.x, h.y, 8);
    if (number) drawToken(ctx, h.x, h.y + 1.5, number);
  }
}

// ---------- 말: 평평한 실루엣 + 가는 테두리 ----------
function outlined(ctx, color, path) {
  ctx.lineJoin = 'round';
  path();
  ctx.fillStyle = color.main;
  ctx.fill();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = INK;
  ctx.stroke();
}

export function drawSettlement(ctx, x, y, color) {
  if (isTable('settlement')) return table.drawSettlement(ctx, x, y, color);
  outlined(ctx, color, () => {
    ctx.beginPath();
    ctx.moveTo(x - 4.5, y + 4.5);
    ctx.lineTo(x + 4.5, y + 4.5);
    ctx.lineTo(x + 4.5, y - 1);
    ctx.lineTo(x, y - 5.5);
    ctx.lineTo(x - 4.5, y - 1);
    ctx.closePath();
  });
}

export function drawCity(ctx, x, y, color) {
  if (isTable('city')) return table.drawCity(ctx, x, y, color);
  outlined(ctx, color, () => {
    ctx.beginPath();
    ctx.moveTo(x - 7, y + 5);
    ctx.lineTo(x + 7, y + 5);
    ctx.lineTo(x + 7, y - 1.5);
    ctx.lineTo(x + 2.5, y - 1.5);
    ctx.lineTo(x + 2.5, y - 4.5);
    ctx.lineTo(x - 2.25, y - 8);
    ctx.lineTo(x - 7, y - 4.5);
    ctx.closePath();
  });
}

export function drawRoad(ctx, ax, ay, bx, by, color) {
  if (isTable('road')) return table.drawRoad(ctx, ax, ay, bx, by, color);
  const len = Math.hypot(bx - ax, by - ay);
  ctx.save();
  ctx.translate((ax + bx) / 2, (ay + by) / 2);
  ctx.rotate(Math.atan2(by - ay, bx - ax));
  const L = len * 0.62;
  outlined(ctx, color, () => {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(-L / 2, -1.7, L, 3.4, 1.7);
    else ctx.rect(-L / 2, -1.7, L, 3.4);
  });
  ctx.restore();
}

export function drawRobber(ctx, x, y) {
  if (isTable('robber')) return table.drawRobber(ctx, x, y);
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(x, y - 9.5, 2.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x - 1.6, y - 7);
  ctx.lineTo(x + 1.6, y - 7);
  ctx.lineTo(x + 3.8, y);
  ctx.lineTo(x - 3.8, y);
  ctx.closePath();
  ctx.fill();
}

// ---------- 아이콘 (24×24 상자) ----------
const piece = (colors) => ({ main: colors?.m || '#c0392b' });
function cardShape(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

const ICONS = {
  wood: (ctx) => { ctx.fillStyle = TERRAIN.forest; GLYPHS.forest(ctx, 12, 13, 8.5); },
  brick: (ctx) => { ctx.fillStyle = TERRAIN.hills; GLYPHS.hills(ctx, 12, 12, 9); },
  wool: (ctx) => { ctx.fillStyle = '#7fae55'; GLYPHS.pasture(ctx, 12, 12.5, 8.5); },
  grain: (ctx) => { ctx.fillStyle = '#d2a93a'; ctx.strokeStyle = '#d2a93a'; GLYPHS.fields(ctx, 12, 12.5, 8.5); },
  ore: (ctx) => { ctx.fillStyle = '#76828e'; GLYPHS.mountains(ctx, 12, 12.5, 8.5); },
  knight(ctx) {
    ctx.beginPath();
    ctx.moveTo(12, 3.5);
    ctx.lineTo(19.5, 6.5);
    ctx.quadraticCurveTo(19.5, 16, 12, 20.5);
    ctx.quadraticCurveTo(4.5, 16, 4.5, 6.5);
    ctx.closePath();
    ctx.fillStyle = INK;
    ctx.fill();
  },
  victoryPoint(ctx) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 ? 3.6 : 8.5;
      ctx.lineTo(12 + Math.cos(a) * r, 12.5 + Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fillStyle = '#d2a93a';
    ctx.fill();
  },
  roadBuilding(ctx, colors) {
    const c = piece(colors);
    drawRoad(ctx, 4, 17, 20, 9, c);
    drawRoad(ctx, 4, 11, 16, 5, c);
  },
  road(ctx, colors) {
    ctx.save();
    ctx.translate(12, 12);
    ctx.scale(2.2, 2.2);
    drawRoad(ctx, 0, -4.5, 0, 4.5, piece(colors));
    ctx.restore();
  },
  yearOfPlenty(ctx) {
    ctx.fillStyle = '#2f7d5b';
    ctx.fillRect(10.2, 4, 3.6, 16);
    ctx.fillRect(4, 10.2, 16, 3.6);
  },
  monopoly(ctx) {
    ctx.beginPath();
    ctx.arc(12, 12, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#d2a93a';
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.font = `700 9px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('₩', 12, 12.5);
  },
  devBack(ctx) {
    cardShape(ctx, 6, 3.5, 12, 17, 2);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.fillStyle = PAPER;
    ctx.font = `700 9px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', 12, 12.5);
  },
  cards(ctx) {
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = INK;
    ctx.fillStyle = PAPER;
    for (const [x, rot] of [[9, -0.2], [14, 0.15]]) {
      ctx.save();
      ctx.translate(x, 12);
      ctx.rotate(rot);
      cardShape(ctx, -4.5, -7, 9, 14, 1.6);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  },
  dice(ctx) {
    cardShape(ctx, 4, 4, 16, 16, 3);
    ctx.fillStyle = PAPER;
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.fillStyle = INK;
    for (const [x, y] of [[8.5, 8.5], [12, 12], [15.5, 15.5]]) {
      ctx.beginPath();
      ctx.arc(x, y, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
  },
  settlement(ctx, colors) {
    ctx.save();
    ctx.translate(12, 12.5);
    ctx.scale(1.7, 1.7);
    drawSettlement(ctx, 0, 0, piece(colors));
    ctx.restore();
  },
  city(ctx, colors) {
    ctx.save();
    ctx.translate(12, 13.5);
    ctx.scale(1.25, 1.25);
    drawCity(ctx, 0, 0, piece(colors));
    ctx.restore();
  },
};

// 시작 화면 그림: 평평한 육각형 세 개
function paintLogo(ctx) {
  ctx.clearRect(0, 0, 150, 55);
  const hex = (cx, cy, r, terrain) => {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + (i * Math.PI) / 3;
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fillStyle = TERRAIN[terrain];
    ctx.fill();
    ctx.fillStyle = GLYPH;
    ctx.strokeStyle = GLYPH;
    GLYPHS[terrain](ctx, cx, cy, 6);
  };
  hex(54, 28, 17, 'forest');
  hex(75.5, 28, 17, 'fields');
  hex(97, 28, 17, 'hills');
}

export function pieceColors(color) {
  return { m: color.main };
}

// 아이콘을 그림 주소(data URL)로 만들어 둔다
const iconCache = new Map();
export function iconURL(name, colors) {
  const key = name + JSON.stringify(colors || {});
  if (iconCache.has(key)) return iconCache.get(key);
  const draw = ICONS[name];
  if (!draw) return '';
  const size = 96;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.scale(size / 24, size / 24);
  ctx.translate(12, 12);
  ctx.scale(1.12, 1.12);
  ctx.translate(-12, -12);
  draw(ctx, colors);
  const url = c.toDataURL();
  iconCache.set(key, url);
  return url;
}

// 카드 한 장 그림 주소 (테이블 스타일 카드: 손패·안내 창에 쓴다)
const cardCache = new Map();
export function cardURL(name, width = 100) {
  const key = name + ':' + width;
  if (cardCache.has(key)) return cardCache.get(key);
  const c = document.createElement('canvas');
  const k = width / table.CARD_W;
  c.width = Math.round((table.CARD_W + 2) * k);
  c.height = Math.round((table.CARD_H + 2) * k);
  const ctx = c.getContext('2d');
  ctx.scale(k, k);
  table.drawCard(ctx, name);
  const url = c.toDataURL();
  cardCache.set(key, url);
  return url;
}

export function drawLogo(canvas) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round((canvas.clientWidth || 300) * dpr);
  canvas.height = Math.round((canvas.clientHeight || 110) * dpr);
  const ctx = canvas.getContext('2d');
  const k = canvas.width / 150;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  paintLogo(ctx);
}
