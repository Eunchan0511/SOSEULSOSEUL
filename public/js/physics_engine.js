/**
 * 소설게임 — 경량 2D 물리 엔진 (Rigid-Body Props, 2.5D Debris & Wall-Slam Knockback)
 *
 * - 파괴 가능한 소품(나무 상자, 라바콘, 드럼통, 콘크리트 볼라드)의 탄성 충돌 & 운동량 전달
 * - 넉백된 소품이 마물에게 고속(>5.5 px/frame) 충돌 시 물리 연쇄 타격
 * - 건물 파편 / 소품 파편의 2.5D 포물선 중력 + 지면 바운스 + 벽면 리코셰
 * - 플레이어/마물 넉백 시 건물/벽 충돌 바운스 및 벽 충돌 충격(Wall Slam)
 */
(function (global) {
  "use strict";

  const MAX_PROPS = 28;
  const MAX_DEBRIS = 90;

  const PROP_SPECS = {
    crate: { r: 15, mass: 1.0, hp: 90, c1: "#92400E", c2: "#D97706", hi: "#FBBF24", edge: "#451A03" },
    cone: { r: 11, mass: 0.5, hp: 45, c1: "#EA580C", c2: "#F97316", hi: "#F8FAFC", edge: "#7C2D12" },
    barrel: { r: 16, mass: 1.6, hp: 140, c1: "#1E3A8A", c2: "#2563EB", hi: "#93C5FD", edge: "#0F172A" },
    block: { r: 18, mass: 2.2, hp: 200, c1: "#475569", c2: "#64748B", hi: "#CBD5E1", edge: "#1E293B" }
  };
  const PROP_KINDS = ["crate", "cone", "barrel", "crate", "block"];

  function createState() {
    return {
      props: [],
      debris: [],
      propSeq: 1,
      spawnedCells: new Set()
    };
  }

  function pushDebris(state, d) {
    if (!state || !state.debris) return;
    while (state.debris.length >= MAX_DEBRIS) state.debris.shift();
    state.debris.push(d);
  }

  function spawnBuildingDebris(state, x, y, w, h, roofCol, wallCol, count, impulseX, impulseY, isCollapse) {
    if (!state) return;
    const n = Math.min(isCollapse ? 34 : 14, Math.max(1, Number(count) || 8));
    const ix = Number(impulseX) || 0;
    const iy = Number(impulseY) || 0;
    const iLen = Math.hypot(ix, iy);
    const nx = iLen > 0.1 ? ix / iLen : 0;
    const ny = iLen > 0.1 ? iy / iLen : 0;

    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (isCollapse ? 2.4 : 1.8) + Math.random() * (isCollapse ? 6.2 : 4.2);
      const sx = x + Math.random() * Math.max(1, w);
      const sy = y + Math.random() * Math.max(1, h);
      const palettePick = i % 3;
      const color = palettePick === 0 ? (roofCol || "#64748B") : palettePick === 1 ? (wallCol || "#CBD5E1") : "#475569";
      pushDebris(state, {
        x: sx,
        y: sy,
        z: isCollapse ? 6 + Math.random() * 28 : 4 + Math.random() * 14,
        vx: Math.cos(ang) * spd + nx * (1.8 + Math.random() * 2.5),
        vy: Math.sin(ang) * spd + ny * (1.8 + Math.random() * 2.5),
        vz: (isCollapse ? 3.2 : 2.2) + Math.random() * (isCollapse ? 4.8 : 3.0),
        size: isCollapse ? 6 + Math.random() * 7 : 4 + Math.random() * 4,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.34,
        color,
        edge: "#0F172A",
        life: (isCollapse ? 58 : 38) + Math.floor(Math.random() * 28),
        maxLife: 86
      });
    }
  }

  function ensureNearbyProps(state, px, py, WIRYE_MAP) {
    if (!state || !WIRYE_MAP) return;
    // Prune far props (> 1800px) and clean cell cache gently
    for (let i = state.props.length - 1; i >= 0; i--) {
      const p = state.props[i];
      if (Math.hypot(p.x - px, p.y - py) > 1800) {
        if (p.cellKey) state.spawnedCells.delete(p.cellKey);
        state.props.splice(i, 1);
      }
    }
    if (state.spawnedCells.size > 160) state.spawnedCells.clear();
    if (state.props.length >= MAX_PROPS) return;

    const CELL_SIZE = 520;
    const gx0 = Math.max(1, Math.floor((px - 1050) / CELL_SIZE));
    const gy0 = Math.max(1, Math.floor((py - 1050) / CELL_SIZE));
    const gx1 = Math.min(Math.floor((WIRYE_MAP.WORLD_W - 200) / CELL_SIZE), Math.floor((px + 1050) / CELL_SIZE));
    const gy1 = Math.min(Math.floor((WIRYE_MAP.WORLD_H - 200) / CELL_SIZE), Math.floor((py + 1050) / CELL_SIZE));

    for (let gy = gy0; gy <= gy1 && state.props.length < MAX_PROPS; gy++) {
      for (let gx = gx0; gx <= gx1 && state.props.length < MAX_PROPS; gx++) {
        const key = `${gx}_${gy}`;
        if (state.spawnedCells.has(key)) continue;
        state.spawnedCells.add(key);

        // Deterministic hash for cell placement
        let h = ((gx * 73856093) ^ (gy * 19349663) ^ 0x9e3779b9) >>> 0;
        if ((h % 10) > 5) continue; // ~60% of cells host a street prop

        const ox = gx * CELL_SIZE + 90 + (h % (CELL_SIZE - 180));
        h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
        const oy = gy * CELL_SIZE + 90 + (h % (CELL_SIZE - 180));

        const distFromPlayer = Math.hypot(ox - px, oy - py);
        if (distFromPlayer < 250 || distFromPlayer > 1120) continue;
        // Keep exact spawn plaza clear (within 220px of SPAWN) and central fountain core clear
        if (Math.hypot(ox - WIRYE_MAP.SPAWN_X, oy - WIRYE_MAP.SPAWN_Y) <= 220) continue;
        if (Math.hypot(ox - WIRYE_MAP.BOSS_X, oy - WIRYE_MAP.BOSS_Y) <= 285) continue;

        const kind = PROP_KINDS[h % PROP_KINDS.length];
        const spec = PROP_SPECS[kind];
        if (WIRYE_MAP.isSolid(ox, oy, spec.r + 14)) continue;

        state.props.push({
          id: "p_" + (state.propSeq++),
          cellKey: key,
          kind,
          r: spec.r,
          mass: spec.mass,
          hp: spec.hp,
          maxHp: spec.hp,
          x: ox,
          y: oy,
          vx: 0,
          vy: 0,
          rot: 0,
          vrot: 0,
          hitFlash: 0,
          impactCd: 0
        });
      }
    }
  }

  function shatterProp(state, prop, ix, iy, particles) {
    const spec = PROP_SPECS[prop.kind] || PROP_SPECS.crate;
    spawnBuildingDebris(
      state,
      prop.x - prop.r * 0.5,
      prop.y - prop.r * 0.5,
      prop.r,
      prop.r,
      spec.c2,
      spec.c1,
      9,
      ix,
      iy,
      false
    );
    if (particles && global.VFX_ENGINE) {
      global.VFX_ENGINE.spawnHitSparks(particles, prop.x, prop.y, spec.hi, 8, 4.8);
    }
  }

  function applyImpulseCircle(state, cx, cy, r, force, dmg, particles) {
    if (!state || !state.props) return;
    const f = Number(force) || 0;
    const d = Number(dmg) || 0;
    for (let i = state.props.length - 1; i >= 0; i--) {
      const p = state.props[i];
      const dx = p.x - cx, dy = p.y - cy;
      const dist = Math.hypot(dx, dy);
      if (dist <= r + p.r) {
        const inv = dist > 0.5 ? 1 / dist : 1;
        const nx = dist > 0.5 ? dx * inv : Math.cos(i * 1.7);
        const ny = dist > 0.5 ? dy * inv : Math.sin(i * 1.7);
        const falloff = Math.max(0.35, 1 - dist / Math.max(1, r + p.r));
        const kick = (f * falloff) / Math.max(0.5, p.mass);
        p.vx += nx * kick;
        p.vy += ny * kick;
        p.vrot += (Math.random() - 0.5) * 0.35;
        p.hp -= Math.round(d * falloff);
        p.hitFlash = 6;
        if (p.hp <= 0) {
          shatterProp(state, p, nx * kick, ny * kick, particles);
          state.props.splice(i, 1);
        }
      }
    }
  }

  function applyImpulseRay(state, x, y, dx, dy, len, halfWidth, force, dmg, particles) {
    if (!state || !state.props) return;
    const f = Number(force) || 0;
    const d = Number(dmg) || 0;
    const hw = Number(halfWidth) || 24;
    for (let i = state.props.length - 1; i >= 0; i--) {
      const p = state.props[i];
      const rx = p.x - x, ry = p.y - y;
      const proj = rx * dx + ry * dy;
      const perp = Math.abs(-rx * dy + ry * dx);
      if (proj >= -10 && proj <= len + p.r && perp <= hw + p.r) {
        const kick = f / Math.max(0.5, p.mass);
        p.vx += dx * kick;
        p.vy += dy * kick;
        p.vrot += (Math.random() - 0.5) * 0.42;
        p.hp -= d;
        p.hitFlash = 6;
        if (p.hp <= 0) {
          shatterProp(state, p, dx * kick, dy * kick, particles);
          state.props.splice(i, 1);
        }
      }
    }
  }

  function stepEntityPhysics(entity, isSolidFn, moveWithSlideFn, rad = 12, onWallSlam) {
    if (!entity) return;
    const vx = Number(entity.physVx) || 0;
    const vy = Number(entity.physVy) || 0;
    if (Math.abs(vx) < 0.08 && Math.abs(vy) < 0.08) {
      entity.physVx = 0;
      entity.physVy = 0;
      return;
    }

    const res = moveWithSlideFn
      ? moveWithSlideFn(entity, vx, vy, isSolidFn, rad)
      : { movedX: 0, movedY: 0, blockedX: false, blockedY: false };

    const speed = Math.hypot(vx, vy);
    if ((res.blockedX || res.blockedY) && speed > 5.5) {
      if (onWallSlam) {
        const hitX = entity.x + (res.blockedX ? Math.sign(vx) * (rad + 6) : 0);
        const hitY = entity.y + (res.blockedY ? Math.sign(vy) * (rad + 6) : 0);
        onWallSlam(entity, speed, hitX, hitY, vx, vy);
      }
      if (res.blockedX) entity.physVx = -vx * 0.45;
      else entity.physVx = vx * 0.84;
      if (res.blockedY) entity.physVy = -vy * 0.45;
      else entity.physVy = vy * 0.84;
    } else {
      entity.physVx = vx * 0.84;
      entity.physVy = vy * 0.84;
    }
  }

  function update(state, player, monsters, isSolidFn, callbacks) {
    if (!state) return;
    const cbs = callbacks || {};

    // 1. 2.5D Ballistic Debris
    for (let i = state.debris.length - 1; i >= 0; i--) {
      const d = state.debris[i];
      d.life--;
      if (d.life <= 0) {
        state.debris.splice(i, 1);
        continue;
      }
      const nx = d.x + d.vx;
      const ny = d.y + d.vy;
      if (isSolidFn) {
        if (!isSolidFn(nx, d.y, 4)) d.x = nx;
        else d.vx = -d.vx * 0.5;
        if (!isSolidFn(d.x, ny, 4)) d.y = ny;
        else d.vy = -d.vy * 0.5;
      } else {
        d.x = nx;
        d.y = ny;
      }
      d.z += d.vz;
      d.vz -= 0.48;
      if (d.z <= 0) {
        d.z = 0;
        if (Math.abs(d.vz) > 1.4) {
          d.vz = -d.vz * 0.45;
          d.vx *= 0.80;
          d.vy *= 0.80;
        } else {
          d.vz = 0;
          d.vx *= 0.72;
          d.vy *= 0.72;
        }
        d.vrot *= 0.75;
      }
      d.rot += d.vrot;
    }

    // 2. Rigid-Body Street Props
    const props = state.props;
    for (let i = props.length - 1; i >= 0; i--) {
      const p = props[i];
      if (p.hitFlash > 0) p.hitFlash--;
      if (p.impactCd > 0) p.impactCd--;

      // Player kick/bump transfer
      if (player && !player.dead) {
        const dx = p.x - player.x, dy = p.y - player.y;
        const dist = Math.hypot(dx, dy);
        const minDist = p.r + 13;
        if (dist < minDist) {
          const nx = dist > 0.2 ? dx / dist : 1;
          const ny = dist > 0.2 ? dy / dist : 0;
          const overlap = minDist - dist;
          const kick = ((player.uDashTimer > 0 || player.dodgeTimer > 0) ? 7.5 : 2.1) / Math.max(0.5, p.mass);
          p.vx += nx * kick + (player.lastVx || 0) * 0.35;
          p.vy += ny * kick + (player.lastVy || 0) * 0.35;
          p.vrot += (Math.random() - 0.5) * 0.16;
          if (!isSolidFn || !isSolidFn(p.x + nx * overlap, p.y + ny * overlap, p.r)) {
            p.x += nx * overlap;
            p.y += ny * overlap;
          }
        }
      }

      // Integrate velocity & bounce off walls
      const speed = Math.hypot(p.vx, p.vy);
      if (speed > 0.08) {
        const nx = p.x + p.vx;
        const ny = p.y + p.vy;
        let hitWall = false;
        if (isSolidFn) {
          if (!isSolidFn(nx, p.y, p.r)) p.x = nx;
          else { p.vx = -p.vx * 0.55; hitWall = true; }
          if (!isSolidFn(p.x, ny, p.r)) p.y = ny;
          else { p.vy = -p.vy * 0.55; hitWall = true; }
        } else {
          p.x = nx; p.y = ny;
        }
        if (hitWall && speed > 5 && cbs.onPropWallHit) {
          cbs.onPropWallHit(p, speed);
        }
        p.vx *= 0.90;
        p.vy *= 0.90;
        p.rot += p.vrot;
        p.vrot *= 0.90;
      } else {
        p.vx = 0; p.vy = 0; p.vrot = 0;
      }

      // High-speed prop impact vs monsters
      const curSpd = Math.hypot(p.vx, p.vy);
      if (monsters && p.impactCd === 0 && curSpd > 5.5) {
        for (let mi = 0; mi < monsters.length; mi++) {
          const m = monsters[mi];
          if (!m || m.kind === "mana_stone") continue;
          const dx = m.x - p.x, dy = m.y - p.y;
          const dist = Math.hypot(dx, dy);
          if (dist < p.r + m.r) {
            const impactDmg = Math.min(95, Math.max(18, Math.round(curSpd * 6.5 * p.mass)));
            p.impactCd = 16;
            p.hp -= Math.round(impactDmg * 0.45);
            p.vx = -p.vx * 0.45;
            p.vy = -p.vy * 0.45;
            if (cbs.onPropHitMonster) {
              cbs.onPropHitMonster(m, p, curSpd, impactDmg, dx / (dist || 1), dy / (dist || 1));
            }
            break;
          }
        }
      }

      if (p.hp <= 0) {
        shatterProp(state, p, p.vx, p.vy, cbs.particles);
        props.splice(i, 1);
      }
    }

    // 3. Prop-to-Prop Elastic Collision
    for (let i = 0; i < props.length; i++) {
      const a = props[i];
      for (let j = i + 1; j < props.length; j++) {
        const b = props[j];
        const dx = b.x - a.x, dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        const minDist = a.r + b.r;
        if (dist > 0.01 && dist < minDist) {
          const nx = dx / dist, ny = dy / dist;
          const overlap = (minDist - dist) * 0.5;
          if (!isSolidFn || !isSolidFn(a.x - nx * overlap, a.y - ny * overlap, a.r)) {
            a.x -= nx * overlap; a.y -= ny * overlap;
          }
          if (!isSolidFn || !isSolidFn(b.x + nx * overlap, b.y + ny * overlap, b.r)) {
            b.x += nx * overlap; b.y += ny * overlap;
          }
          const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
          const velAlong = rvx * nx + rvy * ny;
          if (velAlong < 0) {
            const e = 0.65;
            const imp = (-(1 + e) * velAlong) / (1 / a.mass + 1 / b.mass);
            const ix = imp * nx, iy = imp * ny;
            a.vx -= ix / a.mass; a.vy -= iy / a.mass;
            b.vx += ix / b.mass; b.vy += iy / b.mass;
          }
        }
      }
    }
  }

  function drawProps(ctx, state, camX, camY, viewW, viewH) {
    if (!state || !state.props || state.props.length === 0) return;
    ctx.save();
    for (const p of state.props) {
      if (p.x < camX - 40 || p.x > camX + viewW + 40 || p.y < camY - 40 || p.y > camY + viewH + 40) continue;
      const spec = PROP_SPECS[p.kind] || PROP_SPECS.crate;
      const r = p.r;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.fillStyle = "rgba(15, 23, 42, 0.34)";
      ctx.beginPath();
      ctx.ellipse(2, r * 0.65, r * 0.95, r * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.rotate(p.rot || 0);
      if (p.kind === "crate") {
        ctx.fillStyle = p.hitFlash > 0 ? "#FFFFFF" : spec.c1;
        ctx.fillRect(-r, -r, r * 2, r * 2);
        ctx.fillStyle = p.hitFlash > 0 ? "#FEF08A" : spec.c2;
        ctx.fillRect(-r + 3, -r + 3, r * 2 - 6, r * 2 - 6);
        ctx.strokeStyle = spec.edge;
        ctx.lineWidth = 2;
        ctx.strokeRect(-r, -r, r * 2, r * 2);
        ctx.beginPath();
        ctx.moveTo(-r + 3, -r + 3); ctx.lineTo(r - 3, r - 3);
        ctx.moveTo(r - 3, -r + 3); ctx.lineTo(-r + 3, r - 3);
        ctx.stroke();
      } else if (p.kind === "barrel") {
        ctx.fillStyle = p.hitFlash > 0 ? "#FFFFFF" : spec.c1;
        ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = p.hitFlash > 0 ? "#FEF08A" : spec.c2;
        ctx.beginPath(); ctx.arc(-1, -2, r * 0.78, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = spec.hi;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, 0, r * 0.45, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = spec.edge;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
      } else if (p.kind === "cone") {
        ctx.fillStyle = spec.edge;
        ctx.fillRect(-r, -r + 10, r * 2, r);
        ctx.fillStyle = p.hitFlash > 0 ? "#FFFFFF" : spec.c2;
        ctx.beginPath();
        ctx.moveTo(0, -r - 3);
        ctx.lineTo(r - 1, r - 2);
        ctx.lineTo(-r + 1, r - 2);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = spec.hi;
        ctx.fillRect(-r * 0.45, -1, r * 0.9, 4);
      } else {
        // concrete block / bollard
        ctx.fillStyle = p.hitFlash > 0 ? "#FFFFFF" : spec.c1;
        ctx.fillRect(-r, -r * 0.8, r * 2, r * 1.6);
        ctx.fillStyle = spec.hi;
        ctx.fillRect(-r + 3, -r * 0.8 + 3, r * 2 - 6, r * 0.55);
        ctx.strokeStyle = spec.edge;
        ctx.lineWidth = 2;
        ctx.strokeRect(-r, -r * 0.8, r * 2, r * 1.6);
      }

      if (p.hp < p.maxHp) {
        const bw = r * 1.8;
        ctx.rotate(-(p.rot || 0));
        ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
        ctx.fillRect(-bw / 2 - 1, -r - 9, bw + 2, 4);
        ctx.fillStyle = "#F59E0B";
        ctx.fillRect(-bw / 2, -r - 8, Math.max(2, bw * (p.hp / p.maxHp)), 2.5);
      }
      ctx.restore();
    }
    ctx.restore();
  }

  function drawDebris(ctx, state, camX, camY, viewW, viewH) {
    if (!state || !state.debris || state.debris.length === 0) return;
    ctx.save();
    for (const d of state.debris) {
      if (d.x < camX - 40 || d.x > camX + viewW + 40 || d.y < camY - 40 || d.y > camY + viewH + 40) continue;
      const alpha = Math.min(1, d.life / 16);
      const s = d.size || 6;
      ctx.save();
      ctx.globalAlpha = alpha;
      // Ground shadow offset by height z
      ctx.fillStyle = "rgba(15, 23, 42, 0.35)";
      ctx.beginPath();
      ctx.ellipse(d.x, d.y + 4, s * 0.65, s * 0.35, 0, 0, Math.PI * 2);
      ctx.fill();

      // Masonry block elevated by z
      ctx.translate(d.x, d.y - d.z);
      ctx.rotate(d.rot || 0);
      ctx.fillStyle = d.color || "#64748B";
      ctx.fillRect(-s * 0.55, -s * 0.45, s * 1.1, s * 0.9);
      ctx.fillStyle = "rgba(255,255,255,0.28)";
      ctx.fillRect(-s * 0.55, -s * 0.45, s * 1.1, Math.max(1.5, s * 0.25));
      ctx.strokeStyle = d.edge || "#0F172A";
      ctx.lineWidth = 1.2;
      ctx.strokeRect(-s * 0.55, -s * 0.45, s * 1.1, s * 0.9);
      ctx.restore();
    }
    ctx.restore();
  }

  global.PHYSICS_ENGINE = {
    createState,
    spawnBuildingDebris,
    ensureNearbyProps,
    applyImpulseCircle,
    applyImpulseRay,
    stepEntityPhysics,
    update,
    drawProps,
    drawDebris
  };
})(typeof window !== "undefined" ? window : globalThis);
