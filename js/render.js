// 보드 렌더러: 화면 해상도 그대로 벡터로 그린다 (바다·지형·토큰·항구는 캐시, 말과 강조 표시는 매 프레임)
import { HEX_DY, layoutOf } from './board.js';
import { PLAYER_COLORS } from './constants.js';
import { drawBoardBase, drawSettlement, drawCity, drawRoad, drawRobber, INK, artVersion } from './art.js';

// 논리 좌표 크기는 판 모양마다 다르다 (board.js LAYOUTS: 기본판 304×272, 5~6인 확장판 376×352)
const TOKEN_R = 10;

export class BoardRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.base = document.createElement('canvas');
    this.baseKey = null;
    this.k = 1; // 논리 좌표 1 = 장치 픽셀 k
    this.setLayout(null);
    this.state = null;
    this.view = {};
    this.raf = null;
    // 숫자 글꼴이 늦게 도착하면 보드를 한 번 더 그린다
    this.fontsReady = false;
    Promise.all([document.fonts?.load('700 10px "IBM Plex Sans KR"'), document.fonts?.load('700 10px "Noto Serif KR"')]).then(() => {
      this.fontsReady = true;
      this.draw();
    }).catch(() => {});
  }

  // ---------- 정적 보드 ----------
  buildBase(board) {
    const key = JSON.stringify([board.hexes, board.ports, this.canvas.width, this.canvas.height, this.fontsReady, artVersion()]);
    if (key === this.baseKey) return;
    this.baseKey = key;
    const base = this.base;
    base.width = this.canvas.width;
    base.height = this.canvas.height;
    const ctx = base.getContext('2d');
    ctx.setTransform(this.k, 0, 0, this.k, this.ox * this.k, this.oy * this.k);
    drawBoardBase(ctx, board);
  }

  // 판 모양(기본판·확장판)에 맞춰 위상과 논리 크기를 바꾼다
  setLayout(board) {
    const L = layoutOf(board);
    if (this.layout === L) return false;
    this.layout = L;
    this.topo = L.topo;
    this.lw = L.size.w;
    this.lh = L.size.h;
    this.ox = this.lw / 2;
    this.oy = this.lh / 2;
    return true;
  }

  // ---------- 장면 ----------
  render(state, view = {}) {
    // 판 모양이 바뀌면(다른 인원의 게임) 마지막으로 받은 자리 크기로 다시 맞춘다
    if (this.setLayout(state.board) && this.avail) {
      this.cssW = null;
      this.resize(...this.avail);
    }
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
    ctx.setTransform(k, 0, 0, k, this.ox * k, this.oy * k);

    // 방금 나온 숫자 강조
    if (state.dice && view.showRoll) {
      const sum = state.dice[0] + state.dice[1];
      for (const h of this.topo.hexes) {
        if (state.board.hexes[h.id].number !== sum) continue;
        const blocked = state.board.robber === h.id;
        ctx.save();
        ctx.strokeStyle = blocked ? '#c4402f' : INK;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(h.x, h.y, TOKEN_R + 1.8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 말: 플레이어 색 실루엣
    const road = (e, color) => {
      const [a, b] = this.topo.edges[e].v.map((v) => this.topo.vertices[v]);
      drawRoad(ctx, a.x, a.y, b.x, b.y, color);
    };
    for (const [e, p] of Object.entries(state.roads)) road(e, PLAYER_COLORS[state.players[p].color]);
    if (view.ghostEdge != null) {
      ctx.globalAlpha = 0.6;
      road(view.ghostEdge, PLAYER_COLORS[view.ghostColor]);
      ctx.globalAlpha = 1;
    }

    const rh = this.topo.hexes[state.board.robber];
    drawRobber(ctx, rh.x - 15, rh.y + 7);

    const sorted = Object.entries(state.buildings).sort((a, b) => this.topo.vertices[a[0]].y - this.topo.vertices[b[0]].y);
    for (const [v, b] of sorted) {
      const vv = this.topo.vertices[v];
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
      const vv = this.topo.vertices[v];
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
      const ee = this.topo.edges[e];
      const [a, b] = ee.v.map((v) => this.topo.vertices[v]);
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
      const vv = this.topo.vertices[v];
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
      const h = this.topo.hexes[hx];
      const hover = view.hover === `h${hx}`;
      glow((hv) => {
        ctx.beginPath();
        ctx.arc(h.x, h.y, TOKEN_R + 3, 0, Math.PI * 2);
        ctx.lineWidth = hv ? 2.4 : 1.6;
        ctx.strokeStyle = hv ? INK : `rgba(34,48,58,${0.6 + pulse * 0.4})`;
        ctx.stroke();
      }, hover);
    }

    // 강조할 곳이 있으면 다음 프레임 예약
    if (this.hasHighlights()) {
      if (!this.raf) {
        this.raf = requestAnimationFrame((t) => {
          this.raf = null;
          this.draw(t);
        });
      }
    }
  }

  // ---------- 크기 ----------
  resize(availW, availH) {
    this.avail = [availW, availH];
    const dpr = window.devicePixelRatio || 1;
    const scale = Math.max(0.5, Math.min(availW / this.lw, availH / this.lh));
    const cssW = Math.round(this.lw * scale);
    const cssH = Math.round(this.lh * scale);
    // 크기가 그대로면 다시 만들지 않는다 (ResizeObserver 반복 방지)
    if (this.cssW === cssW && this.cssH === cssH && this.dpr === dpr) return;
    this.cssW = cssW;
    this.cssH = cssH;
    this.dpr = dpr;
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.k = this.canvas.width / this.lw;
    this.baseKey = null;
    this.draw();
  }

  // 보드 좌표 → 화면 좌표 (toLogical의 반대)
  toClient(x, y) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: rect.left + ((x + this.ox) / this.lw) * rect.width,
      y: rect.top + ((y + this.oy) / this.lh) * rect.height,
    };
  }

  toLogical(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * this.lw - this.ox,
      y: ((clientY - rect.top) / rect.height) * this.lh - this.oy,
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
    for (const v of view.vertices || []) consider(`v${v}`, this.topo.vertices[v].x, this.topo.vertices[v].y, 14);
    for (const v of view.cityVertices || []) consider(`v${v}`, this.topo.vertices[v].x, this.topo.vertices[v].y, 14);
    for (const e of view.edges || []) consider(`e${e}`, this.topo.edges[e].x, this.topo.edges[e].y, 13);
    for (const h of view.hexes || []) consider(`h${h}`, this.topo.hexes[h].x, this.topo.hexes[h].y, HEX_DY * 0.6);
    return best;
  }
}
