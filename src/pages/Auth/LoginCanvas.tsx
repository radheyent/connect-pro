import type { RefObject } from 'react';

// Moved verbatim from src/pages/Auth/LoginPage.tsx (A-F1 split) — no
// behaviour change. The animated network canvas behind the login screen.
// `sig` carries the login form's state (idle / loading / success) so the
// canvas can react to sign-in attempts.

export interface Signal {
  energy: number;
  mode: 'idle' | 'loading' | 'success';
  burst: number;
  ox: number;
  oy: number;
  pulse: number;
}

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  z: number;
  glow: number;
};
type Packet = { a: number; b: number; t: number; s: number };
type Ripple = { x: number; y: number; r: number; max: number; a: number; delay: number };

export function startNetwork(canvas: HTMLCanvasElement, sigRef: RefObject<Signal>): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let w = 0;
  let h = 0;
  let linkD = 130;
  let ps: Particle[] = [];
  let pos: { x: number; y: number }[] = [];
  let adj: number[][] = [];
  let packets: Packet[] = [];
  let ripples: Ripple[] = [];
  let raf = 0;
  let lastBurst = 0;
  let lastPulse = 0;
  let frameCount = 0;
  const buckets: number[][] = [[], [], [], []];

  const ptr = { x: -9999, y: -9999, active: false, nx: 0, ny: 0, tx: 0, ty: 0 };
  let touchTimer = 0;

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const small = w < 640;
    linkD = small ? 100 : 135;
    const count = Math.max(22, Math.min(small ? 34 : 70, Math.floor((w * h) / 20000)));
    ps = Array.from({ length: count }, () => {
      const z = Math.random();
      return {
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.28,
        vy: (Math.random() - 0.5) * 0.28,
        r: 0.8 + z * 1.8,
        z,
        glow: 0,
      };
    });
    pos = ps.map(() => ({ x: 0, y: 0 }));
    adj = ps.map(() => []);
    packets = [];
  };

  const spawnRipple = (x: number, y: number, max = 240, delay = 0) => {
    if (ripples.length < 10) ripples.push({ x, y, r: 6, max, a: 1, delay });
  };

  const frame = () => {
    if (!reduce) raf = requestAnimationFrame(frame);
    frameCount++;
    const s = sigRef.current;
    if (!s) return;

    const base = s.mode === 'idle' ? 0.22 : s.mode === 'loading' ? 0.85 : 1.0;
    s.energy += (base - s.energy) * 0.03;

    if (s.burst !== lastBurst) {
      lastBurst = s.burst;
      spawnRipple(s.ox, s.oy, Math.max(w, h) * 0.9, 0);
      spawnRipple(s.ox, s.oy, Math.max(w, h) * 0.7, 10);
      spawnRipple(s.ox, s.oy, Math.max(w, h) * 0.5, 20);
      ps.forEach((p) => (p.glow = 1));
      s.energy = 1.4;
    }
    if (s.pulse !== lastPulse) {
      lastPulse = s.pulse;
      spawnRipple(s.ox, s.oy, 260, 0);
    }
    if (s.mode === 'loading' && frameCount % 38 === 0) spawnRipple(s.ox, s.oy, 300, 0);

    ptr.nx += (ptr.tx - ptr.nx) * 0.06;
    ptr.ny += (ptr.ty - ptr.ny) * 0.06;

    ctx.clearRect(0, 0, w, h);

    const speedK = 0.55 + s.energy * 1.3;
    const n = ps.length;

    for (let i = 0; i < n; i++) {
      const p = ps[i];

      if (ptr.active) {
        const dx = ptr.x - p.x;
        const dy = ptr.y - p.y;
        const d = Math.hypot(dx, dy);
        if (d < 190 && d > 1) {
          const f = (1 - d / 190) * 0.05;
          p.vx += (dx / d) * f;
          p.vy += (dy / d) * f;
        }
      }

      const sp = Math.hypot(p.vx, p.vy);
      if (sp > 0.85) {
        p.vx = (p.vx / sp) * 0.85;
        p.vy = (p.vy / sp) * 0.85;
      }
      p.vx *= 0.998;
      p.vy *= 0.998;
      if (sp < 0.06) {
        p.vx += (Math.random() - 0.5) * 0.02;
        p.vy += (Math.random() - 0.5) * 0.02;
      }

      p.x += p.vx * speedK;
      p.y += p.vy * speedK;
      if (p.x < -30) p.x = w + 30;
      else if (p.x > w + 30) p.x = -30;
      if (p.y < -30) p.y = h + 30;
      else if (p.y > h + 30) p.y = -30;

      p.glow *= 0.94;
      pos[i].x = p.x + ptr.nx * p.z * 16;
      pos[i].y = p.y + ptr.ny * p.z * 16;
      adj[i].length = 0;
    }

    const linkD2 = linkD * linkD;
    for (let b = 0; b < 4; b++) buckets[b].length = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dx = pos[i].x - pos[j].x;
        const dy = pos[i].y - pos[j].y;
        const d2 = dx * dx + dy * dy;
        if (d2 < linkD2) {
          adj[i].push(j);
          adj[j].push(i);
          const q = 1 - Math.sqrt(d2) / linkD;
          buckets[Math.min(3, Math.floor(q * 4))].push(i, j);
        }
      }
    }

    const linkAlpha = 0.3 + s.energy * 0.22;
    ctx.lineWidth = 0.8;
    for (let b = 0; b < 4; b++) {
      const list = buckets[b];
      if (!list.length) continue;
      ctx.strokeStyle = `rgba(129,140,248,${(linkAlpha * ((b + 0.6) / 4)).toFixed(3)})`;
      ctx.beginPath();
      for (let k = 0; k < list.length; k += 2) {
        ctx.moveTo(pos[list[k]].x, pos[list[k]].y);
        ctx.lineTo(pos[list[k + 1]].x, pos[list[k + 1]].y);
      }
      ctx.stroke();
    }

    if (ptr.active) {
      const g = ctx.createRadialGradient(ptr.x, ptr.y, 0, ptr.x, ptr.y, 120);
      g.addColorStop(0, 'rgba(99,102,241,0.22)');
      g.addColorStop(1, 'rgba(99,102,241,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(ptr.x, ptr.y, 120, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(103,232,249,0.4)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const d = Math.hypot(pos[i].x - ptr.x, pos[i].y - ptr.y);
        if (d < 180) {
          ctx.moveTo(ptr.x, ptr.y);
          ctx.lineTo(pos[i].x, pos[i].y);
          if (d < 90) ps[i].glow = Math.max(ps[i].glow, 0.6);
        }
      }
      ctx.stroke();
      ctx.fillStyle = 'rgba(207,250,254,0.95)';
      ctx.beginPath();
      ctx.arc(ptr.x, ptr.y, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    if (!reduce && packets.length < 30 && Math.random() < 0.02 + s.energy * 0.1) {
      const i = Math.floor(Math.random() * n);
      const nb = adj[i];
      if (nb.length) {
        packets.push({
          a: i,
          b: nb[Math.floor(Math.random() * nb.length)],
          t: 0,
          s: 0.012 + Math.random() * 0.012,
        });
      }
    }

    ctx.lineWidth = 1.6;
    for (let k = packets.length - 1; k >= 0; k--) {
      const pk = packets[k];
      pk.t += pk.s * (0.7 + s.energy * 1.1);
      const A = pos[pk.a];
      const B = pos[pk.b];
      if (!A || !B || Math.hypot(A.x - B.x, A.y - B.y) > linkD * 1.1) {
        packets.splice(k, 1);
        continue;
      }
      if (pk.t >= 1) {
        ps[pk.b].glow = 1;
        const nb = adj[pk.b].filter((m) => m !== pk.a);
        if (nb.length && Math.random() < 0.62) {
          packets[k] = { a: pk.b, b: nb[Math.floor(Math.random() * nb.length)], t: 0, s: pk.s };
        } else {
          packets.splice(k, 1);
        }
        continue;
      }
      const x = A.x + (B.x - A.x) * pk.t;
      const y = A.y + (B.y - A.y) * pk.t;
      const t0 = Math.max(0, pk.t - 0.14);
      ctx.strokeStyle = 'rgba(165,243,252,0.75)';
      ctx.beginPath();
      ctx.moveTo(A.x + (B.x - A.x) * t0, A.y + (B.y - A.y) * t0);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.fillStyle = 'rgba(34,211,238,0.22)';
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(236,254,255,1)';
      ctx.beginPath();
      ctx.arc(x, y, 2, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let i = 0; i < n; i++) {
      const p = ps[i];
      if (p.glow > 0.03) {
        ctx.fillStyle = `rgba(34,211,238,${(p.glow * 0.3).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(pos[i].x, pos[i].y, p.r * 6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = `rgba(199,210,254,${(0.5 + p.z * 0.45).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(pos[i].x, pos[i].y, p.r + p.glow * 1.2, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.lineWidth = 1.4;
    for (let k = ripples.length - 1; k >= 0; k--) {
      const r = ripples[k];
      if (r.delay > 0) {
        r.delay--;
        continue;
      }
      r.r += (r.max - r.r) * 0.04 + 0.7;
      r.a *= 0.966;
      if (r.a < 0.02) {
        ripples.splice(k, 1);
        continue;
      }
      ctx.strokeStyle = `rgba(165,180,252,${(r.a * 0.6).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.stroke();
    }
  };

  const onMove = (e: PointerEvent) => {
    ptr.x = e.clientX;
    ptr.y = e.clientY;
    ptr.active = true;
    ptr.tx = (e.clientX / w - 0.5) * 2;
    ptr.ty = (e.clientY / h - 0.5) * 2;
    if (e.pointerType !== 'mouse') {
      window.clearTimeout(touchTimer);
      touchTimer = window.setTimeout(() => {
        ptr.active = false;
      }, 900);
    }
  };
  const onDown = (e: PointerEvent) => {
    onMove(e);
    spawnRipple(e.clientX, e.clientY, 230, 0);
  };
  const onLeave = () => {
    ptr.active = false;
    ptr.tx = 0;
    ptr.ty = 0;
  };
  const onVis = () => {
    cancelAnimationFrame(raf);
    if (!document.hidden && !reduce) raf = requestAnimationFrame(frame);
  };

  resize();
  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerdown', onDown, { passive: true });
  document.addEventListener('pointerleave', onLeave);
  document.addEventListener('visibilitychange', onVis);

  frame();

  return () => {
    cancelAnimationFrame(raf);
    window.clearTimeout(touchTimer);
    window.removeEventListener('resize', resize);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerdown', onDown);
    document.removeEventListener('pointerleave', onLeave);
    document.removeEventListener('visibilitychange', onVis);
  };
}
