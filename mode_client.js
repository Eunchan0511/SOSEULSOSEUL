/**
 * Client-Side World Canvas & Minimap Renderer for Novel Game Modes
 */
(function (global) {
  "use strict";

  function drawArenaOverlay(ctx, arena, pl, camX, camY, vw, vh, tick) {
    if (!arena || arena.shape !== "circle") return;
    const distFromEdge = pl ? arena.r - Math.hypot(pl.x - arena.cx, pl.y - arena.cy) : 999;
    const nearEdge = distFromEdge < 180;

    ctx.save();
    // Shade exterior area cleanly via evenodd rule
    ctx.fillStyle = "rgba(2, 6, 23, 0.36)";
    ctx.beginPath();
    ctx.rect(camX - 80, camY - 80, vw + 160, vh + 160);
    ctx.arc(arena.cx, arena.cy, arena.r, 0, Math.PI * 2, true);
    ctx.fill("evenodd");

    // Animated dashed boundary line
    ctx.strokeStyle = nearEdge ? "rgba(244, 63, 94, 0.9)" : "rgba(56, 189, 248, 0.78)";
    ctx.lineWidth = nearEdge ? 6 : 4;
    ctx.setLineDash([22, 14]);
    ctx.lineDashOffset = -(tick || 0) * 1.4;
    ctx.beginPath();
    ctx.arc(arena.cx, arena.cy, arena.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  function drawTeamFootRing(ctx, x, y, sc, teamId, opts, tick) {
    const GM = global.GAME_MODES;
    const style = GM ? GM.getTeamStyle(teamId) : null;
    if (!style) return;
    const scale = sc || 1;
    const pulse = Math.sin((tick || 0) * 0.16);

    ctx.save();
    ctx.fillStyle = style.glow;
    ctx.beginPath();
    ctx.ellipse(x, y + 13, 22 * scale, 9.5 * scale, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(2, 6, 23, 0.65)";
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.strokeStyle = style.color;
    ctx.lineWidth = 2.2;
    ctx.stroke();

    if (opts && opts.shield) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.ellipse(x, y + 13, (27 + pulse * 1.5) * scale, 12 * scale, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (opts && opts.blessed) {
      ctx.strokeStyle = "#FACC15";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(x, y + 13, (29 + pulse * 2) * scale, 12.8 * scale, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (opts && opts.awakened) {
      ctx.strokeStyle = "#FDE047";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.ellipse(x, y + 13, (31 + pulse * 2.5) * scale, 13.5 * scale, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawCarriedRelicBadge(ctx, x, y, relicId, tick) {
    if (!relicId || !global.GAME_MODES) return;
    const def = global.GAME_MODES.RELICS[relicId];
    if (!def) return;
    const bob = Math.sin((tick || 0) * 0.16) * 2.5;
    const ox = Math.round(x + 24);
    const oy = Math.round(y - 34 + bob);

    ctx.save();
    ctx.fillStyle = "rgba(15, 23, 42, 0.9)";
    ctx.strokeStyle = def.color;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(ox, oy, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.font = "12px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(def.icon || "🏺", ox, oy + 0.5);
    ctx.restore();
  }

  function drawModeObjectivesWorld(ctx, matchState, pl, camX, camY, vw, vh, tick, monsters) {
    if (!matchState || matchState.phase === "open_world") return;
    const modeId = matchState.modeId;
    const GM = global.GAME_MODES;
    const t = tick || 0;

    // 1. raid_clash: Golden last-hit crosshair around monsters at <= 30% HP
    if (modeId === "raid_clash" && Array.isArray(monsters)) {
      for (const m of monsters) {
        if (m.x < camX - 90 || m.x > camX + vw + 90 || m.y < camY - 90 || m.y > camY + vh + 90) continue;
        const low = m.lowHp || (m.maxHp > 0 && m.hp / m.maxHp <= 0.3);
        if (!low) continue;
        const r = (m.r || 18) + 14 + Math.sin(t * 0.25) * 3;
        ctx.save();
        ctx.strokeStyle = "#FACC15";
        ctx.lineWidth = 2.4;
        ctx.setLineDash([7, 5]);
        ctx.beginPath();
        ctx.arc(m.x, m.y - 8, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    }

    // 2. mana_siege: Relays + Archimedes Hexagonal Hologram Ring
    if (modeId === "mana_siege") {
      if (Array.isArray(matchState.relays)) {
        for (const rel of matchState.relays) {
          ctx.save();
          const onCd = rel.cooldownMs > 0;
          ctx.fillStyle = onCd ? "rgba(71, 85, 105, 0.22)" : "rgba(244, 63, 94, 0.16)";
          ctx.beginPath();
          ctx.arc(rel.x, rel.y, rel.r, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = onCd ? "#64748B" : "#FB7185";
          ctx.lineWidth = 2.5;
          ctx.setLineDash([10, 6]);
          ctx.stroke();
          ctx.setLineDash([]);

          if (rel.progress > 0 && !onCd) {
            ctx.strokeStyle = "#FACC15";
            ctx.lineWidth = 5;
            ctx.beginPath();
            ctx.arc(rel.x, rel.y, rel.r - 5, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * rel.progress) / 100);
            ctx.stroke();
          }

          ctx.fillStyle = "#F8FAFC";
          ctx.font = "700 11px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(
            onCd ? `⚡ ${rel.name} (${Math.ceil(rel.cooldownMs / 1000)}s)` : `⚡ ${rel.name}`,
            rel.x,
            rel.y - rel.r - 10
          );
          ctx.restore();
        }
      }

      if (matchState.manaStone) {
        const ms = matchState.manaStone;
        const disabled = matchState.turretDisabledMs > 0;
        const rot = t * 0.015;
        const tr = ms.turretRadius || 280;

        ctx.save();
        ctx.strokeStyle = disabled ? "rgba(239, 68, 68, 0.45)" : "rgba(34, 211, 238, 0.55)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = rot + (i / 6) * Math.PI * 2;
          const hx = ms.x + Math.cos(a) * tr;
          const hy = ms.y + Math.sin(a) * tr;
          if (i === 0) ctx.moveTo(hx, hy);
          else ctx.lineTo(hx, hy);
        }
        ctx.closePath();
        ctx.stroke();

        ctx.strokeStyle = disabled ? "rgba(239, 68, 68, 0.35)" : "rgba(56, 189, 248, 0.25)";
        ctx.beginPath();
        ctx.arc(ms.x, ms.y, tr, 0, Math.PI * 2);
        ctx.stroke();

        // Faceted Rotating Mana Crystal
        const bob = Math.sin(t * 0.1) * 4;
        ctx.translate(ms.x, ms.y - 16 + bob);
        ctx.fillStyle = "rgba(56, 189, 248, 0.28)";
        ctx.beginPath();
        ctx.arc(0, 0, 38, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#0EA5E9";
        ctx.strokeStyle = "#E0F2FE";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(0, -32);
        ctx.lineTo(22, -6);
        ctx.lineTo(14, 26);
        ctx.lineTo(-14, 26);
        ctx.lineTo(-22, -6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // 3. relic_heist: Team Bases + Ground Relics + Directional Hint Arrow
    if (modeId === "relic_heist") {
      if (matchState.bases) {
        ["blue", "red"].forEach(teamKey => {
          const base = matchState.bases[teamKey];
          if (!base) return;
          const style = GM ? GM.getTeamStyle(teamKey) : null;
          const label = GM ? GM.getTeamLabel("relic_heist", teamKey) : teamKey;
          ctx.save();
          ctx.fillStyle = style ? style.glow : "rgba(56,189,248,0.2)";
          ctx.beginPath();
          ctx.arc(base.x, base.y, base.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = style ? style.color : "#38BDF8";
          ctx.lineWidth = 3;
          ctx.setLineDash([12, 8]);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.fillStyle = "#F8FAFC";
          ctx.font = "800 12px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(`📦 ${label} 반납 구역`, base.x, base.y - base.r - 12);
          ctx.restore();
        });
      }

      if (Array.isArray(matchState.relics)) {
        for (const rel of matchState.relics) {
          if (rel.holderId) continue;
          const def = GM ? GM.RELICS[rel.relicId] : null;
          const col = def ? def.color : "#FACC15";
          if (rel.respawnMs > 0) {
            ctx.save();
            ctx.strokeStyle = "rgba(148, 163, 184, 0.45)";
            ctx.lineWidth = 2;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            ctx.arc(rel.x, rel.y, 22, 0, Math.PI * 2);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = "#CBD5E1";
            ctx.font = "700 10px monospace";
            ctx.textAlign = "center";
            ctx.fillText(`${Math.ceil(rel.respawnMs / 1000)}s`, rel.x, rel.y + 4);
            ctx.restore();
            continue;
          }
          const bob = Math.sin(t * 0.14 + rel.x) * 4;
          ctx.save();
          ctx.fillStyle = col + "33";
          ctx.beginPath();
          ctx.arc(rel.x, rel.y, rel.isGolden ? 34 : 24, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = "#0F172A";
          ctx.strokeStyle = col;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(rel.x, rel.y + bob, rel.isGolden ? 18 : 14, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.font = rel.isGolden ? "18px sans-serif" : "14px sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(def ? def.icon : "🏺", rel.x, rel.y + bob + 0.5);

          ctx.fillStyle = col;
          ctx.font = "800 11px sans-serif";
          ctx.fillText(def ? def.shortName : "성좌 유물", rel.x, rel.y - 26);
          ctx.restore();
        }
      }
    }

    // 4. night_festival: Life Corn pickups
    if (modeId === "night_festival" && Array.isArray(matchState.corns)) {
      for (const corn of matchState.corns) {
        if (!corn.active) continue;
        const bob = Math.sin(t * 0.14 + corn.x) * 3;
        ctx.save();
        ctx.fillStyle = "rgba(163, 230, 53, 0.25)";
        ctx.beginPath();
        ctx.arc(corn.x, corn.y, 22, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#0F172A";
        ctx.strokeStyle = "#A3E635";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(corn.x, corn.y + bob, 13, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.font = "14px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("🌽", corn.x, corn.y + bob + 0.5);
        ctx.restore();
      }
    }
  }

  function drawNightVignette(ctx, W, H, screenPx, screenPy, isHunter, awakened) {
    const outerR = isHunter ? 520 : awakened ? 460 : 370;
    const innerR = Math.round(outerR * 0.36);
    ctx.save();
    const grad = ctx.createRadialGradient(screenPx, screenPy, innerR, screenPx, screenPy, outerR);
    grad.addColorStop(0, "rgba(5, 3, 20, 0)");
    grad.addColorStop(0.62, "rgba(5, 3, 20, 0.48)");
    grad.addColorStop(1, "rgba(5, 3, 20, 0.94)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  function drawModeMinimap(mctx, mw, mh, matchState, pl, remotePlayers, monsters, tick, WIRYE_MAP, camInfo) {
    const arena = matchState && matchState.arena;
    if (!arena || !WIRYE_MAP || !WIRYE_MAP.drawMinimapRegion) return false;

    const spanRaw = (arena.r || 1500) * 2.3;
    const reg = WIRYE_MAP.drawMinimapRegion(mctx, mw, mh, arena.cx - spanRaw / 2, arena.cy - spanRaw / 2, spanRaw);
    const toMini = (wx, wy) => ({
      mx: ((wx - reg.minX) / reg.span) * mw,
      my: ((wy - reg.minY) / reg.span) * mh
    });
    const GM = global.GAME_MODES;
    const pulseP = ((tick || 0) % 54) / 54;

    mctx.save();

    // Arena circle
    const ac = toMini(arena.cx, arena.cy);
    const ar = (arena.r / reg.span) * mw;
    mctx.strokeStyle = "rgba(56, 189, 248, 0.72)";
    mctx.lineWidth = 1.4;
    mctx.beginPath();
    mctx.arc(ac.mx, ac.my, ar, 0, Math.PI * 2);
    mctx.stroke();

    // Objectives
    if (matchState.modeId === "mana_siege") {
      if (matchState.manaStone) {
        const ms = toMini(matchState.manaStone.x, matchState.manaStone.y);
        mctx.fillStyle = "#38BDF8";
        mctx.strokeStyle = "#FFFFFF";
        mctx.lineWidth = 1.2;
        mctx.fillRect(ms.mx - 4, ms.my - 4, 8, 8);
        mctx.strokeRect(ms.mx - 4, ms.my - 4, 8, 8);
      }
      if (Array.isArray(matchState.relays)) {
        for (const r of matchState.relays) {
          const rp = toMini(r.x, r.y);
          mctx.fillStyle = r.cooldownMs > 0 ? "#64748B" : "#FB7185";
          mctx.beginPath();
          mctx.arc(rp.mx, rp.my, 3.2, 0, Math.PI * 2);
          mctx.fill();
        }
      }
    } else if (matchState.modeId === "relic_heist") {
      if (matchState.bases) {
        ["blue", "red"].forEach(k => {
          const b = matchState.bases[k];
          if (!b) return;
          const bp = toMini(b.x, b.y);
          const br = (b.r / reg.span) * mw;
          mctx.strokeStyle = k === "blue" ? "#38BDF8" : "#F43F5E";
          mctx.lineWidth = 1.4;
          mctx.beginPath();
          mctx.arc(bp.mx, bp.my, Math.max(4, br), 0, Math.PI * 2);
          mctx.stroke();
        });
      }
      if (Array.isArray(matchState.relics)) {
        for (const rel of matchState.relics) {
          if (rel.respawnMs > 0) continue;
          const rp = toMini(rel.x, rel.y);
          const sz = rel.isGolden ? 4.5 : 3.2;
          mctx.fillStyle = rel.isGolden ? "#FDE047" : "#FACC15";
          mctx.strokeStyle = "#0F172A";
          mctx.lineWidth = 1;
          mctx.beginPath();
          mctx.moveTo(rp.mx, rp.my - sz);
          mctx.lineTo(rp.mx + sz, rp.my);
          mctx.lineTo(rp.mx, rp.my + sz);
          mctx.lineTo(rp.mx - sz, rp.my);
          mctx.closePath();
          mctx.fill();
          mctx.stroke();
        }
      }
    } else if (matchState.modeId === "night_festival" && Array.isArray(matchState.corns)) {
      for (const corn of matchState.corns) {
        if (!corn.active) continue;
        const cp = toMini(corn.x, corn.y);
        mctx.fillStyle = "#A3E635";
        mctx.beginPath();
        mctx.arc(cp.mx, cp.my, 2.4, 0, Math.PI * 2);
        mctx.fill();
      }
    }

    // Monsters
    for (const m of monsters) {
      if (m.kind === "mana_stone") continue;
      if (
        matchState.modeId === "night_festival" &&
        pl.team === "survivor" &&
        (m.team === "hunter" || m.modeTag === "solo_hunter" || m.modeTag === "solo_mask_add")
      ) {
        continue;
      }
      const mp = toMini(m.x, m.y);
      if (m.kind === "boss" || m.modeTag === "solo_hunter") {
        mctx.fillStyle = "#FACC15";
        mctx.strokeStyle = "#020617";
        mctx.lineWidth = 1;
        mctx.fillRect(mp.mx - 3, mp.my - 3, 6, 6);
        mctx.strokeRect(mp.mx - 3, mp.my - 3, 6, 6);
      } else {
        mctx.fillStyle = m.team === "blue" ? "#38BDF8" : "#EF4444";
        mctx.fillRect(mp.mx - 1.5, mp.my - 1.5, 3, 3);
      }
    }

    // Remote Players (color + shape encoding)
    for (const rp of remotePlayers.values()) {
      if (rp.dead) continue;
      if (matchState.modeId === "night_festival" && pl.team === "survivor" && rp.team === "hunter") {
        continue;
      }
      if (
        matchState.modeId === "night_festival" &&
        pl.team === "hunter" &&
        rp.team === "survivor" &&
        !matchState.pulseActive &&
        Math.hypot(rp.x - pl.x, rp.y - pl.y) > 560
      ) {
        continue;
      }
      const pPos = toMini(rp.x, rp.y);
      const st = GM ? GM.getTeamStyle(rp.team) : null;
      const col = st ? st.color : "#4ADE80";
      const isMate = pl.team && rp.team === pl.team;
      mctx.fillStyle = col;
      mctx.strokeStyle = "#020617";
      mctx.lineWidth = 1.2;
      if (isMate) {
        mctx.beginPath();
        mctx.arc(pPos.mx, pPos.my, 3.3, 0, Math.PI * 2);
        mctx.fill();
        mctx.stroke();
      } else {
        const s = 3.8;
        mctx.beginPath();
        mctx.moveTo(pPos.mx, pPos.my - s);
        mctx.lineTo(pPos.mx + s, pPos.my);
        mctx.lineTo(pPos.mx, pPos.my + s);
        mctx.lineTo(pPos.mx - s, pPos.my);
        mctx.closePath();
        mctx.fill();
        mctx.stroke();
      }
    }

    // Seo Yeonwoo clones appear identically to players on zoomed minimap
    if (camInfo && Array.isArray(camInfo.effects)) {
      for (const e of camInfo.effects) {
        if (!e || e.type !== "clone" || e.life <= 0) continue;
        if (matchState.modeId === "night_festival" && pl.team === "survivor" && e.fromTeam === "hunter") continue;
        if (
          matchState.modeId === "night_festival" &&
          pl.team === "hunter" &&
          e.fromTeam === "survivor" &&
          !matchState.pulseActive &&
          Math.hypot(e.x - pl.x, e.y - pl.y) > 560
        ) {
          continue;
        }
        const cPos = toMini(e.x, e.y);
        const cTeam = e.fromTeam || null;
        const st = GM ? GM.getTeamStyle(cTeam) : null;
        const col = st ? st.color : "#4ADE80";
        const isMate = (e.owner !== "remote") || (pl.team && cTeam === pl.team);
        mctx.fillStyle = col;
        mctx.strokeStyle = "#020617";
        mctx.lineWidth = 1.2;
        if (isMate) {
          mctx.beginPath();
          mctx.arc(cPos.mx, cPos.my, 3.3, 0, Math.PI * 2);
          mctx.fill();
          mctx.stroke();
        } else {
          const s = 3.8;
          mctx.beginPath();
          mctx.moveTo(cPos.mx, cPos.my - s);
          mctx.lineTo(cPos.mx + s, cPos.my);
          mctx.lineTo(cPos.mx, cPos.my + s);
          mctx.lineTo(cPos.mx - s, cPos.my);
          mctx.closePath();
          mctx.fill();
          mctx.stroke();
        }
      }
    }

    // Camera Sight Box
    if (camInfo) {
      const tl = toMini(camInfo.camX, camInfo.camY);
      const cw = (camInfo.viewW / reg.span) * mw;
      const ch = (camInfo.viewH / reg.span) * mh;
      mctx.strokeStyle = "rgba(255, 255, 255, 0.72)";
      mctx.lineWidth = 1;
      mctx.strokeRect(tl.mx, tl.my, cw, ch);
    }

    // Self Marker
    const selfP = toMini(pl.x, pl.y);
    const selfStyle = GM ? GM.getTeamStyle(pl.team) : null;
    const haloCol = selfStyle ? selfStyle.color : "#22D3EE";
    mctx.strokeStyle = haloCol;
    mctx.lineWidth = 2;
    mctx.beginPath();
    mctx.arc(selfP.mx, selfP.my, 5 + pulseP * 9, 0, Math.PI * 2);
    mctx.stroke();

    mctx.fillStyle = "#020617";
    mctx.beginPath(); mctx.arc(selfP.mx, selfP.my, 5.2, 0, Math.PI * 2); mctx.fill();
    mctx.fillStyle = "#FFFFFF";
    mctx.beginPath(); mctx.arc(selfP.mx, selfP.my, 3.8, 0, Math.PI * 2); mctx.fill();
    mctx.fillStyle = haloCol;
    mctx.beginPath(); mctx.arc(selfP.mx, selfP.my, 2.2, 0, Math.PI * 2); mctx.fill();

    mctx.restore();
    return true;
  }

  global.MODE_CLIENT = {
    drawArenaOverlay,
    drawTeamFootRing,
    drawCarriedRelicBadge,
    drawModeObjectivesWorld,
    drawNightVignette,
    drawModeMinimap
  };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = global.MODE_CLIENT;
  }
})(typeof window !== "undefined" ? window : globalThis);
