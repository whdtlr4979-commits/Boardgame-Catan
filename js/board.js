// 보드 위상(헥스·꼭짓점·변)과 무작위 보드 생성
import { TERRAIN_COUNTS, LETTERED_TOKENS, PORT_TYPES, EXT_TERRAIN_COUNTS, EXT_NUMBER_TOKENS, EXT_PORT_TYPES } from './constants.js';
import { secureRandom, randInt } from './random.js';

// 논리 좌표 단위 헥스 격자 간격 (뾰족한 꼭대기 헥스)
export const HEX_DX = 48;
export const HEX_DY = 42;
const T = (HEX_DX * HEX_DX / 4 + HEX_DY * HEX_DY) / (2 * HEX_DY); // 중심→위 꼭짓점 거리
const S = HEX_DY - T; // 중심→옆 꼭짓점의 세로 거리

// 시계 방향, 위 꼭짓점부터
export const CORNER_OFFSETS = [
  [0, -T], [HEX_DX / 2, -S], [HEX_DX / 2, S], [0, T], [-HEX_DX / 2, S], [-HEX_DX / 2, -S],
];

export const AXIAL_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];

export function hexCenter(q, r) {
  return { x: HEX_DX * (q + r / 2), y: HEX_DY * r };
}

export function axialRing(radius) {
  const out = [];
  for (let r = -radius; r <= radius; r++) {
    for (let q = -radius; q <= radius; q++) {
      if (Math.abs(q + r) <= radius) out.push([q, r]);
    }
  }
  return out;
}

function buildTopology(cells) {
  const hexes = [];
  const vertices = [];
  const edges = [];
  const vertexByKey = new Map();
  const edgeByKey = new Map();

  const vertexAt = (x, y) => {
    const key = `${Math.round(x)},${Math.round(y)}`;
    let id = vertexByKey.get(key);
    if (id === undefined) {
      id = vertices.length;
      vertexByKey.set(key, id);
      vertices.push({ id, x: Math.round(x), y: Math.round(y), hexes: [], edges: [], neighbors: [] });
    }
    return id;
  };

  const edgeBetween = (a, b) => {
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    let id = edgeByKey.get(key);
    if (id === undefined) {
      id = edges.length;
      edgeByKey.set(key, id);
      const va = vertices[a];
      const vb = vertices[b];
      edges.push({ id, v: [a, b], hexes: [], x: (va.x + vb.x) / 2, y: (va.y + vb.y) / 2 });
      va.edges.push(id);
      vb.edges.push(id);
      va.neighbors.push(b);
      vb.neighbors.push(a);
    }
    return id;
  };

  for (const { q, r, x, y } of cells) {
    const id = hexes.length;
    const hv = CORNER_OFFSETS.map(([ox, oy]) => vertexAt(x + ox, y + oy));
    const he = hv.map((v, i) => edgeBetween(v, hv[(i + 1) % 6]));
    hv.forEach((v) => vertices[v].hexes.push(id));
    he.forEach((e) => edges[e].hexes.push(id));
    hexes.push({ id, q, r, x, y, vertices: hv, edges: he, neighbors: [] });
  }

  // 이웃 헥스: 중심 사이 거리가 한 칸 (옆 48, 비스듬히 약 48.4)
  for (const h of hexes) {
    for (const o of hexes) if (o !== h && Math.hypot(o.x - h.x, o.y - h.y) < HEX_DX * 1.05) h.neighbors.push(o.id);
  }

  // 해안 변(인접 육지 헥스가 1개)을 중심 기준 각도순으로 정렬
  const coastEdges = edges
    .filter((e) => e.hexes.length === 1)
    .sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x))
    .map((e) => e.id);

  return { hexes, vertices, edges, coastEdges };
}

// 판 모양
//  base: 3~4인 기본판, 가운데에서 두 바퀴 (19칸)
//  ext:  5~6인 확장판, 위에서부터 3-4-5-6-5-4-3칸 (30칸)
function baseCells() {
  return axialRing(2).map(([q, r]) => ({ q, r, ...hexCenter(q, r) }));
}
function extCells() {
  const cells = [];
  [3, 4, 5, 6, 5, 4, 3].forEach((len, i) => {
    const r = i - 3;
    for (let k = 0; k < len; k++) cells.push({ q: null, r, x: HEX_DX * (k - (len - 1) / 2), y: HEX_DY * r });
  });
  return cells;
}

export const TOPO = buildTopology(baseCells());
const EXT_TOPO = buildTopology(extCells());

// 해안 30개 변 중 항구 9개가 놓일 위치 (간격 3,4,3,3,4,3,3,4,3)
export const PORT_SLOTS = [0, 3, 7, 10, 13, 17, 20, 23, 27];

// 판마다 다른 값: 위상, 항구 자리, 바다 틀(가로 반지름 w, 위아래 평평한 변 h), 화면 논리 크기
export const LAYOUTS = {
  base: { topo: TOPO, portSlots: PORT_SLOTS, frame: { w: 148, h: 128 }, size: { w: 304, h: 272 } },
  ext: { topo: EXT_TOPO, portSlots: spreadSlots(EXT_TOPO.coastEdges.length, 11), frame: { w: 184, h: 170 }, size: { w: 376, h: 352 } },
};

export function layoutOf(board) {
  return LAYOUTS[board?.layout] || LAYOUTS.base;
}
export function topoFor(board) {
  return layoutOf(board).topo;
}

// 해안 변 n개에 항구 k개를 고르게 (이웃한 두 항구가 꼭짓점을 같이 쓰지 않게 최소 2칸 띄운다)
function spreadSlots(n, k) {
  const slots = [];
  for (let i = 0; i < k; i++) slots.push(Math.round((i * n) / k));
  return slots;
}

export function portGeometry(edgeId, topo = TOPO) {
  const e = topo.edges[edgeId];
  const h = topo.hexes[e.hexes[0]];
  const nx = e.x - h.x;
  const ny = e.y - h.y;
  const len = Math.hypot(nx, ny);
  return { x: Math.round(e.x + (nx / len) * 17), y: Math.round(e.y + (ny / len) * 17), nx: nx / len, ny: ny / len };
}

export function shuffle(arr, rng = secureRandom) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(rng, i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 화면에서 본 각도 (오른쪽 0, 시계 반대 방향으로 커진다)
const screenAngle = (h) => Math.atan2(-h.y, h.x);
const ringOf = (h) => Math.max(Math.abs(h.q), Math.abs(h.r), Math.abs(h.q + h.r));

// 바깥 둘레 모서리 6곳(가운데에서 곧게 뻗은 방향)의 헥스
export const CORNER_HEXES = TOPO.hexes.filter((h) => ringOf(h) === 2 && (h.q === 0 || h.r === 0 || h.q + h.r === 0)).map((h) => h.id);

// 모서리 하나에서 시작해 시계 반대 방향 나선으로 가운데까지 도는 헥스 순서
export function spiralOrder(cornerId) {
  const start = screenAngle(TOPO.hexes[cornerId]);
  const ccw = (h) => (((screenAngle(h) - start) % (2 * Math.PI)) + 2 * Math.PI + 1e-9) % (2 * Math.PI);
  const ring = (k) => TOPO.hexes.filter((h) => ringOf(h) === k).sort((a, b) => ccw(a) - ccw(b));
  return [...ring(2), ...ring(1), ...ring(0)].map((h) => h.id);
}

// 5~6인 확장판: 지형과 숫자 토큰을 섞어 놓는다 (사막 2곳은 비우고, 6·8은 서로 붙지 않게)
function generateExtBoard(rng) {
  const topo = EXT_TOPO;
  const bag = [];
  for (const [t, n] of Object.entries(EXT_TERRAIN_COUNTS)) for (let i = 0; i < n; i++) bag.push(t);
  const isRed = (n) => n === 6 || n === 8;
  let terrains;
  let numbers;
  for (let attempt = 0; attempt < 2000; attempt++) {
    terrains = shuffle(bag, rng);
    const tokens = shuffle(EXT_NUMBER_TOKENS, rng);
    numbers = terrains.map((t) => (t === 'desert' ? null : tokens.pop()));
    const clash = topo.hexes.some((h) => isRed(numbers[h.id]) && h.neighbors.some((n) => isRed(numbers[n])));
    if (!clash) break;
  }
  const portTypes = shuffle(EXT_PORT_TYPES, rng);
  const ports = LAYOUTS.ext.portSlots.map((slot, i) => {
    const edge = topo.coastEdges[slot];
    return { type: portTypes[i], edge, vertices: topo.edges[edge].v.slice() };
  });
  const hexes = terrains.map((terrain, i) => ({ terrain, number: numbers[i] }));
  return { layout: 'ext', hexes, ports, robber: terrains.indexOf('desert') };
}

export function generateBoard(rng = secureRandom, layout = 'base') {
  if (layout === 'ext') return generateExtBoard(rng);
  const terrainBag = [];
  for (const [t, n] of Object.entries(TERRAIN_COUNTS)) for (let i = 0; i < n; i++) terrainBag.push(t);

  // 실제 보드게임처럼: 지형은 무작위로 깔고, 숫자 토큰은 바깥 모서리 한 곳에서
  // A부터 알파벳 순서대로 시계 반대 방향 나선을 따라 놓는다 (사막은 건너뜀)
  const terrains = shuffle(terrainBag, rng);
  const numbers = terrains.map(() => null);
  const corner = CORNER_HEXES[randInt(rng, CORNER_HEXES.length)];
  let next = 0;
  for (const id of spiralOrder(corner)) {
    if (terrains[id] !== 'desert') numbers[id] = LETTERED_TOKENS[next++];
  }

  const portTypes = shuffle(PORT_TYPES, rng);
  const ports = PORT_SLOTS.map((slot, i) => {
    const edge = TOPO.coastEdges[slot];
    return { type: portTypes[i], edge, vertices: TOPO.edges[edge].v.slice() };
  });

  const hexes = terrains.map((terrain, i) => ({ terrain, number: numbers[i] }));
  const robber = terrains.indexOf('desert');
  return { layout: 'base', hexes, ports, robber };
}
