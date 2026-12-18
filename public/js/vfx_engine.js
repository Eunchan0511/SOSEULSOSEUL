/**
 * 소설게임 — 하이레즈 캔버스 2D 화려한 VFX 엔진 (Pre-3D 오리지널 복원)
 *
 * - 월드 좌표계(ctx camera transform 내부)에서 직접 고해상도 스무스 캔버스 2D로 렌더링
 * - 마법진 일절 금지: 베텔게우스의 창 플라즈마 빔, 초승달 검격/강타 아크, 다면체 수정 가시,
 *   지진 균열, 전격 볼트, 추적 화살 트레일, 분신/기린 잔상, 타격 역경직/카메라 흔들림 제공
 */
(function (global) {
  "use strict";

  const MAX_PARTICLES = 260;

  function sampleCirculatoryPath(cx, cy, loopKind, phase, rx, ry) {
    const p = ((phase % 1) + 1) % 1;
    const a = p * Math.PI * 2;
    const Rx = rx || 175;
    const Ry = ry || 135;
    if (loopKind === "lung") {
      const rLx = Rx * 0.66;
      const rLy = Ry * 0.48;
      // Start at heart (cx, cy), rise up right side (deoxygenated -> lungs), return down left side (oxygenated -> heart)
      const x = cx + Math.sin(a) * rLx;
      const y = cy - rLy * (1 - Math.cos(a));
      const dxdt = Math.cos(a) * rLx;
      const dydt = -rLy * Math.sin(a);
      const len = Math.hypot(dxdt, dydt) || 1;
      return { x, y, tx: dxdt / len, ty: dydt / len, oxy: p >= 0.5 };
    }
    const rSx = Rx * 1.0;
    const rSy = Ry * 0.68;
    // Systemic loop below heart: left side oxygenated down -> body capillaries -> right side deoxygenated up to heart
    const x = cx - Math.sin(a) * rSx;
    const y = cy + rSy * (1 - Math.cos(a));
    const dxdt = -Math.cos(a) * rSx;
    const dydt = rSy * Math.sin(a);
    const len = Math.hypot(dxdt, dydt) || 1;
    return { x, y, tx: dxdt / len, ty: dydt / len, oxy: p < 0.5 };
  }

  function createVfxState() {
    return {
      shake: 0,
      kickX: 0,
      kickY: 0,
      tilt: 0,
      flashColor: "#FFFFFF",
      flashAlpha: 0,
      dmgVignette: 0,
      hitstop: 0
    };
  }

  function addShake(vfx, amount, dirX = 0, dirY = 0) {
    if (!vfx) return;
    vfx.shake = Math.min(28, Math.max(vfx.shake, amount) + amount * 0.28);
    if (dirX || dirY) {
      vfx.kickX = Math.max(-18, Math.min(18, vfx.kickX + dirX * amount * 0.65));
      vfx.kickY = Math.max(-18, Math.min(18, vfx.kickY + dirY * amount * 0.65));
    }
    if (amount >= 10) {
      vfx.tilt = (Math.random() - 0.5) * Math.min(0.022, amount * 0.0011);
    }
  }

  function addFlash(vfx, color = "#FFFFFF", alpha = 0.20) {
    if (!vfx) return;
    vfx.flashColor = color;
    vfx.flashAlpha = Math.max(vfx.flashAlpha, Math.min(0.28, alpha));
  }

  function addDmgVignette(vfx, alpha = 0.36) {
    if (!vfx) return;
    vfx.dmgVignette = Math.min(0.55, Math.max(vfx.dmgVignette, alpha));
  }

  function addHitstop(vfx, frames = 2) {
    if (!vfx) return;
    vfx.hitstop = Math.max(vfx.hitstop, Math.min(3, Math.round(frames)));
  }

  function updateCameraVfx(vfx) {
    if (!vfx) return;
    vfx.shake *= 0.84;
    if (vfx.shake < 0.25) vfx.shake = 0;
    vfx.kickX *= 0.76;
    vfx.kickY *= 0.76;
    if (Math.abs(vfx.kickX) < 0.1) vfx.kickX = 0;
    if (Math.abs(vfx.kickY) < 0.1) vfx.kickY = 0;
    vfx.tilt *= 0.78;
    if (Math.abs(vfx.tilt) < 0.0002) vfx.tilt = 0;
    vfx.flashAlpha *= 0.80;
    if (vfx.flashAlpha < 0.01) vfx.flashAlpha = 0;
    vfx.dmgVignette *= 0.88;
    if (vfx.dmgVignette < 0.01) vfx.dmgVignette = 0;
  }

  function getCameraShakeOffset(vfx) {
    if (!vfx) return { ox: 0, oy: 0, tilt: 0 };
    return {
      ox: (Math.random() - 0.5) * vfx.shake * 1.45 + vfx.kickX,
      oy: (Math.random() - 0.5) * vfx.shake * 1.45 + vfx.kickY,
      tilt: vfx.tilt
    };
  }

  function pushParticle(particles, p) {
    if (!particles) return;
    while (particles.length >= MAX_PARTICLES) particles.shift();
    particles.push(p);
  }

  function spawnHitSparks(particles, x, y, color = "#FCA5A5", count = 10, speed = 5.5) {
    const shapes = ["streak", "star", "square"];
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.45 + Math.random() * 0.85);
      const life = 12 + Math.floor(Math.random() * 12);
      const shape = shapes[i % 3];
      pushParticle(particles, {
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        drag: 0.88,
        gravity: shape === "square" ? 0.12 : 0,
        size: shape === "star" ? 4 + Math.random() * 3.5 : 2.5 + Math.random() * 3,
        rot: ang,
        spin: (Math.random() - 0.5) * 0.25,
        color: i % 4 === 0 ? "#FFFFFF" : color,
        glow: shape !== "square",
        shape,
        life,
        maxLife: life
      });
    }
  }

  function spawnSlashSparks(particles, x, y, ang, r, spread, color = "#38BDF8", count = 12) {
    for (let i = 0; i < count; i++) {
      const t = (i / Math.max(1, count - 1)) * 2 - 1;
      const a = ang + t * spread * 0.95;
      const rr = r * (0.62 + Math.random() * 0.42);
      const px = x + Math.cos(a) * rr;
      const py = y + Math.sin(a) * rr;
      const tang = a + (Math.random() > 0.2 ? 1.25 : 0.35);
      const spd = 2.6 + Math.random() * 4.2;
      const life = 11 + Math.floor(Math.random() * 10);
      const shape = i % 3 === 0 ? "star" : "streak";
      pushParticle(particles, {
        x: px, y: py,
        vx: Math.cos(tang) * spd,
        vy: Math.sin(tang) * spd,
        drag: 0.89,
        gravity: 0,
        size: shape === "star" ? 4 + Math.random() * 2.5 : 3 + Math.random() * 2.5,
        rot: tang,
        spin: (Math.random() - 0.5) * 0.2,
        color: i % 3 === 0 ? "#FFFFFF" : color,
        glow: true,
        shape,
        life,
        maxLife: life
      });
    }
  }

  function spawnBeamParticles(particles, x, y, ang, len, w, color = "#FB923C", coreColor = "#FEF08A", count = 20) {
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const nx = -sin, ny = cos;
    for (let i = 0; i < count; i++) {
      const d = (0.06 + Math.random() * 0.94) * len;
      const off = (Math.random() - 0.5) * w * 0.95;
      const px = x + cos * d + nx * off;
      const py = y + sin * d + ny * off;
      const spd = 2.2 + Math.random() * 5.0;
      const scatterAng = ang + (Math.random() - 0.5) * 1.1;
      const life = 13 + Math.floor(Math.random() * 13);
      const shape = i % 2 === 0 ? "streak" : "star";
      pushParticle(particles, {
        x: px, y: py,
        vx: Math.cos(scatterAng) * spd,
        vy: Math.sin(scatterAng) * spd,
        drag: 0.89,
        gravity: 0,
        size: 3.2 + Math.random() * 3.5,
        rot: scatterAng,
        spin: (Math.random() - 0.5) * 0.28,
        color: i % 3 === 0 ? coreColor : color,
        glow: true,
        shape,
        life,
        maxLife: life
      });
    }
  }

  function spawnRingBurst(particles, x, y, r, color = "#FACC15", count = 18, shape = "star") {
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const rr = r * (0.12 + Math.random() * 0.45);
      const spd = 3.2 + Math.random() * 5.4;
      const life = 16 + Math.floor(Math.random() * 14);
      const s = (shape === "rock" && i % 3 === 0) ? "smoke" : shape;
      pushParticle(particles, {
        x: x + Math.cos(ang) * rr,
        y: y + Math.sin(ang) * rr,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - (s === "rock" ? 1.8 : 0),
        drag: s === "smoke" ? 0.92 : 0.89,
        gravity: s === "rock" ? 0.22 : 0,
        size: s === "smoke" ? 6 + Math.random() * 4 : 3.5 + Math.random() * 3.5,
        rot: ang,
        spin: (Math.random() - 0.5) * 0.25,
        color: (i % 4 === 0 && s !== "rock" && s !== "smoke") ? "#FFFFFF" : color,
        glow: s === "star" || s === "streak",
        shape: s,
        life,
        maxLife: life
      });
    }
  }

  function spawnDashBurst(particles, x, y, dx, dy, color = "#22D3EE") {
    const baseAng = Math.atan2(-dy, -dx);
    for (let i = 0; i < 10; i++) {
      const ang = baseAng + (Math.random() - 0.5) * 0.9;
      const spd = 2.0 + Math.random() * 4.5;
      const isSmoke = i >= 6;
      const life = isSmoke ? 16 : 12 + Math.floor(Math.random() * 7);
      pushParticle(particles, {
        x: x + (Math.random() - 0.5) * 14,
        y: y + 10 + (Math.random() - 0.5) * 10,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        drag: 0.88,
        gravity: isSmoke ? -0.05 : 0,
        size: isSmoke ? 5 + Math.random() * 3 : 3 + Math.random() * 2.5,
        rot: ang,
        spin: 0,
        color: isSmoke ? "#94A3B8" : (i % 2 === 0 ? "#FFFFFF" : color),
        glow: !isSmoke,
        shape: isSmoke ? "smoke" : "streak",
        life,
        maxLife: life
      });
    }
  }

  function spawnFootstepDust(particles, x, y, vx = 0, vy = 0, heavy = false) {
    const count = heavy ? 4 : 2;
    const mag = Math.hypot(vx, vy) || 1;
    const bdx = -vx / mag;
    const bdy = -vy / mag;
    for (let i = 0; i < count; i++) {
      const life = heavy ? 16 : 11;
      pushParticle(particles, {
        x: x + (Math.random() - 0.5) * (heavy ? 18 : 12),
        y: y + 12 + (Math.random() - 0.5) * 4,
        vx: bdx * (0.4 + Math.random() * 0.9) + (Math.random() - 0.5) * 0.8,
        vy: bdy * 0.3 - (0.35 + Math.random() * 0.55),
        drag: 0.90,
        gravity: -0.02,
        size: heavy ? 4.5 + Math.random() * 2.5 : 2.5 + Math.random() * 1.5,
        rot: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.14,
        color: i % 2 === 0 ? "#E2E8F0" : "#CBD5E1",
        glow: false,
        shape: "smoke",
        life,
        maxLife: life
      });
    }
  }

  function spawnWallSlamDust(particles, x, y, nx = 0, ny = 0) {
    for (let i = 0; i < 12; i++) {
      const base = Math.atan2(-ny, -nx);
      const ang = (nx || ny) ? base + (Math.random() - 0.5) * 1.8 : Math.random() * Math.PI * 2;
      const spd = 2.4 + Math.random() * 5.2;
      const isRock = i % 3 === 0;
      const life = 16 + Math.floor(Math.random() * 12);
      pushParticle(particles, {
        x: x + (Math.random() - 0.5) * 12,
        y: y + (Math.random() - 0.5) * 12,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        drag: 0.88,
        gravity: isRock ? 0.18 : -0.02,
        size: isRock ? 3.5 + Math.random() * 3 : 4.5 + Math.random() * 3.5,
        rot: ang,
        spin: (Math.random() - 0.5) * 0.25,
        color: isRock ? "#CBD5E1" : "#E2E8F0",
        glow: false,
        shape: isRock ? "rock" : "smoke",
        life,
        maxLife: life
      });
    }
  }

  function spawnHealParticles(particles, x, y, r, count = 16) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rr = Math.random() * r * 0.88;
      const life = 24 + Math.floor(Math.random() * 18);
      const isPlus = i % 2 === 0;
      pushParticle(particles, {
        x: x + Math.cos(ang) * rr,
        y: y + Math.sin(ang) * rr * 0.75 + 6,
        vx: (Math.random() - 0.5) * 0.7,
        vy: -(1.2 + Math.random() * 1.8),
        drag: 0.97,
        gravity: -0.02,
        size: isPlus ? 4.5 + Math.random() * 2.5 : 3.5 + Math.random() * 2.5,
        rot: 0,
        spin: isPlus ? 0 : 0.12,
        color: isPlus ? "#4ADE80" : "#FDE047",
        glow: true,
        shape: isPlus ? "plus" : "star",
        life,
        maxLife: life
      });
    }
  }

  function spawnKillExplosion(particles, x, y, color = "#FB7185", isBoss = false) {
    const count = isBoss ? 48 : 18;
    const palette = isBoss
      ? ["#FACC15", "#EF4444", "#FB923C", "#FFFFFF", "#38BDF8"]
      : [color, "#FACC15", "#FFFFFF", "#FB923C"];
    const shapes = ["star", "square", "streak"];
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.3;
      const spd = (isBoss ? 4.5 : 2.6) + Math.random() * (isBoss ? 8.5 : 5.2);
      const life = (isBoss ? 28 : 16) + Math.floor(Math.random() * 16);
      const shape = shapes[i % 3];
      pushParticle(particles, {
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - (isBoss ? 1.2 : 0),
        drag: 0.90,
        gravity: shape === "square" ? 0.14 : 0,
        size: (isBoss ? 5 : 3) + Math.random() * (isBoss ? 5 : 3),
        rot: ang,
        spin: (Math.random() - 0.5) * 0.3,
        color: palette[i % palette.length],
        glow: shape !== "square",
        shape,
        life,
        maxLife: life
      });
    }
  }

  function makeCracksEffect(x, y, r, color = "#F59E0B", life = 42) {
    const branches = [];
    const n = 7 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) {
      const baseAng = (i / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const segs = 3 + Math.floor(Math.random() * 2);
      const pts = [{ x, y }];
      let cx = x, cy = y;
      for (let s = 1; s <= segs; s++) {
        const step = (r / segs) * (0.72 + Math.random() * 0.35);
        const a = baseAng + (Math.random() - 0.5) * 0.55;
        cx += Math.cos(a) * step;
        cy += Math.sin(a) * step;
        pts.push({ x: cx, y: cy });
      }
      branches.push(pts);
    }
    return { type: "cracks", x, y, r, color, life, maxLife: life, branches };
  }

  function makeLightningEffect(x1, y1, x2, y2, color = "#818CF8", life = 14) {
    const pts = [{ x: x1, y: y1 }];
    const steps = 6;
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const amp = Math.min(26, Math.max(8, len * 0.12));
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const off = (Math.random() - 0.5) * 2 * amp;
      pts.push({
        x: x1 + dx * t + nx * off,
        y: y1 + dy * t + ny * off
      });
    }
    pts.push({ x: x2, y: y2 });
    return { type: "lightning", pts, color, life, maxLife: life };
  }

  function makePillarEffect(x, y, color = "#FACC15", r = 46, life = 34) {
    return { type: "pillar", x, y, r, color, life, maxLife: life };
  }

  function updateParticles(particles) {
    if (!particles) return;
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life--;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= p.drag || 0.90;
      p.vy *= p.drag || 0.90;
      if (p.gravity) p.vy += p.gravity;
      if (p.spin) p.rot += p.spin;
    }
  }

  // ===========================================================================
  // SMOOTH HIGH-RESOLUTION CANVAS 2D PRIMITIVES (World-Space Coordinates)
  // ===========================================================================
  function toRgba(hex, a) {
    if (!hex || hex[0] !== "#" || hex.length !== 7) return `rgba(255,255,255,${a})`;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
  }

  function drawStarFlare(ctx, x, y, rOuter, rInner, color) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const r = i % 2 === 0 ? rOuter : rInner;
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  function drawCrystalThorn(ctx, sx, sy, w, h, mainCol, hiCol, edgeCol) {
    // Ground shadow
    ctx.fillStyle = "rgba(15, 23, 42, 0.35)";
    ctx.beginPath();
    ctx.ellipse(sx, sy + 2, w * 1.15, w * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();

    // Main crystal body
    ctx.beginPath();
    ctx.moveTo(sx, sy - h);
    ctx.lineTo(sx + w * 0.85, sy - h * 0.25);
    ctx.lineTo(sx + w, sy);
    ctx.lineTo(sx - w, sy);
    ctx.lineTo(sx - w * 0.85, sy - h * 0.25);
    ctx.closePath();
    ctx.fillStyle = mainCol;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = edgeCol || "#1A2E05";
    ctx.stroke();

    // Bright specular left facet
    ctx.beginPath();
    ctx.moveTo(sx, sy - h);
    ctx.lineTo(sx - w * 0.85, sy - h * 0.25);
    ctx.lineTo(sx - w * 0.1, sy);
    ctx.lineTo(sx + w * 0.15, sy - h * 0.35);
    ctx.closePath();
    ctx.fillStyle = hiCol;
    ctx.fill();
  }

  function drawCrescentSlash(ctx, cx, cy, r, a0, a1, thickness, fillCol) {
    const steps = 22;
    const outerPts = [];
    const innerPts = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const a = a0 + (a1 - a0) * t;
      const bell = Math.sin(t * Math.PI);
      const rOut = r + thickness * 0.18 * bell;
      const rIn = Math.max(8, r - thickness * (0.25 + 0.85 * bell));
      outerPts.push([cx + Math.cos(a) * rOut, cy + Math.sin(a) * rOut]);
      innerPts.push([cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn]);
    }
    ctx.beginPath();
    ctx.moveTo(outerPts[0][0], outerPts[0][1]);
    for (let i = 1; i < outerPts.length; i++) ctx.lineTo(outerPts[i][0], outerPts[i][1]);
    for (let i = innerPts.length - 1; i >= 0; i--) ctx.lineTo(innerPts[i][0], innerPts[i][1]);
    ctx.closePath();
    ctx.fillStyle = fillCol;
    ctx.fill();
  }

  function drawGroundEffects(ctx, effects, tick) {
    const drawChar = global.drawCharHiRes;

    for (const e of effects) {
      if (e.delay && e.delay > 0) continue;

      if (e.type === "cracks") {
        const alpha = Math.max(0, e.life / (e.maxLife || 42));
        ctx.save();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        // Soft ground glow under epicenter
        const g = ctx.createRadialGradient(e.x, e.y, 4, e.x, e.y, e.r);
        g.addColorStop(0, toRgba(e.color || "#F59E0B", alpha * 0.35));
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
        ctx.fill();

        for (const pts of e.branches) {
          ctx.beginPath();
          pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
          ctx.strokeStyle = toRgba("#0F172A", alpha * 0.88);
          ctx.lineWidth = 6.5;
          ctx.stroke();

          ctx.strokeStyle = toRgba(e.color || "#F59E0B", alpha * 0.92);
          ctx.lineWidth = 3.2;
          ctx.stroke();

          ctx.strokeStyle = toRgba("#FEF08A", alpha * 0.85);
          ctx.lineWidth = 1.3;
          ctx.stroke();
        }
        ctx.restore();
      } else if (e.type === "spikeZone") {
        const alpha = Math.min(1, e.life / 24);
        ctx.save();
        ctx.globalAlpha = alpha;
        // Verdant earth aura
        const grad = ctx.createRadialGradient(e.x, e.y, 8, e.x, e.y, e.r);
        grad.addColorStop(0, "rgba(132, 204, 22, 0.32)");
        grad.addColorStop(0.75, "rgba(77, 124, 15, 0.22)");
        grad.addColorStop(1, "rgba(20, 83, 45, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = "rgba(163, 230, 53, 0.72)";
        ctx.lineWidth = 2.5;
        ctx.stroke();

        // Perimeter & interior crystalline thorns
        for (let k = 0; k < 14; k++) {
          const a = (k / 14) * Math.PI * 2 + (k % 3) * 0.22;
          const rr = k % 3 === 0 ? e.r * 0.84 : k % 3 === 1 ? e.r * 0.54 : e.r * 0.26;
          const sx = e.x + Math.cos(a) * rr;
          const sy = e.y + Math.sin(a) * rr;
          const th = 22 + Math.sin(tick * 0.16 + k * 1.4) * 5;
          drawCrystalThorn(ctx, sx, sy, 7, th, "#65A30D", "#ECFCCB", "#1A2E05");
        }
        ctx.restore();
      } else if (e.type === "heal") {
        const ratio = Math.max(0, e.life / (e.maxLife || 60));
        const prog = 1 - ratio;
        ctx.save();
        const grad = ctx.createRadialGradient(e.x, e.y, 10, e.x, e.y, e.r);
        grad.addColorStop(0, toRgba("#4ADE80", ratio * 0.30));
        grad.addColorStop(0.7, toRgba("#22C55E", ratio * 0.16));
        grad.addColorStop(1, "rgba(34, 197, 94, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = toRgba("#4ADE80", ratio * 0.85);
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r * (0.35 + prog * 0.65), 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = toRgba("#DCFCE7", ratio * 0.75);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r * (0.2 + prog * 0.5), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (e.type === "bossSlam") {
        const prog = 1 - e.life / (e.maxLife || 36);
        ctx.save();
        const g = ctx.createRadialGradient(e.x, e.y, 4, e.x, e.y, e.r);
        g.addColorStop(0, "rgba(239, 68, 68, 0.08)");
        g.addColorStop(0.85, "rgba(239, 68, 68, 0.28)");
        g.addColorStop(1, "rgba(220, 38, 38, 0.45)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = "rgba(239, 68, 68, 0.9)";
        ctx.lineWidth = 3;
        ctx.stroke();

        // Inner filling danger gauge
        ctx.fillStyle = "rgba(250, 204, 21, 0.18)";
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r * prog, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = "#FDE047";
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();
      } else if (e.type === "obstacle") {
        const isFriendly = e.owner === "self" || !!e.isAlly;
        ctx.save();
        // Ground shadow
        ctx.fillStyle = "rgba(15, 23, 42, 0.32)";
        ctx.fillRect(e.x - 14, e.y - 11, 32, 32);
        // Translucent glowing prism block (Seo Yeonwoo & teammates pass through friendly)
        ctx.fillStyle = isFriendly ? "rgba(56, 189, 248, 0.48)" : "rgba(244, 63, 94, 0.85)";
        ctx.fillRect(e.x - 16, e.y - 16, 32, 32);
        // Top bevel highlight
        ctx.fillStyle = isFriendly ? "rgba(186, 230, 253, 0.55)" : "rgba(255, 228, 230, 0.45)";
        ctx.fillRect(e.x - 14, e.y - 14, 28, 7);
        ctx.strokeStyle = isFriendly ? "#7DD3FC" : "#FDA4AF";
        ctx.lineWidth = 2;
        if (isFriendly) ctx.setLineDash([4, 3]);
        ctx.strokeRect(e.x - 16, e.y - 16, 32, 32);
        ctx.setLineDash([]);
        ctx.restore();
      } else if (e.type === "circulatory_system") {
        const cx = e.cx != null ? e.cx : e.x;
        const cy = e.cy != null ? e.cy : e.y;
        const rx = e.rx || 175;
        const ry = e.ry || 135;
        const rLungX = rx * 0.66;
        const rLungY = ry * 0.48;
        const rSysX = rx * 1.0;
        const rSysY = ry * 0.68;
        const fade = Math.min(1, e.life / 30, ((e.maxLife || 360) - e.life + 15) / 15);
        const pulse = 0.85 + 0.15 * Math.sin(tick * 0.25);

        ctx.save();
        ctx.globalAlpha = fade;

        // Soft medical blueprint aura around heart
        const hg = ctx.createRadialGradient(cx, cy, 8, cx, cy, Math.max(rx, ry) * 1.35);
        hg.addColorStop(0, "rgba(244, 63, 94, 0.22)");
        hg.addColorStop(0.55, "rgba(56, 189, 248, 0.08)");
        hg.addColorStop(1, "rgba(244, 63, 94, 0)");
        ctx.fillStyle = hg;
        ctx.beginPath();
        ctx.arc(cx, cy + (rSysY - rLungY) * 0.5, Math.max(rx, ry) * 1.3, 0, Math.PI * 2);
        ctx.fill();

        const drawCircuit = (loopKind) => {
          const steps = 40;
          for (let s = 0; s < steps; s++) {
            const p0 = s / steps;
            const p1 = (s + 1) / steps;
            const a0 = sampleCirculatoryPath(cx, cy, loopKind, p0, rx, ry);
            const a1 = sampleCirculatoryPath(cx, cy, loopKind, p1, rx, ry);
            // Anatomical split: right half deoxygenated (blue), left half oxygenated (crimson)
            const isOxy = a0.oxy;
            ctx.beginPath();
            ctx.moveTo(a0.x, a0.y);
            ctx.lineTo(a1.x, a1.y);
            ctx.strokeStyle = isOxy ? "rgba(244, 63, 94, 0.72)" : "rgba(56, 189, 248, 0.72)";
            ctx.lineWidth = loopKind === "lung" ? 7 : 8.5;
            ctx.lineCap = "round";
            ctx.stroke();

            ctx.strokeStyle = isOxy ? "rgba(255, 228, 230, 0.65)" : "rgba(224, 242, 254, 0.65)";
            ctx.lineWidth = 2.2;
            ctx.stroke();
          }

          // Directional flow chevrons along blood vessel
          const arrowPhases = [0.16, 0.38, 0.62, 0.84];
          for (const baseP of arrowPhases) {
            const ph = (baseP + (tick * 0.008)) % 1;
            const pt = sampleCirculatoryPath(cx, cy, loopKind, ph, rx, ry);
            const ang = Math.atan2(pt.ty, pt.tx);
            ctx.save();
            ctx.translate(pt.x, pt.y);
            ctx.rotate(ang);
            ctx.beginPath();
            ctx.moveTo(6, 0);
            ctx.lineTo(-4, -4);
            ctx.lineTo(-4, 4);
            ctx.closePath();
            ctx.fillStyle = pt.oxy ? "#FDA4AF" : "#7DD3FC";
            ctx.fill();
            ctx.restore();
          }
        };

        drawCircuit("lung");
        drawCircuit("systemic");

        // Pulmonary capillary bed node (top) & Systemic capillary bed node (bottom)
        const drawCapillary = (x, y, label, col) => {
          ctx.save();
          ctx.fillStyle = "rgba(15, 23, 42, 0.78)";
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.roundRect(x - 36, y - 10, 72, 20, 10);
          ctx.fill();
          ctx.stroke();
          ctx.font = "900 10px 'Jua', sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillStyle = "#F8FAFC";
          ctx.fillText(label, x, y + 0.5);
          ctx.restore();
        };
        drawCapillary(cx, cy - rLungY * 2, "허파순환", "#FB7185");
        drawCapillary(cx, cy + rSysY * 2, "온몸순환", "#38BDF8");

        // Heart core pulse emblem around caster (cx, cy)
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.strokeStyle = "rgba(251, 113, 133, 0.9)";
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(cx, cy, 18 * pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        // Flowing corpuscles (RBC, WBC, Platelets) along both loops
        if (Array.isArray(e.cells)) {
          for (const c of e.cells) {
            const pt = sampleCirculatoryPath(cx, cy, c.loop, c.phase % 1, rx, ry);
            ctx.save();
            ctx.translate(pt.x, pt.y);
            if (c.kind === "rbc") {
              // Biconcave crimson RBC disc + grab halo if carrying
              ctx.fillStyle = "#E11D48";
              ctx.strokeStyle = "#FDA4AF";
              ctx.lineWidth = 1.8;
              ctx.beginPath();
              ctx.ellipse(0, 0, c.carryId ? 13 : 9.5, c.carryId ? 10 : 7.5, Math.atan2(pt.ty, pt.tx), 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
              ctx.fillStyle = "#881337";
              ctx.beginPath();
              ctx.ellipse(0, 0, 4.2, 2.8, Math.atan2(pt.ty, pt.tx), 0, Math.PI * 2);
              ctx.fill();
            } else if (c.kind === "wbc") {
              // Glowing white-cyan spiky leukocyte
              ctx.fillStyle = "#F0F9FF";
              ctx.strokeStyle = "#38BDF8";
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
              ctx.fillStyle = "#6366F1";
              ctx.beginPath();
              ctx.arc(-2, -1, 2.8, 0, Math.PI * 2);
              ctx.arc(2.2, 1.5, 2.4, 0, Math.PI * 2);
              ctx.fill();
            } else {
              // Golden star-shard platelet
              ctx.fillStyle = "#FDE047";
              ctx.strokeStyle = "#F59E0B";
              ctx.lineWidth = 1.6;
              ctx.beginPath();
              for (let k = 0; k < 6; k++) {
                const a = (k / 6) * Math.PI * 2 + tick * 0.1;
                const rad = k % 2 === 0 ? 7.5 : 3.5;
                if (k === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
                else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
              }
              ctx.closePath();
              ctx.fill();
              ctx.stroke();
            }
            ctx.restore();
          }
        }

        ctx.restore();
      } else if (e.type === "afterimage") {
        const fade = Math.max(0.08, e.life / (e.maxLife || 16));
        const sc = e.giraffe ? 1.5 : 1;
        const oyOff = e.giraffe ? 43 : 38;
        ctx.save();
        ctx.globalAlpha = fade * 0.52;
        const gx = e.x, gy = e.y;
        const glowCol = e.tint === "cyan" ? "#22D3EE" : "#FACC15";
        const rg = ctx.createRadialGradient(gx, gy, 2, gx, gy, 22 * sc);
        rg.addColorStop(0, toRgba(glowCol, fade * 0.55));
        rg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.arc(gx, gy, 22 * sc, 0, Math.PI * 2);
        ctx.fill();
        if (drawChar && e.char) {
          drawChar(ctx, e.char, Math.round(e.x - 24 * sc), Math.round(e.y - oyOff * sc), sc, e.dir || "down", 1, tick, {
            giraffe: !!e.giraffe,
            tint: e.tint || "gold",
            alpha: fade * 0.58,
            dashing: !!(e.dashing || e.tint === "cyan"),
            lastFlipX: !!e.lastFlipX,
            moving: false
          });
        }
        ctx.restore();
      }
    }
  }

  function drawPlayerAuras(ctx, pl, tick) {
    if (!pl || pl.dead) return;
    const pulse = Math.sin(tick * 0.22);

    if (pl.berserkTimer > 0) {
      ctx.save();
      const grad = ctx.createRadialGradient(pl.x, pl.y + 4, 4, pl.x, pl.y + 4, 28 + pulse * 3);
      grad.addColorStop(0, "rgba(244, 63, 94, 0.36)");
      grad.addColorStop(0.7, "rgba(225, 29, 72, 0.16)");
      grad.addColorStop(1, "rgba(244, 63, 94, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(pl.x, pl.y + 12, 26 + pulse * 2.5, 11 + pulse * 1.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(251, 113, 133, 0.78)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }

    if (pl.giraffeTimer > 0) {
      ctx.save();
      const grad = ctx.createRadialGradient(pl.x, pl.y + 6, 6, pl.x, pl.y + 6, 36 + pulse * 4);
      grad.addColorStop(0, "rgba(250, 204, 21, 0.32)");
      grad.addColorStop(1, "rgba(250, 204, 21, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(pl.x, pl.y + 14, 32 + pulse * 2.5, 13 + pulse * 1.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(253, 224, 71, 0.75)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
    if (pl.rbcCarryTimer > 0 || pl.rbcCarry) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const rad = 28 + Math.sin(tick * 0.35) * 2.5;
      const g = ctx.createRadialGradient(pl.x, pl.y - 4, 6, pl.x, pl.y - 4, rad);
      g.addColorStop(0, "rgba(255, 228, 230, 0.25)");
      g.addColorStop(0.65, "rgba(244, 63, 94, 0.42)");
      g.addColorStop(1, "rgba(244, 63, 94, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(pl.x, pl.y - 4, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#FDA4AF";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(pl.x, pl.y - 4, rad - 3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    // Note: intentionally no aura for pl.trailTimer so real Seo Yeonwoo & clones are 100% indistinguishable
  }

  function computeVisibleBeamSpan(e, viewBounds) {
    if (!viewBounds) return { t0: 0, t1: e.len };
    const cos = Math.cos(e.ang), sin = Math.sin(e.ang);
    const pad = (e.w || 38) * 3 + 60;
    const x0 = viewBounds.camX - pad, x1 = viewBounds.camX + viewBounds.viewW + pad;
    const y0 = viewBounds.camY - pad, y1 = viewBounds.camY + viewBounds.viewH + pad;
    const corners = [
      (x0 - e.x) * cos + (y0 - e.y) * sin,
      (x1 - e.x) * cos + (y0 - e.y) * sin,
      (x0 - e.x) * cos + (y1 - e.y) * sin,
      (x1 - e.x) * cos + (y1 - e.y) * sin
    ];
    const t0 = Math.max(0, Math.min(...corners));
    const t1 = Math.min(e.len, Math.max(...corners));
    return { t0, t1 };
  }

  function drawForegroundEffects(ctx, effects, tick, viewBounds) {
    for (const e of effects) {
      if (e.delay && e.delay > 0) continue;

      if (e.type === "beam") {
        const ratio = Math.max(0, e.life / (e.maxLife || 16));
        const pulse = 1 + Math.sin(tick * 0.9) * 0.08;
        const wNow = e.w * (0.45 + 0.55 * ratio) * pulse;
        const span = e.globalBeam ? computeVisibleBeamSpan(e, viewBounds) : { t0: 0, t1: e.len };
        const t0 = span.t0;
        const t1 = span.t1;
        if (t1 <= t0 + 1) continue;
        const segLen = t1 - t0;

        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.rotate(e.ang);

        // 1. Additive luminous plasma outer bloom
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = Math.min(0.68, ratio * 0.78);
        ctx.fillStyle = e.color || "#EF4444";
        ctx.beginPath();
        ctx.roundRect(t0, -wNow * 1.15, segLen, wNow * 2.3, wNow);
        ctx.fill();

        if (t0 < 40) {
          const mg = ctx.createRadialGradient(4, 0, 2, 4, 0, wNow * 2.2);
          mg.addColorStop(0, "#FFFFFF");
          mg.addColorStop(0.35, e.core || "#FEF08A");
          mg.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = mg;
          ctx.beginPath();
          ctx.arc(4, 0, wNow * 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        // 2. Bold beam body
        ctx.globalAlpha = Math.min(1, ratio * 1.15);
        ctx.fillStyle = e.color || "#EF4444";
        if (e.globalBeam) {
          ctx.fillRect(t0, -wNow * 0.58, segLen, wNow * 1.16);
          // Double-helix golden orbital energy ribbons across visible span
          ctx.strokeStyle = e.core || "#FEF08A";
          ctx.lineWidth = Math.max(2, wNow * 0.14);
          for (const sign of [-1, 1]) {
            ctx.beginPath();
            const step = 28;
            for (let rx = t0; rx <= t1; rx += step) {
              const wy = Math.sin(rx * 0.032 - tick * 0.45) * wNow * 0.85 * sign;
              if (rx === t0) ctx.moveTo(rx, wy);
              else ctx.lineTo(rx, wy);
            }
            ctx.stroke();
          }
        } else {
          // Solar lance tapered tip & flame-chevron ridges (Kim Hyunseung basic)
          ctx.beginPath();
          ctx.moveTo(0, -wNow * 0.55);
          ctx.lineTo(e.len - wNow * 0.8, -wNow * 0.55);
          ctx.lineTo(e.len + wNow * 0.65, 0);
          ctx.lineTo(e.len - wNow * 0.8, wNow * 0.55);
          ctx.lineTo(0, wNow * 0.55);
          ctx.closePath();
          ctx.fill();
          if (e.style === "solar_lance") {
            ctx.strokeStyle = "#FDBA74";
            ctx.lineWidth = 2.2;
            for (let cx = 28; cx < e.len - 24; cx += 54) {
              ctx.beginPath();
              ctx.moveTo(cx - 10, -wNow * 0.72);
              ctx.lineTo(cx + 8, 0);
              ctx.lineTo(cx - 10, wNow * 0.72);
              ctx.stroke();
            }
          }
        }

        // 3. Bright white-gold core streak
        ctx.fillStyle = e.core || "#FEF08A";
        if (e.globalBeam) {
          ctx.fillRect(t0, -wNow * 0.25, segLen, wNow * 0.5);
        } else {
          ctx.beginPath();
          ctx.moveTo(2, -wNow * 0.26);
          ctx.lineTo(e.len - wNow * 0.4, -wNow * 0.22);
          ctx.lineTo(e.len + wNow * 0.45, 0);
          ctx.lineTo(e.len - wNow * 0.4, wNow * 0.22);
          ctx.lineTo(2, wNow * 0.26);
          ctx.closePath();
          ctx.fill();
        }

        // 4. Traveling shockwave ovals across visible span
        if (wNow >= 14) {
          ctx.strokeStyle = toRgba("#FFFFFF", ratio * 0.85);
          ctx.lineWidth = 2.4;
          const period = e.globalBeam ? 150 : 120;
          const phase = (tick * 22) % period;
          const firstRx = Math.floor(t0 / period) * period + phase;
          for (let rx = firstRx; rx <= t1; rx += period) {
            if (rx < 14 || rx > e.len - 10) continue;
            ctx.beginPath();
            ctx.ellipse(rx, 0, 6, wNow * 0.92, 0, 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        // 5. Crisp muzzle & tip star flares (only when inside visible span)
        if (t0 < 40) drawStarFlare(ctx, 4, 0, wNow * 1.05, wNow * 0.26, "#FFFFFF");
        if (t1 >= e.len - 40) drawStarFlare(ctx, e.len, 0, wNow * 0.82, wNow * 0.22, e.core || "#FEF08A");
        ctx.restore();
      } else if (e.type === "cone") {
        const ratio = Math.max(0, e.life / (e.maxLife || 13));
        const prog = 1 - ratio;
        const sp = e.spread || 1.0;
        ctx.save();

        if (e.style === "punch" || e.style === "fist_flurry") {
          // 김준혁: 3개의 연속 고속 돌진 주먹 기공파 + 충격 고리 (초승달 검격 아님)
          ctx.translate(e.x, e.y);
          ctx.rotate(e.ang);
          ctx.globalAlpha = Math.min(1, ratio * 1.25);
          const col = e.color || "#4ADE80";
          const fistAngles = [-0.36, 0, 0.36];
          for (let f = 0; f < 3; f++) {
            const dist = e.r * (0.34 + prog * 0.56 + (f === 1 ? 0.14 : 0));
            const fa = fistAngles[f];
            const fx = Math.cos(fa) * dist;
            const fy = Math.sin(fa) * dist;
            ctx.save();
            ctx.translate(fx, fy);
            ctx.rotate(fa);
            // Sonic aura ring around flying spirit fist
            ctx.strokeStyle = toRgba("#DCFCE7", ratio * 0.85);
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.ellipse(-6, 0, 5, 13 * (1 - prog * 0.3), 0, 0, Math.PI * 2);
            ctx.stroke();
            // Fist silhouette (emerald gauntlet + white knuckle highlight)
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.roundRect(-10, -7, 18, 14, 5);
            ctx.fill();
            ctx.fillStyle = "#FFFFFF";
            ctx.fillRect(2, -5, 6, 10);
            ctx.strokeStyle = "#14532D";
            ctx.lineWidth = 1.6;
            ctx.strokeRect(-10, -7, 18, 14);
            // Speed tail lines
            ctx.fillStyle = "#BBF7D0";
            ctx.fillRect(-26, -3, 14, 2);
            ctx.fillRect(-22, 2, 12, 2);
            ctx.restore();
          }
        } else if (e.style === "phantom_x") {
          // 서연우: 시안 쌍검 X자 교차 참격 + 다이아몬드 거울 파편
          const col = e.color || "#38BDF8";
          ctx.translate(e.x, e.y);
          ctx.rotate(e.ang);
          ctx.globalAlpha = Math.min(1, ratio * 1.3);
          const xDist = e.r * (0.58 + prog * 0.25);
          const bladeLen = e.r * 0.62;
          for (const sgn of [-1, 1]) {
            ctx.save();
            ctx.translate(xDist, 0);
            ctx.rotate(sgn * 0.68);
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.ellipse(0, 0, bladeLen, 10 * ratio + 3, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
            ctx.fillStyle = "#FFFFFF";
            ctx.beginPath();
            ctx.moveTo(-bladeLen, 0);
            ctx.lineTo(0, -(5.5 * ratio + 1.5));
            ctx.lineTo(bladeLen, 0);
            ctx.lineTo(0, 5.5 * ratio + 1.5);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          }
          // Mirror diamond shards orbiting X center
          for (let d = 0; d < 3; d++) {
            const da = (d / 3) * Math.PI * 2 + prog * 2.2;
            const dr = 16 + prog * 22;
            drawStarFlare(ctx, xDist + Math.cos(da) * dr, Math.sin(da) * dr, 6.5, 2.2, "#BAE6FD");
          }
        } else if (e.style === "taekwondo_kick") {
          // 전현준: 태권도 발차기 쾌속 시안-화이트 회오리 발차기 호
          const kickProg = Math.min(1, prog * 1.35);
          const a0 = e.ang + sp - kickProg * (sp * 2.15);
          const a1 = e.ang + sp * 0.92;
          const drawFrom = Math.min(a0, a1);
          const drawTo = Math.max(a0, a1);
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = ratio * 0.65;
          drawCrescentSlash(ctx, e.x, e.y, e.r + 5, drawFrom, drawTo, 28, e.color || "#38BDF8");
          ctx.restore();
          ctx.globalAlpha = Math.min(1, ratio * 1.35);
          drawCrescentSlash(ctx, e.x, e.y, e.r, drawFrom, drawTo, 20, "#0EA5E9");
          drawCrescentSlash(ctx, e.x, e.y, e.r + 2, drawFrom, drawFrom + (drawTo - drawFrom) * 0.45, 7, "#F0F9FF");
          // Shockwave wind streaks radiating along kick tip
          const tipX = e.x + Math.cos(a0) * (e.r + 4);
          const tipY = e.y + Math.sin(a0) * (e.r + 4);
          drawStarFlare(ctx, tipX, tipY, 13 * ratio + 3, 4, "#E0F2FE");
        } else if (e.style === "electro_slash") {
          // 신동빈: 전격 인디고 검격 + 외곽 지그재그 번개 호
          const sweepAng = (e.ang - sp) + Math.min(1.15, prog * 1.2) * (sp * 2);
          const a0 = Math.max(e.ang - sp, sweepAng - sp * 1.5);
          const a1 = Math.min(e.ang + sp, sweepAng + 0.16);
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = ratio * 0.56;
          drawCrescentSlash(ctx, e.x, e.y, e.r + 3, a0, a1, 24, e.color || "#818CF8");
          ctx.restore();
          ctx.globalAlpha = Math.min(1, ratio * 1.3);
          drawCrescentSlash(ctx, e.x, e.y, e.r, a0, a1, 18, e.color || "#818CF8");
          drawCrescentSlash(ctx, e.x, e.y, e.r, a0 + (a1 - a0) * 0.25, a1, 6, "#FFFFFF");
          // Crackling lightning zigzag along outer crescent arc
          ctx.strokeStyle = "#E0E7FF";
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          const steps = 9;
          for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            const a = a0 + (a1 - a0) * t;
            const j = (s === 0 || s === steps) ? 0 : (((s + Math.floor(tick / 2)) % 2 === 0 ? 1 : -1) * 9);
            const px = e.x + Math.cos(a) * (e.r + 6 + j);
            const py = e.y + Math.sin(a) * (e.r + 6 + j);
            if (s === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.stroke();
        } else if (e.style === "mace_smash") {
          // 김은찬: 중량감 있는 황금 철퇴 묵직한 궤적 + 방사형 충격 쐐기
          const sweepAng = (e.ang - sp) + Math.min(1.15, prog * 1.2) * (sp * 2);
          const a0 = Math.max(e.ang - sp, sweepAng - sp * 1.75);
          const a1 = Math.min(e.ang + sp, sweepAng + 0.16);
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = ratio * 0.55;
          drawCrescentSlash(ctx, e.x, e.y, e.r + 4, a0, a1, 34, "#F59E0B");
          ctx.restore();
          ctx.globalAlpha = Math.min(1, ratio * 1.3);
          drawCrescentSlash(ctx, e.x, e.y, e.r, a0, a1, 28, "#D97706");
          drawCrescentSlash(ctx, e.x, e.y, e.r, a0 + (a1 - a0) * 0.3, a1, 10, "#FEF08A");
          // Spiked mace impact shock wedges along sweep
          for (let w = 0; w < 4; w++) {
            const wa = a0 + (a1 - a0) * (0.2 + w * 0.24);
            const sx = e.x + Math.cos(wa) * e.r;
            const sy = e.y + Math.sin(wa) * e.r;
            drawStarFlare(ctx, sx, sy, 10 * ratio + 3, 3.5, "#FEF08A");
          }
        } else if (e.style === "bat_smash") {
          // 김하진: 거친 붉은 배트 격돌 + 날카로운 폭발 섬광 & 클로 스트릭
          const sweepAng = (e.ang - sp) + Math.min(1.15, prog * 1.25) * (sp * 2);
          const a0 = Math.max(e.ang - sp, sweepAng - sp * 1.65);
          const a1 = Math.min(e.ang + sp, sweepAng + 0.20);
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = ratio * 0.6;
          drawCrescentSlash(ctx, e.x, e.y, e.r + 4, a0, a1, e.berserk ? 34 : 26, e.berserk ? "#F43F5E" : "#FB7185");
          ctx.restore();
          ctx.globalAlpha = Math.min(1, ratio * 1.3);
          drawCrescentSlash(ctx, e.x, e.y, e.r, a0, a1, e.berserk ? 24 : 18, "#E11D48");
          drawCrescentSlash(ctx, e.x, e.y, e.r, a0 + (a1 - a0) * 0.25, a1, 7, e.berserk ? "#FEF08A" : "#FFE4E6");
          // Aggressive radial impact spikes
          ctx.strokeStyle = e.berserk ? "#FEF08A" : "#FFE4E6";
          ctx.lineWidth = e.berserk ? 3 : 2;
          for (let k = -2; k <= 2; k++) {
            const ka = e.ang + k * 0.36;
            ctx.beginPath();
            ctx.moveTo(e.x + Math.cos(ka) * (e.r * 0.52), e.y + Math.sin(ka) * (e.r * 0.52));
            ctx.lineTo(e.x + Math.cos(ka) * (e.r * (1.06 + prog * 0.18)), e.y + Math.sin(ka) * (e.r * (1.06 + prog * 0.18)));
            ctx.stroke();
          }
        } else if (e.style === "giraffe_stomp") {
          // 장기준(기린 변신): 대지를 울리는 황금 발굽 충격파 + 별 섬광
          ctx.globalAlpha = Math.min(1, ratio * 1.25);
          const rr = e.r * (0.45 + 0.55 * prog);
          ctx.strokeStyle = "#FACC15";
          ctx.lineWidth = 7 * ratio + 2;
          ctx.beginPath();
          ctx.arc(e.x, e.y, rr, e.ang - sp * 0.9, e.ang + sp * 0.9);
          ctx.stroke();
          ctx.strokeStyle = "#FEF9C3";
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(e.x, e.y, rr * 0.78, e.ang - sp * 0.85, e.ang + sp * 0.85);
          ctx.stroke();
          for (let k = -1; k <= 1; k++) {
            const sa = e.ang + k * 0.55;
            drawStarFlare(ctx, e.x + Math.cos(sa) * rr, e.y + Math.sin(sa) * rr, 11 * ratio, 3.5, "#FEF08A");
          }
        } else {
          const isHeavy = e.style === "heavy";
          const sweepAng = (e.ang - sp) + Math.min(1.15, prog * 1.2) * (sp * 2);
          const arcSpan = isHeavy ? sp * 1.7 : sp * 1.48;
          const a0 = Math.max(e.ang - sp, sweepAng - arcSpan);
          const a1 = Math.min(e.ang + sp, sweepAng + 0.16);

          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = ratio * 0.52;
          drawCrescentSlash(ctx, e.x, e.y, e.r + 3, a0, a1, isHeavy ? 32 : 22, e.color || "#38BDF8");
          ctx.restore();

          ctx.globalAlpha = Math.min(1, ratio * 1.3);
          drawCrescentSlash(ctx, e.x, e.y, e.r, a0, a1, isHeavy ? 26 : 18, e.color || "#38BDF8");
          drawCrescentSlash(ctx, e.x, e.y, e.r, a0 + (a1 - a0) * 0.25, a1, isHeavy ? 9 : 6.5, "#FFFFFF");
        }
        ctx.restore();
      } else if (e.type === "bow_arc") {
        // 김규아: 빛나는 에메랄드 장궁 시위 탄성 발사 아크
        const ratio = Math.max(0, e.life / (e.maxLife || 14));
        const r = e.r || 24;
        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.rotate(e.ang || 0);
        ctx.globalAlpha = Math.min(1, ratio * 1.3);
        ctx.strokeStyle = "#10B981";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(-4, 0, r, -1.05, 1.05);
        ctx.stroke();
        ctx.strokeStyle = "#A7F3D0";
        ctx.lineWidth = 1.6;
        const vib = Math.sin(tick * 2.2) * 3 * ratio;
        ctx.beginPath();
        ctx.moveTo(-4 + Math.cos(-1.05) * r, Math.sin(-1.05) * r);
        ctx.quadraticCurveTo(-8 + vib, 0, -4 + Math.cos(1.05) * r, Math.sin(1.05) * r);
        ctx.stroke();
        drawStarFlare(ctx, r + 4, 0, 8 * ratio, 2.5, "#FFFFFF");
        ctx.restore();
      } else if (e.type === "prism_burst") {
        // 최율: 다색 프리즘 카드/다이아몬드 산란 이펙트
        const ratio = Math.max(0, e.life / (e.maxLife || 20));
        const prog = 1 - ratio;
        const cols = ["#C084FC", "#38BDF8", "#FACC15", "#F472B6", "#34D399"];
        ctx.save();
        ctx.globalAlpha = Math.min(1, ratio * 1.25);
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2 + prog * 1.6;
          const dist = 10 + (e.r || 54) * prog;
          const px = e.x + Math.cos(a) * dist;
          const py = e.y + Math.sin(a) * dist;
          drawStarFlare(ctx, px, py, 8 * ratio + 2, 3, cols[k % cols.length]);
        }
        ctx.restore();
      } else if (e.type === "berserk_cyclone") {
        // 김하진 궁극기: 회전하는 붉은 광폭 폭풍 날개 + 혈기 가시
        const ratio = Math.max(0, e.life / (e.maxLife || 32));
        const prog = 1 - ratio;
        const r = e.r || 120;
        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.rotate(prog * Math.PI * 2.4);
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = Math.min(1, ratio * 1.2);
        for (let k = 0; k < 4; k++) {
          const a0 = (k / 4) * Math.PI * 2;
          drawCrescentSlash(ctx, 0, 0, r * (0.45 + prog * 0.55), a0, a0 + 1.15, 18 * ratio + 5, k % 2 === 0 ? "#F43F5E" : "#FB923C");
        }
        drawStarFlare(ctx, 0, 0, r * 0.45 * ratio, 10 * ratio, "#FEF08A");
        ctx.restore();
      } else if (e.type === "giraffe_aura") {
        // 장기준 궁극기: 황금빛 나선 기린 변신 기둥
        const ratio = Math.max(0, e.life / (e.maxLife || 34));
        const prog = 1 - ratio;
        const r = e.r || 95;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = Math.min(1, ratio * 1.2);
        ctx.strokeStyle = "#FACC15";
        ctx.lineWidth = 4 * ratio + 1.5;
        ctx.beginPath();
        for (let s = 0; s <= 24; s++) {
          const t = s / 24;
          const a = t * Math.PI * 4 + prog * 5;
          const rx = e.x + Math.cos(a) * r * (0.55 - t * 0.35);
          const ry = e.y - t * 145 + Math.sin(a) * 14;
          if (s === 0) ctx.moveTo(rx, ry);
          else ctx.lineTo(rx, ry);
        }
        ctx.stroke();
        ctx.restore();
      } else if (e.type === "emp_dome") {
        // 신동빈 궁극기: 전술 교란 글리치 돔 + 전기 격자 파동
        const ratio = Math.max(0, e.life / (e.maxLife || 32));
        const prog = 1 - ratio;
        const r = (e.r || 105) * (0.35 + 0.65 * Math.sqrt(prog));
        ctx.save();
        ctx.globalAlpha = Math.min(1, ratio * 1.25);
        ctx.fillStyle = toRgba("#6366F1", ratio * 0.22);
        ctx.beginPath();
        ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#818CF8";
        ctx.lineWidth = 3;
        ctx.setLineDash([10, 6]);
        ctx.stroke();
        ctx.setLineDash([]);
        // Horizontal glitch scanlines inside EMP field
        ctx.fillStyle = toRgba("#E0E7FF", ratio * 0.75);
        for (let k = -3; k <= 3; k++) {
          const ly = e.y + k * (r * 0.24);
          const halfW = Math.sqrt(Math.max(0, r * r - (ly - e.y) * (ly - e.y))) * 0.75;
          const shift = Math.sin(tick * 0.9 + k * 2.3) * 10;
          ctx.fillRect(e.x - halfW + shift, ly, halfW * 2, 2);
        }
        ctx.restore();
      } else if (e.type === "ring") {
        const maxL = e.maxLife || 24;
        const ratio = Math.max(0, e.life / maxL);
        const p = 1 - ratio;
        const outerR = Math.max(6, e.maxR * (0.18 + 0.82 * Math.sqrt(p)));
        const innerR = Math.max(4, e.maxR * Math.min(1, p * 1.15));
        ctx.save();
        ctx.globalAlpha = Math.min(1, ratio * 1.15);

        const rg = ctx.createRadialGradient(e.x, e.y, outerR * 0.4, e.x, e.y, outerR);
        rg.addColorStop(0, "rgba(0,0,0,0)");
        rg.addColorStop(0.8, toRgba(e.color || "#FACC15", 0.20 * ratio));
        rg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.arc(e.x, e.y, outerR, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = e.color || "#FACC15";
        ctx.lineWidth = e.style === "quake" ? 7 * ratio + 2 : 4.5 * ratio + 1.5;
        ctx.beginPath();
        ctx.arc(e.x, e.y, outerR, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = toRgba("#FFFFFF", ratio * 0.88);
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(e.x, e.y, innerR * 0.86, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (e.type === "spike") {
        const ratio = Math.max(0, e.life / (e.maxLife || 24));
        const pop = Math.min(1, (1 - ratio) * 4.5 + 0.25);
        ctx.save();
        ctx.globalAlpha = Math.min(1, ratio * 2.2);
        drawCrystalThorn(ctx, e.x, e.y, 9, 32 * pop, e.color || "#84CC16", "#ECFCCB", "#1A2E05");
        ctx.restore();
      } else if (e.type === "homing") {
        const isSeeking = typeof e.homingTimer !== "number" || e.homingTimer > 0;
        const shaftCol = isSeeking ? (e.color || "#34D399") : "#FACC15";
        ctx.save();
        if (e.trail && e.trail.length > 1) {
          ctx.lineCap = "round";
          for (let t = 1; t < e.trail.length; t++) {
            const frac = t / e.trail.length;
            ctx.strokeStyle = t === e.trail.length - 1 ? "#FFFFFF" : toRgba(shaftCol, frac * 0.88);
            ctx.lineWidth = (isSeeking ? 1.5 : 2.0) + frac * 3.5;
            ctx.beginPath();
            ctx.moveTo(e.trail[t - 1].x, e.trail[t - 1].y);
            ctx.lineTo(e.trail[t].x, e.trail[t].y);
            ctx.stroke();
          }
        }
        const a = Math.atan2(e.vy, e.vx);
        ctx.translate(e.x, e.y);
        ctx.rotate(a);

        // Energy arrow glow
        ctx.fillStyle = toRgba(shaftCol, 0.34);
        ctx.beginPath();
        ctx.ellipse(2, 0, isSeeking ? 15 : 19, 7, 0, 0, Math.PI * 2);
        ctx.fill();

        if (isSeeking) {
          // Subtle rotating tracking lock diamond while actively seeking (first 1.0s)
          ctx.save();
          ctx.translate(10, 0);
          ctx.rotate(tick * 0.25);
          ctx.strokeStyle = "rgba(167, 243, 208, 0.88)";
          ctx.lineWidth = 1.4;
          ctx.strokeRect(-4, -4, 8, 8);
          ctx.restore();
        } else {
          // Straight-flight sonic lance speed streaks after homing expires
          ctx.strokeStyle = "rgba(254, 240, 138, 0.85)";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(-22, -5); ctx.lineTo(-4, -5);
          ctx.moveTo(-22, 5); ctx.lineTo(-4, 5);
          ctx.stroke();
        }

        // Arrow shaft & glowing broadhead
        ctx.strokeStyle = shaftCol;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(-11, 0);
        ctx.lineTo(10, 0);
        ctx.stroke();

        ctx.fillStyle = "#FFFFFF";
        ctx.beginPath();
        ctx.moveTo(15, 0);
        ctx.lineTo(4, -5);
        ctx.lineTo(6, 0);
        ctx.lineTo(4, 5);
        ctx.closePath();
        ctx.fill();

        // Fletching
        ctx.strokeStyle = isSeeking ? "#A7F3D0" : "#FEF08A";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-11, 0); ctx.lineTo(-15, -4);
        ctx.moveTo(-11, 0); ctx.lineTo(-15, 4);
        ctx.stroke();
        ctx.restore();
      } else if (e.type === "pillar") {
        const ratio = Math.max(0, e.life / (e.maxLife || 34));
        const r = e.r || 46;
        const w = r * (0.45 + 0.35 * ratio);
        ctx.save();
        ctx.globalCompositeOperation = "lighter";

        const grad = ctx.createLinearGradient(e.x, e.y, e.x, e.y - 260);
        grad.addColorStop(0, toRgba(e.color || "#FACC15", ratio * 0.72));
        grad.addColorStop(0.55, toRgba(e.color || "#FACC15", ratio * 0.35));
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.fillRect(e.x - w, e.y - 260, w * 2, 268);

        const coreGrad = ctx.createLinearGradient(e.x, e.y, e.x, e.y - 240);
        coreGrad.addColorStop(0, toRgba("#FFFFFF", ratio * 0.92));
        coreGrad.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = coreGrad;
        ctx.fillRect(e.x - w * 0.32, e.y - 240, w * 0.64, 248);

        ctx.fillStyle = toRgba(e.color || "#FACC15", ratio * 0.65);
        ctx.beginPath();
        ctx.ellipse(e.x, e.y + 8, r * 0.85, r * 0.32, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (e.type === "lightning" && e.pts && e.pts.length >= 2) {
        const ratio = Math.max(0, e.life / (e.maxLife || 14));
        ctx.save();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        e.pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));

        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.strokeStyle = toRgba(e.color || "#818CF8", ratio * 0.75);
        ctx.lineWidth = ratio > 0.5 ? 10 : 7;
        ctx.stroke();
        ctx.restore();

        ctx.strokeStyle = toRgba(e.color || "#818CF8", Math.min(1, ratio * 1.2));
        ctx.lineWidth = ratio > 0.5 ? 4.5 : 3;
        ctx.stroke();

        ctx.strokeStyle = toRgba("#FFFFFF", Math.min(1, ratio * 1.35));
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.restore();
      } else if (e.type === "rbc_grab") {
        // 적혈구 포획 구체 + 끌어당김 잔상
        const ratio = Math.max(0, e.life / (e.maxLife || 16));
        const r = (e.r || 24) * (1.25 - 0.35 * ratio);
        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.globalCompositeOperation = "lighter";
        const g = ctx.createRadialGradient(0, 0, 2, 0, 0, r);
        g.addColorStop(0, toRgba("#FFE4E6", ratio * 0.95));
        g.addColorStop(0.55, toRgba("#F43F5E", ratio * 0.72));
        g.addColorStop(1, "rgba(225,29,72,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = toRgba("#FDA4AF", ratio * 0.9);
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 0.8, r * 0.52, e.ang || 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (e.type === "wbc_orb") {
        // 백혈구 추적 구체 (이혜나)
        const ratio = Math.min(1, e.life / 12);
        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.globalCompositeOperation = "lighter";
        const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 18);
        g.addColorStop(0, "#FFFFFF");
        g.addColorStop(0.45, "#BAE6FD");
        g.addColorStop(1, "rgba(56,189,248,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, 18 * ratio, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.fillStyle = "#F0F9FF";
        ctx.strokeStyle = "#38BDF8";
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Multi-lobed neutrophil nucleus
        ctx.fillStyle = "#6366F1";
        ctx.beginPath();
        ctx.arc(-2.4, -1.5, 2.7, 0, Math.PI * 2);
        ctx.arc(2.5, 1.4, 2.4, 0, Math.PI * 2);
        ctx.arc(-0.5, 2.6, 2.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (e.type === "platelet_heal") {
        // 혈소판 50% 회복 골든 크리스탈 링
        const ratio = Math.max(0, e.life / (e.maxLife || 28));
        const prog = 1 - ratio;
        const rad = 16 + prog * 36;
        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.globalCompositeOperation = "lighter";
        ctx.strokeStyle = toRgba("#FACC15", ratio * 0.9);
        ctx.lineWidth = 3.2 * ratio + 1;
        ctx.beginPath();
        ctx.arc(0, 0, rad, 0, Math.PI * 2);
        ctx.stroke();
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2 + prog * 2.5;
          drawStarFlare(ctx, Math.cos(a) * rad * 0.85, Math.sin(a) * rad * 0.85, 9 * ratio + 2, 3, "#FEF08A");
        }
        ctx.restore();
      } else if (e.type === "self_destruct_blast") {
        // 정시우 자폭 이단 충격파 (김준혁 힐 반경 내 몰살코어 + 외곽 반경 폭발)
        const ratio = Math.max(0, e.life / (e.maxLife || 34));
        const prog = 1 - ratio;
        const rIn = e.innerR || 280;
        const rOut = e.outerR || 460;
        const expIn = rIn * (0.28 + 0.72 * Math.min(1, prog * 1.45));
        const expOut = rOut * (0.20 + 0.80 * Math.min(1, prog * 1.25));

        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.globalCompositeOperation = "lighter";

        // Outer blast radial gradient
        const og = ctx.createRadialGradient(0, 0, expIn * 0.25, 0, 0, expOut);
        og.addColorStop(0, toRgba("#FEF08A", ratio * 0.92));
        og.addColorStop(0.45, toRgba("#F97316", ratio * 0.65));
        og.addColorStop(0.82, toRgba("#EF4444", ratio * 0.35));
        og.addColorStop(1, "rgba(239,68,68,0)");
        ctx.fillStyle = og;
        ctx.beginPath();
        ctx.arc(0, 0, expOut, 0, Math.PI * 2);
        ctx.fill();

        // Inner annihilation zone shock ring (280px)
        ctx.strokeStyle = toRgba("#FEF9C3", ratio * 0.96);
        ctx.lineWidth = Math.max(2, 11 * ratio);
        ctx.beginPath();
        ctx.arc(0, 0, expIn, 0, Math.PI * 2);
        ctx.stroke();

        // Outer blast perimeter ring (460px)
        ctx.strokeStyle = toRgba("#FB7185", ratio * 0.85);
        ctx.lineWidth = Math.max(1.5, 6 * ratio);
        ctx.beginPath();
        ctx.arc(0, 0, expOut, 0, Math.PI * 2);
        ctx.stroke();

        // Radial detonation flares
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2 + prog * 0.3;
          ctx.strokeStyle = toRgba("#FDBA74", ratio * 0.8);
          ctx.lineWidth = 3 * ratio + 1;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * 18, Math.sin(a) * 18);
          ctx.lineTo(Math.cos(a) * expOut * 0.88, Math.sin(a) * expOut * 0.88);
          ctx.stroke();
        }
        ctx.restore();
      } else if (e.type === "ki_wave") {
        // 전현준 태권도 궁극기: 장풍 기공파
        const ang = Math.atan2(e.dy || 0, e.dx || 1);
        const r = e.r || 36;
        const fade = Math.min(1, e.life / 12);
        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.rotate(ang);
        ctx.globalAlpha = fade;
        ctx.globalCompositeOperation = "lighter";

        const wg = ctx.createRadialGradient(8, 0, 4, 4, 0, r * 1.45);
        wg.addColorStop(0, "#FFFFFF");
        wg.addColorStop(0.35, "#BAE6FD");
        wg.addColorStop(0.7, "#0EA5E9");
        wg.addColorStop(1, "rgba(2,132,199,0)");
        ctx.fillStyle = wg;
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 1.45, r * 1.15, 0, 0, Math.PI * 2);
        ctx.fill();

        // Crescent palm shock front
        ctx.strokeStyle = "#E0F2FE";
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.arc(-6, 0, r * 1.05, -Math.PI * 0.44, Math.PI * 0.44);
        ctx.stroke();

        // Trailing ki wind streaks
        ctx.fillStyle = "#7DD3FC";
        ctx.fillRect(-r * 1.65, -7, r * 0.9, 3.2);
        ctx.fillRect(-r * 1.4, 4, r * 0.75, 2.8);
        ctx.restore();
      }
    }
  }

  function drawParticles(ctx, particles) {
    if (!particles || particles.length === 0) return;
    ctx.save();
    for (const p of particles) {
      const ratio = Math.max(0, p.life / (p.maxLife || 16));
      ctx.save();
      ctx.globalAlpha = p.shape === "smoke" ? ratio * 0.45 : Math.min(1, ratio * 1.35);
      if (p.glow) ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = p.color;

      if (p.shape === "star") {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot || 0);
        const s = Math.max(1.5, p.size * (0.45 + 0.55 * ratio));
        drawStarFlare(ctx, 0, 0, s, s * 0.34, p.color);
      } else if (p.shape === "streak") {
        const half = Math.max(2.5, p.size * 1.35);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot || 0);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1.5, p.size * 0.45 * ratio);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(-half, 0);
        ctx.lineTo(half, 0);
        ctx.stroke();
      } else if (p.shape === "plus") {
        const s = Math.max(2.5, p.size * 0.9);
        ctx.fillRect(p.x - s, p.y - 1.3, s * 2, 2.6);
        ctx.fillRect(p.x - 1.3, p.y - s, 2.6, s * 2);
      } else if (p.shape === "smoke") {
        const r = Math.max(2.5, p.size * (1.2 - ratio * 0.3));
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.shape === "rock") {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot || 0);
        const s = Math.max(2, p.size * 0.85);
        ctx.fillRect(-s * 0.6, -s * 0.5, s * 1.2, s);
        ctx.strokeStyle = "#0F172A";
        ctx.lineWidth = 1;
        ctx.strokeRect(-s * 0.6, -s * 0.5, s * 1.2, s);
      } else {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot || 0);
        const s = Math.max(2, p.size * 0.9);
        ctx.fillRect(-s * 0.5, -s * 0.5, s, s);
      }
      ctx.restore();
    }
    ctx.restore();
  }

  function drawFloatingTexts(ctx, floats) {
    if (!floats || floats.length === 0) return;
    ctx.save();
    ctx.textAlign = "center";
    ctx.lineJoin = "round";
    for (const f of floats) {
      const maxL = f.maxLife || 36;
      const ratio = Math.max(0, f.life / maxL);
      const age = maxL - f.life;
      const scale = age < 6 ? 0.72 + (age / 6) * 0.5 : (age < 12 ? 1.22 - ((age - 6) / 6) * 0.22 : 1.0);
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.scale(scale, scale);
      ctx.globalAlpha = Math.min(1, ratio * 2.4);
      ctx.font = f.big
        ? "900 17px 'Pretendard', system-ui, sans-serif"
        : "800 13px 'Pretendard', system-ui, sans-serif";
      ctx.lineWidth = f.big ? 4.5 : 3.2;
      ctx.strokeStyle = "#0F172A";
      ctx.strokeText(f.text, 0, 0);
      ctx.fillStyle = f.color || "#FFFFFF";
      ctx.fillText(f.text, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  function drawScreenOverlays(ctx, W, H, vfx, pl, tick) {
    ctx.save();

    if (vfx && vfx.flashAlpha > 0.01) {
      ctx.globalAlpha = vfx.flashAlpha;
      ctx.fillStyle = vfx.flashColor || "#FFFFFF";
      ctx.fillRect(0, 0, W, H);
    }

    if (vfx && vfx.dmgVignette > 0.01) {
      const a = vfx.dmgVignette;
      const t = 34;
      const top = ctx.createLinearGradient(0, 0, 0, t);
      top.addColorStop(0, `rgba(239, 68, 68, ${a})`);
      top.addColorStop(1, "rgba(239, 68, 68, 0)");
      ctx.fillStyle = top; ctx.fillRect(0, 0, W, t);
      const bot = ctx.createLinearGradient(0, H, 0, H - t);
      bot.addColorStop(0, `rgba(239, 68, 68, ${a})`);
      bot.addColorStop(1, "rgba(239, 68, 68, 0)");
      ctx.fillStyle = bot; ctx.fillRect(0, H - t, W, t);
      const lft = ctx.createLinearGradient(0, 0, t, 0);
      lft.addColorStop(0, `rgba(239, 68, 68, ${a})`);
      lft.addColorStop(1, "rgba(239, 68, 68, 0)");
      ctx.fillStyle = lft; ctx.fillRect(0, 0, t, H);
      const rgt = ctx.createLinearGradient(W, 0, W - t, 0);
      rgt.addColorStop(0, `rgba(239, 68, 68, ${a})`);
      rgt.addColorStop(1, "rgba(239, 68, 68, 0)");
      ctx.fillStyle = rgt; ctx.fillRect(W - t, 0, t, H);
    }

    if (pl && !pl.dead) {
      let edgeColor = null;
      if (pl.rbcControlledTimer > 0) {
        const va = (0.24 + 0.08 * Math.sin(tick * 0.22)).toFixed(3);
        const edgeGrad = ctx.createRadialGradient(
          W * 0.5, H * 0.5, Math.min(W, H) * 0.28,
          W * 0.5, H * 0.5, Math.max(W, H) * 0.72
        );
        edgeGrad.addColorStop(0, "rgba(225, 29, 72, 0)");
        edgeGrad.addColorStop(1, `rgba(225, 29, 72, ${va})`);
        ctx.fillStyle = edgeGrad;
        ctx.fillRect(0, 0, W, H);
        edgeColor = "rgba(244, 63, 94, 0.72)";
      }
      else if (pl.rbcCapture && pl.rbcCarryTimer > 0) edgeColor = "rgba(251, 113, 133, 0.44)";
      else if (pl.berserkTimer > 0) edgeColor = "rgba(244, 63, 94, 0.34)";
      else if (pl.giraffeTimer > 0) edgeColor = "rgba(250, 204, 21, 0.28)";
      else if (pl.trailTimer > 0 || pl.uDashTimer > 0) edgeColor = "rgba(34, 211, 238, 0.30)";

      if (edgeColor) {
        ctx.strokeStyle = edgeColor;
        ctx.lineWidth = pl.rbcControlledTimer > 0 ? (8 + Math.sin(tick * 0.25) * 2.5) : (6 + Math.sin(tick * 0.25) * 2);
        ctx.strokeRect(3, 3, W - 6, H - 6);
      }

      if (pl.uDashTimer > 0 || pl.trailTimer > 0) {
        ctx.globalAlpha = 0.28;
        ctx.fillStyle = "#67E8F9";
        for (let i = 0; i < 6; i++) {
          const y = ((i * 137 + tick * 19) % Math.max(40, H - 20)) + 10;
          const x = i % 2 === 0 ? 6 : W - 38;
          ctx.fillRect(x, y, 28, 3);
        }
      }
    }

    ctx.restore();
  }

  global.VFX_ENGINE = {
    createVfxState,
    sampleCirculatoryPath,
    addShake,
    addFlash,
    addDmgVignette,
    addHitstop,
    updateCameraVfx,
    getCameraShakeOffset,
    spawnHitSparks,
    spawnSlashSparks,
    spawnBeamParticles,
    spawnRingBurst,
    spawnDashBurst,
    spawnFootstepDust,
    spawnWallSlamDust,
    spawnHealParticles,
    spawnKillExplosion,
    makeCracksEffect,
    makeLightningEffect,
    makePillarEffect,
    updateParticles,
    drawGroundEffects,
    drawPlayerAuras,
    drawForegroundEffects,
    drawParticles,
    drawFloatingTexts,
    drawScreenOverlays
  };
})(typeof window !== "undefined" ? window : globalThis);
