// 보드 렌더러: 화면 해상도 그대로 벡터로 그린다 (바다·지형·토큰·항구는 캐시, 말과 강조 표시는 매 프레임)
import { TOPO, HEX_DY } from './board.js';
import { PLAYER_COLORS } from './constants.js';
import { drawBoardBase, drawSettlement, drawCity, drawRoad, drawRobber, drawHotToken, hexPath, INK } from './art.js';

export const LOGICAL_W = 304;
export const LOGICAL_H = 272; // 바다 틀(위아래 평평한 변 ±128)과 항구(±132)가 들어가는 높이
const OX = LOGICAL_W / 2;
const OY = LOGICAL_H / 2;
const TOKEN_R = 10;
const GOLD = '#d9a82b';
const BLOCKED = '#c4402f';
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const easeOut = (t) => 1 - (1 - t) ** 3;

// 주사위로 나온 땅 표시 방식 (메뉴 '주사위 땅 표시')
//  ring:    숫자 둘레에 가는 원 (예전 방식)
//  spot:    나머지 땅을 잠깐 어둡게 (스포트라이트) → 굵은 테두리로 남는다
//  outline: 땅 테두리를 굵은 금색으로 (처음엔 깜빡임)
//  token:   숫자 토큰을 남색 바탕 + 흰 숫자로 크게 (처음엔 통통 튐)
//  ripple:  숫자에서 물결이 세 번 퍼진 뒤 굵은 원으로 남는다
//  zoom:    땅이 그림자와 함께 살짝 커졌다가 제자리로 줄어든다 (두 번) → 가는 원으로 남는다
export const ROLL_FX = ['ring', 'spot', 'outline', 'token', 'ripple', 'zoom'];

export class BoardRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.base = document.createElement('canvas');
    this.baseKey = null;
    this.k = 1; // 논리 좌표 1 = 장치 픽셀 k
    this.state = null;
    this.view = {};
    this.raf = null;
    // 숫자 글꼴이 늦게 도착하면 보드를 한 번 더 그린다
    this.fontsReady = false;
    document.fonts?.load('700 10px "IBM Plex Sans KR"').then(() => {
      this.fontsReady = true;
      this.draw();
    }).catch(() => {});
  }

  // ---------- 정적 보드 ----------
  buildBase(board) {
    const key = JSON.stringify([board.hexes, board.ports, this.canvas.width, this.canvas.height, this.fontsReady]);
    if (key === this.baseKey) return;
    this.baseKey = key;
    const base = this.base;
    base.width = this.canvas.width;
    base.height = this.canvas.height;
    const ctx = base.getContext('2d');
    ctx.setTransform(this.k, 0, 0, this.k, OX * this.k, OY * this.k);
    drawBoardBase(ctx, board);
  }

  // ---------- 장면 ----------
  render(state, view = {}) {
    this.state = state;
    this.view = view;
    this.draw();
  }

  hasHighlights() {
    const v = this.view;
    return !!(v.vertices?.length || v.edges?.length || v.hexes?.length || v.cityVertices?.length);
  }

  draw(now = performance.now()) {
    if (!this.state) return;
    const state = this.state;
    const view = this.view;
    this.buildBase(state.board);
    const ctx = this.ctx;
    const k = this.k;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(this.base, 0, 0);
    ctx.setTransform(k, 0, 0, k, OX * k, OY * k);

    // 방금 나온 숫자 강조 (애니메이션 중이면 다음 프레임이 필요하다)
    const rollAnimating = state.dice && view.showRoll ? this.drawRoll(ctx, state, view, now) : false;

    // 말: 플레이어 색 실루엣
    const road = (e, color) => {
      const [a, b] = TOPO.edges[e].v.map((v) => TOPO.vertices[v]);
      drawRoad(ctx, a.x, a.y, b.x, b.y, color);
    };
    for (const [e, p] of Object.entries(state.roads)) road(e, PLAYER_COLORS[state.players[p].color]);
    if (view.ghostEdge != null) {
      ctx.globalAlpha = 0.6;
      road(view.ghostEdge, PLAYER_COLORS[view.ghostColor]);
      ctx.globalAlpha = 1;
    }

    const rh = TOPO.hexes[state.board.robber];
    drawRobber(ctx, rh.x - 15, rh.y + 7);

    const sorted = Object.entries(state.buildings).sort((a, b) => TOPO.vertices[a[0]].y - TOPO.vertices[b[0]].y);
    for (const [v, b] of sorted) {
      const vv = TOPO.vertices[v];
      const color = PLAYER_COLORS[state.players[b.player].color];
      (b.type === 'city' ? drawCity : drawSettlement)(ctx, vv.x, vv.y, color);
    }

    // 선택할 수 있는 곳: 은은하게 맥박치는 빛
    const pulse = 0.5 + 0.5 * Math.sin(now / 260);
    // 빛 대신 진한 테두리와 흰 바탕, 투명도로 맥박친다
    const glow = (fn, hover) => {
      ctx.save();
      fn(hover);
      ctx.restore();
    };
    for (const v of view.vertices || []) {
      const vv = TOPO.vertices[v];
      const hover = view.hover === `v${v}`;
      glow((hv) => {
        ctx.beginPath();
        ctx.arc(vv.x, vv.y, hv ? 4.2 : 3 + pulse * 0.6, 0, Math.PI * 2);
        ctx.fillStyle = hv ? '#ffffff' : `rgba(255,255,255,${0.75 + pulse * 0.25})`;
        ctx.fill();
        ctx.lineWidth = 0.9;
        ctx.strokeStyle = INK;
        ctx.stroke();
      }, hover);
    }
    for (const e of view.edges || []) {
      const ee = TOPO.edges[e];
      const [a, b] = ee.v.map((v) => TOPO.vertices[v]);
      const hover = view.hover === `e${e}`;
      glow((hv) => {
        ctx.save();
        ctx.translate(ee.x, ee.y);
        ctx.rotate(Math.atan2(b.y - a.y, b.x - a.x));
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(-5, -1.9, 10, 3.8, 1.9) : ctx.rect(-5, -1.9, 10, 3.8);
        ctx.fillStyle = hv ? '#ffffff' : `rgba(255,255,255,${0.7 + pulse * 0.3})`;
        ctx.fill();
        ctx.lineWidth = 0.8;
        ctx.strokeStyle = INK;
        ctx.stroke();
        ctx.restore();
      }, hover);
    }
    for (const v of view.cityVertices || []) {
      const vv = TOPO.vertices[v];
      const hover = view.hover === `v${v}`;
      glow((hv) => {
        ctx.beginPath();
        ctx.arc(vv.x, vv.y, 8.5, 0, Math.PI * 2);
        ctx.lineWidth = hv ? 2 : 1.3;
        ctx.strokeStyle = INK;
        ctx.stroke();
      }, hover);
    }
    for (const hx of view.hexes || []) {
      const h = TOPO.hexes[hx];
      const hover = view.hover === `h${hx}`;
      glow((hv) => {
        ctx.beginPath();
        ctx.arc(h.x, h.y, TOKEN_R + 3, 0, Math.PI * 2);
        ctx.lineWidth = hv ? 2.4 : 1.6;
        ctx.strokeStyle = hv ? INK : `rgba(34,48,58,${0.6 + pulse * 0.4})`;
        ctx.stroke();
      }, hover);
    }

    // 강조할 곳이 있거나 주사위 땅 표시가 움직이는 중이면 다음 프레임 예약
    if (this.hasHighlights() || rollAnimating) {
      if (!this.raf) {
        this.raf = requestAnimationFrame((t) => {
          this.raf = null;
          this.draw(t);
        });
      }
    }
  }

  // ---------- 주사위로 나온 땅 ----------
  // 돌려주는 값: 아직 움직이는 중인지 (다음 프레임이 필요한지)
  drawRoll(ctx, state, view, now) {
    const sum = state.dice[0] + state.dice[1];
    const fx = ROLL_FX.includes(view.rollFx) ? view.rollFx : 'ring';
    const hit = TOPO.hexes.filter((h) => state.board.hexes[h.id].number === sum);
    // 굴린 지 얼마나 지났는지 (초). 새로 열었을 때처럼 모르면 애니메이션이 끝난 모습
    const t = view.rollAt ? (now - view.rollAt) / 1000 : 99;
    const ring = (h, color, width, r = TOKEN_R + 1.8) => {
      ctx.beginPath();
      ctx.arc(h.x, h.y + 1.5, r, 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    };
    const blockedMark = (h) => ring(h, BLOCKED, 2.2, TOKEN_R + 2.2);
    const outlineHex = (h, color, width) => {
      hexPath(ctx, h.x, h.y, 0.93);
      ctx.lineJoin = 'round';
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    };
    ctx.save();
    let animating = false;
    if (fx === 'ring' || sum === 7) {
      for (const h of hit) ring(h, state.board.robber === h.id ? BLOCKED : INK, 1.8);
    } else if (fx === 'spot') {
      // 2.5초 동안 나머지 땅을 어둡게 했다가 1초에 걸쳐 걷힌다
      const dim = t < 2.5 ? 0.5 * easeOut(clamp01(t / 0.25)) : 0.5 * (1 - clamp01((t - 2.5) / 1));
      animating = t < 3.6;
      if (dim > 0.01) {
        ctx.fillStyle = `rgba(34,48,58,${dim})`;
        for (const h of TOPO.hexes) {
          if (hit.includes(h) && state.board.robber !== h.id) continue;
          hexPath(ctx, h.x, h.y, 0.955);
          ctx.fill();
        }
      }
      for (const h of hit) {
        if (state.board.robber === h.id) blockedMark(h);
        else {
          outlineHex(h, '#ffffff', 3.2);
          outlineHex(h, INK, 1.4);
        }
      }
    } else if (fx === 'outline') {
      // 처음 1.5초는 굵기가 세 번 맥박친다
      const beat = t < 1.5 ? 0.5 + 0.5 * Math.cos(t * Math.PI * 4) : 0;
      animating = t < 1.5;
      for (const h of hit) {
        if (state.board.robber === h.id) {
          blockedMark(h);
          continue;
        }
        outlineHex(h, '#ffffff', 4.6 + beat * 2);
        outlineHex(h, GOLD, 3 + beat * 2);
      }
    } else if (fx === 'token') {
      // 처음 0.6초 동안 1.5배로 튀었다가 1.18배로 내려앉는다
      const pop = t < 0.6 ? 1.18 + 0.32 * Math.sin(Math.PI * clamp01(t / 0.6)) : 1.18;
      animating = t < 0.6;
      for (const h of hit) {
        if (state.board.robber === h.id) {
          blockedMark(h);
          continue;
        }
        drawHotToken(ctx, h.x, h.y + 1.5, sum, pop);
      }
    } else if (fx === 'zoom') {
      // 0.45초 만에 1.3배 → 0.45초에 제자리, 한 번 더 작게(1.15배) 튄다
      const bump = (u, peak) => (u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * u) ** 1.5 * peak);
      const grow = bump(t / 0.9, 0.3) + bump((t - 0.95) / 0.7, 0.15);
      animating = t < 1.7;
      for (const h of hit) {
        if (state.board.robber === h.id) {
          blockedMark(h);
          continue;
        }
        if (grow > 0.001) {
          const s = 1 + grow;
          ctx.save();
          ctx.translate(h.x, h.y);
          ctx.scale(s, s);
          ctx.translate(-h.x, -h.y);
          // 그림자 + 흰 테두리를 깐 뒤, 캐시해 둔 보드 그림에서 그 땅만 오려 크게 그린다
          ctx.shadowColor = 'rgba(34,48,58,0.35)';
          ctx.shadowBlur = 6 * this.k;
          ctx.shadowOffsetY = 2 * this.k;
          hexPath(ctx, h.x, h.y, 1.0);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.shadowColor = 'transparent';
          hexPath(ctx, h.x, h.y, 0.955);
          ctx.clip();
          ctx.drawImage(this.base, -OX, -OY, LOGICAL_W, LOGICAL_H);
          ctx.restore();
        } else {
          ring(h, INK, 1.8);
        }
      }
    } else if (fx === 'ripple') {
      // 0.6초 간격으로 물결 세 개가 퍼진다
      animating = t < 2.4;
      for (const h of hit) {
        if (state.board.robber === h.id) {
          blockedMark(h);
          continue;
        }
        for (let i = 0; i < 3; i++) {
          const u = (t - i * 0.6) / 1.2;
          if (u <= 0 || u >= 1) continue;
          ctx.globalAlpha = 1 - u;
          ring(h, GOLD, 3 * (1 - u) + 0.8, TOKEN_R + 2 + easeOut(u) * 26);
        }
        ctx.globalAlpha = 1;
        ring(h, '#ffffff', 4.4, TOKEN_R + 2.2);
        ring(h, INK, 2.4, TOKEN_R + 2.2);
      }
    }
    ctx.restore();
    return animating;
  }

  // ---------- 크기 ----------
  resize(availW, availH) {
    const dpr = window.devicePixelRatio || 1;
    const scale = Math.max(0.5, Math.min(availW / LOGICAL_W, availH / LOGICAL_H));
    const cssW = Math.round(LOGICAL_W * scale);
    const cssH = Math.round(LOGICAL_H * scale);
    // 크기가 그대로면 다시 만들지 않는다 (ResizeObserver 반복 방지)
    if (this.cssW === cssW && this.cssH === cssH && this.dpr === dpr) return;
    this.cssW = cssW;
    this.cssH = cssH;
    this.dpr = dpr;
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.k = this.canvas.width / LOGICAL_W;
    this.baseKey = null;
    this.draw();
  }

  // 보드 좌표 → 화면 좌표 (toLogical의 반대)
  toClient(x, y) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: rect.left + ((x + OX) / LOGICAL_W) * rect.width,
      y: rect.top + ((y + OY) / LOGICAL_H) * rect.height,
    };
  }

  toLogical(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * LOGICAL_W - OX,
      y: ((clientY - rect.top) / rect.height) * LOGICAL_H - OY,
    };
  }

  // 화면 좌표에서 가장 가까운 후보 찾기
  pick(clientX, clientY, view) {
    const { x, y } = this.toLogical(clientX, clientY);
    let best = null;
    let bestD = Infinity;
    const consider = (key, px, py, maxD) => {
      const d = Math.hypot(px - x, py - y);
      if (d < maxD && d < bestD) {
        bestD = d;
        best = key;
      }
    };
    for (const v of view.vertices || []) consider(`v${v}`, TOPO.vertices[v].x, TOPO.vertices[v].y, 14);
    for (const v of view.cityVertices || []) consider(`v${v}`, TOPO.vertices[v].x, TOPO.vertices[v].y, 14);
    for (const e of view.edges || []) consider(`e${e}`, TOPO.edges[e].x, TOPO.edges[e].y, 13);
    for (const h of view.hexes || []) consider(`h${h}`, TOPO.hexes[h].x, TOPO.hexes[h].y, HEX_DY * 0.6);
    return best;
  }
}
