// 주사위 연출: 평평한 주사위 두 개(흰색·남색)를 화면 아래에서 보드 위로 던지면
// 통통 튀고 돌며 굴러오다 → 결과가 정해지면 바로 서며 멈추고
// → 착지 순간 살짝 흔들리며 합계가 튀어나온 뒤 → 위쪽 주사위 자리로 날아간다.
// 기기의 '애니메이션 줄이기' 설정과 상관없이 항상 보여 준다.
import { h } from './dom.js';
import { play } from './sound.js';

const PIP_LAYOUT = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

export function dieEl(n, dark = false, extra = '') {
  const d = h('div', { class: `die${dark ? ' dark' : ''}${extra ? ` ${extra}` : ''}`, 'aria-label': `주사위 ${n}` });
  for (let i = 0; i < 9; i++) d.append(h('i', { class: PIP_LAYOUT[n]?.includes(i) ? 'on' : '' }));
  return d;
}

function setFace(el, n) {
  el.setAttribute('aria-label', `주사위 ${n}`);
  [...el.children].forEach((pip, i) => pip.classList.toggle('on', PIP_LAYOUT[n].includes(i)));
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const easeOut = (t) => 1 - (1 - t) ** 3;
const lerp = (a, b, t) => a + (b - a) * t;
const randomFace = () => 1 + Math.floor(Math.random() * 6);
const DIE_PX = 62; // .die.rolling 크기

// 굴리기 시작. land(값)로 결과를 정하면 그 눈으로 멈춰 보여 준 뒤 날려 보내고 끝난다.
export function startRoll({ speed = 1, target = '#dice', over = '#board' } = {}) {
  // 보드 중 지금 화면에 보이는 부분 안에서 굴린다 (스크롤돼 있어도 합계가 잘리지 않게)
  const rect = document.querySelector(over)?.getBoundingClientRect();
  const W = window.innerWidth;
  const H = window.innerHeight;
  const visible = rect && rect.width > 0 && Math.min(rect.bottom, H) - Math.max(rect.top, 0) > 160;
  const top = visible ? Math.max(rect.top, 0) : 0;
  const bottom = visible ? Math.min(rect.bottom, H) : H;
  const area = visible ? { left: rect.left, width: rect.width } : { left: 0, width: W };
  const size = Math.round(Math.min(84, Math.max(52, area.width * 0.115)));
  const cx = area.left + area.width / 2;
  // 주사위 위에 합계가 들어갈 자리를 남긴다
  const cy = Math.min(Math.max((top + bottom) / 2 + size * 0.45, top + size * 2.4), bottom - size * 0.9);
  const scale0 = size / DIE_PX;

  const field = h('div', { class: 'dice-field' });
  const total = h('div', { class: 'dice-total' }, h('b'), h('small'));
  const stage = h('div', { class: 'dice-stage', 'aria-hidden': 'true' }, field, total);
  stage.style.setProperty('--ds', `${size}px`);
  stage.style.setProperty('--cx', `${cx}px`);
  stage.style.setProperty('--cy', `${cy - size * 0.5}px`);

  const rnd = (a, b) => a + Math.random() * (b - a);
  // 화면 아래(보는 사람 쪽)에서 던져 보드 가운데로 굴러온다
  const dice = [0, 1].map((i) => {
    const side = i ? 1 : -1;
    const shadow = h('div', { class: 'die-shadow' });
    const el = dieEl(randomFace(), i === 1, 'rolling');
    field.append(shadow, el);
    const start = [cx + side * size * rnd(0.6, 1.4), Math.max(H, bottom) + size];
    return {
      el,
      shadow,
      start,
      rest: [cx + side * size * 0.78, cy],
      pos: start.slice(),
      hop: size * 1.6,
      angle: rnd(0, 360),
      spin: side * rnd(620, 780), // 초당 도는 각도
      hops: rnd(2.2, 2.6),
      falling: true,
      squash: 1,
      nextFace: 0,
    };
  });

  const draw = () => {
    for (const d of dice) {
      const k = Math.max(0.35, 1 - d.hop / (size * 3));
      d.shadow.style.transform = `translate(${d.pos[0]}px, ${d.pos[1] + size * 0.45}px) scale(${k})`;
      d.shadow.style.opacity = String(0.9 * k);
      // 높이 뜰수록 조금 크게, 착지하면 눌렸다 펴진다
      const s = scale0 * (1 + d.hop / (size * 6));
      d.el.style.transform = `translate(${d.pos[0] - DIE_PX / 2}px, ${d.pos[1] - d.hop - DIE_PX / 2}px) rotate(${d.angle}deg) scale(${s * (2 - d.squash)}, ${s * d.squash})`;
    }
  };

  const throwMs = Math.round(850 * speed);
  const settleMs = Math.round(520 * speed);
  const lift0 = size * 1.6;
  let phase = 'throw';
  let t0 = performance.now();
  let last = t0;
  let raf = 0;
  let done = false;
  let settled = null;
  let landedAt = 0;

  const frame = (now) => {
    if (done) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const t = now - t0;
    for (const d of dice) {
      if (phase === 'throw') {
        const p = Math.min(1, t / throwMs);
        const e = easeOut(p);
        d.pos[0] = lerp(d.start[0], d.rest[0], e);
        d.pos[1] = lerp(d.start[1], d.rest[1], e);
        // 돌면서 데굴데굴 (튈수록 느려진다), 굴러가는 동안 윗면이 바뀐다
        d.angle += d.spin * (p < 1 ? 1 - 0.5 * p : 0.4) * dt;
        // 떨어지며 통통 튀는 높이; 결과를 기다리는 동안은 제자리에서 작게 들썩인다
        const hop = p < 1 ? lift0 * (1 - p) ** 1.4 * Math.abs(Math.cos(Math.PI * d.hops * p)) : size * 0.08 * Math.abs(Math.sin((t - throwMs) / 85));
        // 내려오다 다시 튀어 오르는 순간 = 판에 부딪힘: 딸깍
        if (p < 1 && d.falling && hop > d.hop && p > 0.05) play('clack', Math.max(0.35, 1 - p));
        d.falling = hop <= d.hop;
        d.hop = hop;
        if (now >= d.nextFace) {
          setFace(d.el, randomFace());
          d.nextFace = now + (p < 1 ? 70 : 120);
        }
      } else if (phase === 'settle') {
        // 돌던 방향으로 마저 돌며 똑바로 서서 멈춘다
        const u = Math.min(1, t / settleMs);
        d.angle = lerp(d.angle0, d.angleEnd, easeOut(u));
        d.hop = d.hop0 * (1 - u) ** 2 + size * 0.35 * Math.sin(Math.PI * Math.min(1, u * 1.25)) * (1 - u);
      } else if (phase === 'rest') {
        // 쿵! 눌렸다 펴진다
        const u = Math.min(1, (now - landedAt) / 340);
        d.squash = u < 0.35 ? 1 - 0.12 * Math.sin((u / 0.35) * (Math.PI / 2)) : 0.88 + 0.12 * easeOut((u - 0.35) / 0.65);
        d.hop = 0;
      }
    }
    draw();
    if (phase === 'settle' && t >= settleMs) {
      phase = 'rest';
      landedAt = now;
      play('land');
      settled?.();
    }
    if (phase === 'rest' && now - landedAt > 360) {
      for (const d of dice) d.squash = 1;
      draw();
      return;
    }
    raf = requestAnimationFrame(frame);
  };

  document.body.append(stage);
  draw();
  requestAnimationFrame(() => stage.classList.add('show'));
  raf = requestAnimationFrame(frame);

  const cleanup = () => {
    done = true;
    cancelAnimationFrame(raf);
    stage.remove();
  };

  return {
    // 최소 굴림 시간 (호출하는 쪽에서 기다린다)
    tumbleMs: throwMs,
    async land(values) {
      if (done) return;
      dice.forEach((d, i) => {
        setFace(d.el, values[i]);
        d.angle0 = d.angle;
        // 지금 도는 방향으로 반 바퀴쯤 더 돌아 똑바로(90도 단위) 선다
        d.angleEnd = d.spin > 0 ? Math.ceil((d.angle + 120) / 90) * 90 : Math.floor((d.angle - 120) / 90) * 90;
        d.hop0 = d.hop;
      });
      await new Promise((resolve) => {
        settled = resolve;
        phase = 'settle';
        t0 = performance.now();
      });
      if (done) return;
      // 착지: 살짝 흔들리고 합계가 튀어나온다
      stage.classList.add('thud');
      const sum = values[0] + values[1];
      total.style.left = `${cx}px`;
      total.style.top = `${cy - size * 1.55}px`;
      total.querySelector('b').textContent = String(sum);
      total.querySelector('small').textContent = sum === 7 ? '도둑!' : '';
      total.classList.toggle('seven', sum === 7);
      total.classList.add('show');
      if (sum === 7) play('seven');
      await wait(Math.round(850 * speed));
      if (done) return;
      // 위쪽 주사위 자리로 날아간다
      const dest = document.querySelector(target)?.getBoundingClientRect();
      if (dest && dest.width > 0) {
        const scale = Math.max(0.2, dest.height / size);
        field.style.transformOrigin = `${cx}px ${cy}px`;
        field.style.transition = `transform ${Math.round(450 * speed)}ms cubic-bezier(0.55, 0, 0.3, 1), opacity ${Math.round(450 * speed)}ms ease-in`;
        field.style.transform = `translate(${dest.left + dest.width / 2 - cx}px, ${dest.top + dest.height / 2 - cy}px) scale(${scale})`;
        field.style.opacity = '0.4';
        total.classList.remove('show');
        stage.classList.add('leaving');
        await wait(Math.round(460 * speed));
      } else {
        stage.classList.remove('show');
        await wait(200);
      }
      cleanup();
    },
    cancel: cleanup,
  };
}
