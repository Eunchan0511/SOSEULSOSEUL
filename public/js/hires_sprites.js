// =============================================================================
// GUARDIAN TALES-GRADE 8-FRAME HI-RES MOTION & PIXEL WEAPON ENGINE
// Supports 8-frame articulated spritesheets:
//   0:idle0  1:idle1(breathe)  2:run0  3:run1(air hop)  4:run2
//   5:atk0(windup)  6:atk1(strike)  7:dash/recoil
// Works seamlessly on live server (/assets/pixel/sprites/*) & offline bundle.
// =============================================================================
(function (global) {
  "use strict";

  const CHAR_IDS = [
    "choi_yul", "kim_hyunseung", "kim_gyua", "kim_eunchan", "seo_yeonwoo",
    "kwon_dokyung", "jang_kijun", "kim_junhyuk", "shin_dongbin", "kim_hajin",
    "lee_hyena", "jeong_siwoo", "jeon_hyunjun"
  ];
  const MONSTER_KEYS = ["slime", "wolf", "golem", "boss"];
  const ALL_KEYS = CHAR_IDS.concat(["giraffe"]).concat(MONSTER_KEYS);

  const F_IDLE = 0;
  const F_RUNA = 1;
  const F_RUNAIR = 2;
  const F_RUNB = 3;
  const F_WINDUP = 4;
  const F_STRIKE = 5;
  const F_FOLLOW = 6;
  const F_DASH = 7;

  const sheets = Object.create(null);
  const readyCallbacks = [];
  let readyTimer = null;

  let tintCanvas = null;
  let tintCtx = null;

  function ensureTintBuf() {
    if (tintCanvas || typeof document === "undefined") return;
    tintCanvas = document.createElement("canvas");
    tintCanvas.width = 200;
    tintCanvas.height = 200;
    tintCtx = tintCanvas.getContext("2d");
  }

  function scheduleReadyNotify() {
    if (readyTimer || readyCallbacks.length === 0) return;
    const fire = () => {
      readyTimer = null;
      for (let i = 0; i < readyCallbacks.length; i++) {
        try { readyCallbacks[i](); } catch (_) {}
      }
    };
    if (typeof requestAnimationFrame === "function") readyTimer = requestAnimationFrame(fire);
    else readyTimer = setTimeout(fire, 16);
  }

  function getSpriteSrc(key) {
    const emb = global.EMBEDDED_PIXEL_SPRITES;
    if (emb && emb[key]) return emb[key];
    return `/assets/pixel/sprites/${key}.png`;
  }

  function loadSheet(key) {
    if (typeof Image === "undefined") return null;
    const img = new Image();
    const entry = { img, loaded: false };
    img.onload = () => {
      entry.loaded = img.naturalWidth > 0;
      if (entry.loaded) scheduleReadyNotify();
    };
    img.onerror = () => { entry.loaded = false; };
    img.src = getSpriteSrc(key);
    if (img.complete && img.naturalWidth > 0) entry.loaded = true;
    return entry;
  }

  function preloadAll() {
    if (typeof Image === "undefined") return;
    for (let i = 0; i < ALL_KEYS.length; i++) {
      const k = ALL_KEYS[i];
      if (!sheets[k]) sheets[k] = loadSheet(k);
    }
  }

  function getSheet(key) {
    if (!sheets[key]) preloadAll();
    const e = sheets[key];
    return e && e.loaded ? e.img : null;
  }

  function onHiResSpritesReady(cb) {
    if (typeof cb !== "function") return;
    readyCallbacks.push(cb);
    preloadAll();
    if (ALL_KEYS.every(k => sheets[k] && sheets[k].loaded)) {
      scheduleReadyNotify();
    }
  }

  function areHiResSpritesLoaded() {
    if (typeof Image === "undefined") return true;
    preloadAll();
    return ALL_KEYS.every(k => sheets[k] && sheets[k].loaded);
  }

  function clampCol(img, sw, desiredCol) {
    if (!img || !img.naturalWidth) return 0;
    const n = Math.max(1, Math.round(img.naturalWidth / sw));
    if (n >= 8) return Math.max(0, Math.min(n - 1, desiredCol));
    if (n === 4) {
      const map4 = [0, 0, 1, 0, 2, 3, 3, 3];
      return map4[desiredCol] || 0;
    }
    return Math.min(n - 1, desiredCol);
  }

  function drawEllipseShadow(ctx, cx, cy, rx, ry, col) {
    ctx.save();
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(3, rx), Math.max(2, ry), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawCellFootAnchored(ctx, img, sx, sy, sw, sh, ax, ay, dw, dh, flipX, tilt, scaleX, scaleY, alpha, bottomOff) {
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (typeof alpha === "number" && alpha < 1) ctx.globalAlpha *= alpha;
    ctx.translate(ax, ay);
    if (tilt) ctx.rotate(tilt);
    ctx.scale((flipX ? -1 : 1) * (scaleX || 1), scaleY || 1);
    ctx.drawImage(img, sx, sy, sw, sh, -dw * 0.5, -dh + (bottomOff || 0), dw, dh);
    ctx.restore();
  }

  function drawTintedCellFootAnchored(ctx, img, sx, sy, sw, sh, ax, ay, dw, dh, color, alpha, flipX, tilt, scaleX, scaleY, bottomOff) {
    ensureTintBuf();
    if (!tintCtx) return;
    tintCtx.save();
    tintCtx.setTransform(1, 0, 0, 1, 0, 0);
    tintCtx.clearRect(0, 0, sw, sh);
    tintCtx.imageSmoothingEnabled = false;
    tintCtx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    tintCtx.globalCompositeOperation = "source-atop";
    tintCtx.fillStyle = color;
    tintCtx.fillRect(0, 0, sw, sh);
    tintCtx.restore();

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha *= alpha;
    ctx.translate(ax, ay);
    if (tilt) ctx.rotate(tilt);
    ctx.scale((flipX ? -1 : 1) * (scaleX || 1), scaleY || 1);
    ctx.drawImage(tintCanvas, 0, 0, sw, sh, -dw * 0.5, -dh + (bottomOff || 0), dw, dh);
    ctx.restore();
  }

  // ===========================================================================
  // DEDICATED 360-DEGREE TAPERED PIXEL SMEAR & KINETIC WEAPON OVERLAYS
  // ===========================================================================
  function drawTaperedSlashSmear(ctx, cx, cy, r, a0, a1, maxThick, cOut, cCore, alpha) {
    const steps = 18;
    const outerPts = [];
    const innerPts = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const a = a0 + (a1 - a0) * t;
      const bell = Math.sin(t * Math.PI);
      const rOut = r + maxThick * 0.25 * bell;
      const rIn = Math.max(4, r - maxThick * (0.05 + 0.95 * bell));
      outerPts.push([cx + Math.cos(a) * rOut, cy + Math.sin(a) * rOut]);
      innerPts.push([cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn]);
    }
    ctx.save();
    ctx.globalAlpha *= (alpha == null ? 1 : alpha);
    ctx.beginPath();
    ctx.moveTo(outerPts[0][0], outerPts[0][1]);
    for (let i = 1; i < outerPts.length; i++) ctx.lineTo(outerPts[i][0], outerPts[i][1]);
    for (let i = innerPts.length - 1; i >= 0; i--) ctx.lineTo(innerPts[i][0], innerPts[i][1]);
    ctx.closePath();
    ctx.fillStyle = cOut;
    ctx.fill();

    // Crisp razor gleam along leading outer 65% of the crescent
    if (cCore) {
      const i0 = Math.floor(steps * 0.28);
      ctx.beginPath();
      ctx.moveTo(outerPts[i0][0], outerPts[i0][1]);
      for (let i = i0 + 1; i <= steps; i++) ctx.lineTo(outerPts[i][0], outerPts[i][1]);
      for (let i = steps; i >= i0; i--) {
        const t = i / steps;
        const a = a0 + (a1 - a0) * t;
        const bell = Math.sin(t * Math.PI);
        const rMid = r - maxThick * 0.28 * bell;
        ctx.lineTo(cx + Math.cos(a) * rMid, cy + Math.sin(a) * rMid);
      }
      ctx.closePath();
      ctx.fillStyle = cCore;
      ctx.fill();
    }
    ctx.restore();
  }

  function drawWindupGlint(ctx, gx, gy, col, u) {
    const r = 3 + Math.sin(Math.min(1, u) * Math.PI) * 5;
    ctx.save();
    ctx.fillStyle = col;
    ctx.fillRect(gx - 1.2, gy - r, 2.4, r * 2);
    ctx.fillRect(gx - r, gy - 1.2, r * 2, 2.4);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(gx - 1.5, gy - 1.5, 3, 3);
    ctx.restore();
  }

  function drawAttackMotionOverlay(ctx, id, cx, cy, scale, ang, p, combo, isUlt, isGiraffe, isBerserk, bombCoreGlow) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    ctx.scale(scale, scale);
    const dir = combo % 2 === 0 ? 1 : -1;
    const mult = isUlt ? 1.28 : 1.0;

    if (isGiraffe) {
      if (p < 0.22) {
        drawWindupGlint(ctx, 16, -6, "#FACC15", p / 0.22);
      } else if (p < 0.78) {
        const u = Math.min(1, (p - 0.22) / 0.45);
        const fade = p > 0.55 ? 1 - (p - 0.55) / 0.23 : 1;
        drawTaperedSlashSmear(ctx, 14, 0, 38 * mult, dir * -1.15, dir * (-1.15 + 2.30 * u), 10, "#F59E0B", "#FEF08A", fade * 0.92);
      }
      ctx.restore();
      return;
    }

    switch (id) {
      case "kim_eunchan": {
        if (p < 0.22) {
          drawWindupGlint(ctx, 16, -8, "#F59E0B", p / 0.22);
        } else if (p < 0.78) {
          const u = Math.min(1, (p - 0.22) / 0.44);
          const fade = p > 0.58 ? 1 - (p - 0.58) / 0.20 : 1;
          const cur = dir * (-1.30 + 2.60 * u);
          drawTaperedSlashSmear(ctx, 12, 0, 31 * mult, dir * -1.30, cur, isUlt ? 11 : 8.5, "#F59E0B", "#FEF08A", fade * 0.92);
        }
        break;
      }

      case "seo_yeonwoo": {
        if (p < 0.22) {
          drawWindupGlint(ctx, 18, -4, "#38BDF8", p / 0.22);
        } else if (p < 0.74) {
          const u = Math.min(1, (p - 0.22) / 0.38);
          const fade = p > 0.52 ? 1 - (p - 0.52) / 0.22 : 1;
          const cur = dir * (-1.28 + 2.56 * u);
          drawTaperedSlashSmear(ctx, 12, 0, 30 * mult, dir * -1.28, cur, 7.5, "#0EA5E9", "#E0F2FE", fade * 0.95);
        }
        break;
      }

      case "shin_dongbin": {
        if (p < 0.22) {
          drawWindupGlint(ctx, 18, -5, "#818CF8", p / 0.22);
        } else if (p < 0.76) {
          const u = Math.min(1, (p - 0.22) / 0.42);
          const fade = p > 0.55 ? 1 - (p - 0.55) / 0.21 : 1;
          const cur = dir * (-1.32 + 2.64 * u);
          drawTaperedSlashSmear(ctx, 12, 0, 31 * mult, dir * -1.32, cur, 8.5, "#6366F1", "#E0E7FF", fade * 0.92);
          // 2 thin lightning zigzags along arc edge
          ctx.save();
          ctx.globalAlpha *= fade;
          ctx.strokeStyle = "#FFFFFF";
          ctx.lineWidth = 1.6;
          const aMid = dir * (-0.3 + u * 0.8);
          const bx = 12 + Math.cos(aMid) * 32 * mult;
          const by = Math.sin(aMid) * 32 * mult;
          ctx.beginPath();
          ctx.moveTo(bx - 4, by - 5);
          ctx.lineTo(bx + 3, by - 1);
          ctx.lineTo(bx - 2, by + 3);
          ctx.lineTo(bx + 5, by + 6);
          ctx.stroke();
          ctx.restore();
        }
        break;
      }

      case "kim_hajin": {
        const bMult = isBerserk ? mult * 1.16 : mult;
        if (p < 0.22) {
          drawWindupGlint(ctx, 16, -8, isBerserk ? "#FB7185" : "#F43F5E", p / 0.22);
        } else if (p < 0.78) {
          const u = Math.min(1, (p - 0.22) / 0.40);
          const fade = p > 0.56 ? 1 - (p - 0.56) / 0.22 : 1;
          const cur = dir * (-1.40 + 2.80 * u);
          drawTaperedSlashSmear(
            ctx, 12, 0, 32 * bMult, dir * -1.40, cur,
            isBerserk ? 11 : 8.5, "#F43F5E", isBerserk ? "#FEF08A" : "#FFE4E6", fade * 0.94
          );
        }
        break;
      }

      case "kim_hyunseung": {
        if (p < 0.22) {
          drawWindupGlint(ctx, 18, 2, "#FB923C", p / 0.22);
        } else if (p < 0.70) {
          const u = Math.sin(Math.min(1, (p - 0.22) / 0.48) * Math.PI);
          const x0 = 18;
          const len = (24 + u * 16) * mult;
          ctx.save();
          ctx.globalAlpha *= Math.min(1, u * 1.25);
          // Tapered forward flame thrust lance cone (strictly in front of body!)
          ctx.beginPath();
          ctx.moveTo(x0, -5);
          ctx.lineTo(x0 + len, 0);
          ctx.lineTo(x0, 5);
          ctx.closePath();
          ctx.fillStyle = "#EF4444";
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(x0 + 3, -2.5);
          ctx.lineTo(x0 + len - 2, 0);
          ctx.lineTo(x0 + 3, 2.5);
          ctx.closePath();
          ctx.fillStyle = "#FEF08A";
          ctx.fill();
          // 3 sharp speed streaks
          ctx.fillStyle = "#FED7AA";
          ctx.fillRect(x0 + 4, -8, len * 0.55, 1.5);
          ctx.fillRect(x0 + 6, 6.5, len * 0.55, 1.5);
          ctx.restore();
        }
        break;
      }

      case "kim_gyua": {
        if (p < 0.28) {
          const u = p / 0.28;
          drawWindupGlint(ctx, 24, 0, "#34D399", u);
          ctx.save();
          ctx.globalAlpha *= 0.8;
          ctx.fillStyle = "#A7F3D0";
          ctx.fillRect(22, -0.8, 12 * u, 1.6);
          ctx.restore();
        } else if (p < 0.64) {
          const u = (p - 0.28) / 0.36;
          const fade = 1 - u;
          ctx.save();
          ctx.globalAlpha *= fade;
          // Crisp emerald release wind-ring + 3 fletching speed lines forward
          ctx.strokeStyle = "#34D399";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.ellipse(25 + u * 8, 0, 4, 10 + u * 4, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = "#ECFDF5";
          ctx.fillRect(24 + u * 8, -4.5, 12, 1.5);
          ctx.fillRect(26 + u * 10, -0.8, 16, 1.6);
          ctx.fillRect(24 + u * 8, 3, 12, 1.5);
          ctx.restore();
        }
        break;
      }

      case "kim_junhyuk": {
        const py = isUlt ? -4 : dir * 6;
        if (p < 0.20) {
          drawWindupGlint(ctx, 18, py, "#4ADE80", p / 0.20);
        } else if (p < 0.68) {
          const u = Math.sin(Math.min(1, (p - 0.20) / 0.48) * Math.PI);
          const x0 = 18;
          const len = (18 + u * 12) * mult;
          ctx.save();
          ctx.globalAlpha *= Math.min(1, u * 1.3);
          ctx.beginPath();
          ctx.moveTo(x0, py - 5);
          ctx.lineTo(x0 + len, py);
          ctx.lineTo(x0, py + 5);
          ctx.closePath();
          ctx.fillStyle = "#22C55E";
          ctx.fill();
          ctx.strokeStyle = "#DCFCE7";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.ellipse(x0 + len * 0.7, py, 3.5, 8, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        break;
      }

      case "kwon_dokyung": {
        if (p < 0.22) {
          drawWindupGlint(ctx, 18, 0, "#A3E635", p / 0.22);
        } else if (p < 0.72) {
          const u = Math.sin(Math.min(1, (p - 0.22) / 0.50) * Math.PI);
          ctx.save();
          ctx.globalAlpha *= u;
          // Forward lime crystal shard burst + shock streaks
          ctx.beginPath();
          ctx.moveTo(20, -4);
          ctx.lineTo(42 * mult, 0);
          ctx.lineTo(20, 4);
          ctx.closePath();
          ctx.fillStyle = "#84CC16";
          ctx.fill();
          ctx.fillStyle = "#ECFCCB";
          ctx.fillRect(22, -1.2, 14 * mult, 2.4);
          ctx.restore();
        }
        break;
      }

      case "jang_kijun": {
        if (p < 0.22) {
          drawWindupGlint(ctx, 18, 0, "#FACC15", p / 0.22);
        } else if (p < 0.72) {
          const u = Math.min(1, (p - 0.22) / 0.44);
          const fade = p > 0.52 ? 1 - (p - 0.52) / 0.20 : 1;
          drawTaperedSlashSmear(ctx, 12, 0, 28 * mult, dir * -1.1, dir * (-1.1 + 2.2 * u), 7, "#F59E0B", "#FEF08A", fade * 0.9);
        }
        break;
      }

      case "lee_hyena": {
        if (p < 0.24) {
          drawWindupGlint(ctx, 18, -2, "#FB7185", p / 0.24);
        } else if (p < 0.78) {
          const u = Math.sin(Math.min(1, (p - 0.24) / 0.54) * Math.PI);
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = u * 0.85;
          ctx.strokeStyle = "#F43F5E";
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.arc(20, -2, 10 * mult, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = "#FFE4E6";
          ctx.beginPath();
          ctx.arc(20 + Math.cos(p * 14) * 6, -2 + Math.sin(p * 14) * 6, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        break;
      }

      case "jeong_siwoo": {
        // Basic attack disabled; dramatic core ignition overlay when channeling self-destruct
        if (bombCoreGlow > 0) {
          const u = Math.min(1, bombCoreGlow);
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = 0.75 * u;
          const rg = ctx.createRadialGradient(0, -4, 2, 0, -4, 24 * mult);
          rg.addColorStop(0, "#FEF08A");
          rg.addColorStop(0.5, "#F97316");
          rg.addColorStop(1, "rgba(239,68,68,0)");
          ctx.fillStyle = rg;
          ctx.beginPath();
          ctx.arc(0, -4, 24 * mult, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        break;
      }

      case "jeon_hyunjun": {
        if (p < 0.20) {
          drawWindupGlint(ctx, 16, 4, "#38BDF8", p / 0.20);
        } else if (p < 0.76) {
          const u = Math.min(1, (p - 0.20) / 0.44);
          const fade = p > 0.56 ? 1 - (p - 0.56) / 0.20 : 1;
          drawTaperedSlashSmear(ctx, 10, 2, 32 * mult, dir * 1.15, dir * (1.15 - 2.35 * u), 8.5, "#0284C7", "#E0F2FE", fade * 0.95);
        }
        break;
      }

      default: {
        // Choi Yul kinetic prism star burst forward
        const u = Math.sin(p * Math.PI);
        drawWindupGlint(ctx, 20, -2, "#C084FC", u);
        break;
      }
    }

    ctx.restore();
  }

  // ===========================================================================
  // 1. GUARDIAN TALES-GRADE CHARACTER & GIRAFFE SPRITE RENDERER
  // ===========================================================================
  function drawCustomNewCharPixel(ctx, char, ox, oy, scale, dir, step, tick, opts) {
    const id = char.id;
    const isMoving = !!opts.moving;
    const walkBob = isMoving ? Math.round(Math.sin((opts.runPhase || tick * 0.25)) * 2.5) : Math.round(Math.sin(tick * 0.08) * 1);
    const fitBox = !!opts.fitBox;
    const cx = fitBox ? ox + (opts.boxW || 80) * 0.5 : ox + 24 * scale;
    const cy = fitBox ? oy + (opts.boxH || 80) * 0.62 : oy + 32 * scale;
    const s = fitBox ? Math.min((opts.boxW || 80), (opts.boxH || 80)) / 48 : scale * 1.15;
    const flip = (dir === "left" || (dir !== "right" && opts.lastFlipX)) ? -1 : 1;

    ctx.save();
    ctx.translate(Math.round(cx), Math.round(cy + walkBob * s * 0.6));
    ctx.scale(flip * s, s);

    if (id === "jeong_haejun") {
      // 정해준: 큰 덩치 + 로열 블루(#2563EB) + 긴 창
      ctx.fillStyle = "rgba(15,23,42,0.4)"; ctx.fillRect(-14, 12, 28, 6);
      // Legs
      ctx.fillStyle = "#1E293B"; ctx.fillRect(-10, 4, 8, 11); ctx.fillRect(2, 4, 8, 11);
      // Broad torso
      ctx.fillStyle = "#2563EB"; ctx.fillRect(-13, -12, 26, 18);
      ctx.fillStyle = "#1D4ED8"; ctx.fillRect(-13, -12, 26, 4);
      ctx.fillStyle = "#93C5FD"; ctx.fillRect(-4, -10, 8, 14); // armor stripe
      // Shoulders / Arms
      ctx.fillStyle = "#1E40AF"; ctx.fillRect(-17, -11, 5, 13); ctx.fillRect(12, -11, 5, 13);
      ctx.fillStyle = "#FDBA74"; ctx.fillRect(-17, 1, 5, 4); ctx.fillRect(12, 1, 5, 4);
      // Head
      ctx.fillStyle = "#FED7AA"; ctx.fillRect(-8, -24, 16, 12);
      ctx.fillStyle = "#0F172A"; ctx.fillRect(-9, -27, 18, 6); ctx.fillRect(-9, -23, 3, 5); // hair
      ctx.fillStyle = "#0F172A"; ctx.fillRect(-4, -19, 2, 3); ctx.fillRect(3, -19, 2, 3);  // eyes
      // Spear held on right
      const swing = (opts.atkAnim > 0) ? Math.sin((opts.atkAnim / (opts.atkMaxAnim || 18)) * Math.PI) * 0.9 : 0;
      ctx.save();
      ctx.translate(14, -4);
      ctx.rotate(-0.25 + swing);
      ctx.fillStyle = "#78350F"; ctx.fillRect(-2, -24, 3, 38); // shaft
      ctx.fillStyle = "#E2E8F0"; ctx.fillRect(-4, -33, 7, 10); // blade
      ctx.fillStyle = "#60A5FA"; ctx.fillRect(-2, -31, 3, 7);
      ctx.restore();
    } else if (id === "kwon_seokjun") {
      // 권석준: 통통한 체형 + 경질 앰버(#D97706) + 경질화된 주먹
      ctx.fillStyle = "rgba(15,23,42,0.38)"; ctx.fillRect(-13, 12, 26, 5);
      ctx.fillStyle = "#334155"; ctx.fillRect(-9, 4, 7, 10); ctx.fillRect(2, 4, 7, 10);
      // Chubby torso
      ctx.fillStyle = "#D97706"; ctx.fillRect(-12, -11, 24, 17);
      ctx.fillStyle = "#B45309"; ctx.fillRect(-12, 2, 24, 4);
      ctx.fillStyle = "#FEF3C7"; ctx.fillRect(-5, -9, 10, 11); // inner tee
      // Hardened stone fists
      ctx.fillStyle = "#78716C"; ctx.fillRect(-17, -7, 6, 13); ctx.fillRect(11, -7, 6, 13);
      ctx.fillStyle = "#A8A29E"; ctx.fillRect(-18, 0, 7, 7); ctx.fillRect(11, 0, 7, 7);
      ctx.fillStyle = "#F59E0B"; ctx.fillRect(-16, 2, 3, 2); ctx.fillRect(13, 2, 3, 2);
      // Head
      ctx.fillStyle = "#FED7AA"; ctx.fillRect(-8, -23, 16, 12);
      ctx.fillStyle = "#292524"; ctx.fillRect(-9, -26, 18, 5); ctx.fillRect(-9, -22, 3, 4);
      ctx.fillStyle = "#0F172A"; ctx.fillRect(-4, -18, 2, 3); ctx.fillRect(3, -18, 2, 3);
    } else if (id === "kim_gaon") {
      // 김가온: 날렵한 딜러 + 안경 + 마스크 + 사이버 시안(#06B6D4) + 권총
      ctx.fillStyle = "rgba(15,23,42,0.36)"; ctx.fillRect(-10, 12, 20, 4);
      ctx.fillStyle = "#0F172A"; ctx.fillRect(-7, 4, 5, 10); ctx.fillRect(2, 4, 5, 10);
      // Slim jacket
      ctx.fillStyle = "#0F172A"; ctx.fillRect(-9, -11, 18, 16);
      ctx.fillStyle = "#06B6D4"; ctx.fillRect(-9, -11, 4, 15); ctx.fillRect(5, -11, 4, 15);
      ctx.fillStyle = "#E2E8F0"; ctx.fillRect(-3, -9, 6, 12);
      // Arms + Pistol
      ctx.fillStyle = "#1E293B"; ctx.fillRect(-12, -9, 4, 11); ctx.fillRect(8, -9, 4, 11);
      ctx.fillStyle = "#38BDF8"; ctx.fillRect(11, -4, 9, 4); ctx.fillRect(11, -1, 3, 4); // pistol
      // Head + Glasses + Mask
      ctx.fillStyle = "#FED7AA"; ctx.fillRect(-7, -23, 14, 12);
      ctx.fillStyle = "#0F172A"; ctx.fillRect(-8, -26, 16, 6); // hair
      // Glasses
      ctx.fillStyle = "#38BDF8"; ctx.fillRect(-6, -19, 5, 4); ctx.fillRect(1, -19, 5, 4);
      ctx.fillStyle = "#0F172A"; ctx.fillRect(-5, -18, 3, 2); ctx.fillRect(2, -18, 3, 2);
      ctx.fillStyle = "#E2E8F0"; ctx.fillRect(-1, -18, 2, 1); // bridge
      // Mask covering lower face
      ctx.fillStyle = "#F8FAFC"; ctx.fillRect(-6, -15, 12, 4);
      ctx.fillStyle = "#94A3B8"; ctx.fillRect(-5, -14, 10, 1);
    }
    ctx.restore();
  }

  function drawCustomNewMonsterPixel(ctx, m, tick) {
    const kind = m.kind;
    const phase = typeof m.animPhase === "number" ? m.animPhase : (tick * 0.16 + (m.phase || 0));
    const flip = ((m.vx || 0) < -0.15) ? -1 : 1;
    const hop = (kind === "orangutan" && (m.leapTimer > 0 || Math.sin(phase) > 0.4))
      ? Math.round(Math.abs(Math.sin(phase)) * (m.leapTimer > 0 ? 22 : 9))
      : (kind === "lion" ? Math.round(Math.abs(Math.sin(phase * 1.3)) * 5) : 0);

    ctx.save();
    ctx.translate(Math.round(m.x), Math.round(m.y));
    // Shadow
    ctx.fillStyle = "rgba(15,23,42,0.42)";
    ctx.beginPath(); ctx.ellipse(0, 14, kind === "spider" ? 16 : 21, 7, 0, 0, Math.PI * 2); ctx.fill();

    ctx.translate(0, -hop);
    ctx.scale(flip, 1);
    if (m.hit > 0) ctx.filter = "brightness(1.8)";

    if (kind === "orangutan") {
      // 아크로바틱 오랑우탄: 긴 주황갈색 팔 + 역동적 도약
      const armSwing = Math.round(Math.sin(phase * 1.4) * 8);
      // Long acrobatic arms
      ctx.fillStyle = "#C2410C";
      ctx.fillRect(-24, -10 + armSwing, 10, 26);
      ctx.fillRect(14, -10 - armSwing, 10, 26);
      ctx.fillStyle = "#7C2D12";
      ctx.fillRect(-25, 12 + armSwing, 11, 7); ctx.fillRect(14, 12 - armSwing, 11, 7);
      // Body
      ctx.fillStyle = "#EA580C"; ctx.fillRect(-14, -14, 28, 24);
      ctx.fillStyle = "#9A3412"; ctx.fillRect(-10, -8, 20, 14);
      // Legs
      ctx.fillStyle = "#9A3412"; ctx.fillRect(-11, 8, 8, 9); ctx.fillRect(3, 8, 8, 9);
      // Head + cheek pads
      ctx.fillStyle = "#EA580C"; ctx.fillRect(-12, -26, 24, 15);
      ctx.fillStyle = "#FDBA74"; ctx.fillRect(-7, -23, 14, 10);
      ctx.fillStyle = "#FEF08A"; ctx.fillRect(-5, -21, 3, 3); ctx.fillRect(2, -21, 3, 3); // glowing eyes
      ctx.fillStyle = "#431407"; ctx.fillRect(-4, -16, 8, 2);
    } else if (kind === "lion") {
      // 갈기 사자 마물: 풍성한 붉은갈기 + 돌진형 몸체
      const runOff = Math.round(Math.sin(phase * 2) * 4);
      ctx.fillStyle = "#D97706"; ctx.fillRect(-18, -8, 32, 18); // torso
      ctx.fillStyle = "#F59E0B"; ctx.fillRect(-15, -5, 24, 10);
      // Legs
      ctx.fillStyle = "#B45309";
      ctx.fillRect(-16 + runOff, 8, 7, 10); ctx.fillRect(-5 - runOff, 8, 7, 10);
      ctx.fillRect(6 + runOff, 8, 7, 10);
      // Tail
      ctx.fillStyle = "#B45309"; ctx.fillRect(-24, -10, 7, 4); ctx.fillStyle = "#7C2D12"; ctx.fillRect(-27, -12, 5, 5);
      // Mane + Head
      ctx.fillStyle = "#9A3412"; ctx.fillRect(4, -22, 22, 22);
      ctx.fillStyle = "#B45309"; ctx.fillRect(6, -20, 18, 18);
      ctx.fillStyle = "#F59E0B"; ctx.fillRect(9, -16, 13, 12);
      ctx.fillStyle = "#EF4444"; ctx.fillRect(11, -14, 3, 3); ctx.fillRect(17, -14, 3, 3); // fierce eyes
      ctx.fillStyle = "#FEF3C7"; ctx.fillRect(12, -7, 2, 3); ctx.fillRect(17, -7, 2, 3); // fangs
    } else if (kind === "spider") {
      // 독거미 마물: 8개 다리 + 보라/형광독 복부
      const legWig = Math.round(Math.sin(phase * 2.4) * 3);
      ctx.fillStyle = "#1E1B4B";
      for (let k = -1; k <= 1; k++) {
        ctx.fillRect(-22, -4 + k * 6 + (k % 2 ? legWig : -legWig), 12, 3);
        ctx.fillRect(10, -4 + k * 6 - (k % 2 ? legWig : -legWig), 12, 3);
      }
      ctx.fillStyle = "#312E81"; ctx.fillRect(-12, -10, 24, 18); // abdomen
      ctx.fillStyle = "#A855F7"; ctx.fillRect(-8, -7, 16, 10);
      ctx.fillStyle = "#4ADE80"; ctx.fillRect(-4, -4, 8, 4);     // venom hourglass
      ctx.fillStyle = "#0F172A"; ctx.fillRect(-8, 4, 16, 9);     // head
      ctx.fillStyle = "#EF4444";
      ctx.fillRect(-6, 7, 3, 3); ctx.fillRect(-1, 6, 3, 3); ctx.fillRect(4, 7, 3, 3); // multi eyes
    }
    ctx.restore();
  }

  function drawCharHiRes(ctx, char, ox, oy, scale, dir, step, tick, opts) {
    if (char && (char.id === "jeong_haejun" || char.id === "kwon_seokjun" || char.id === "kim_gaon")) {
      drawCustomNewCharPixel(ctx, char, ox, oy, scale, dir, step, tick, opts || {});
      return;
    }
    opts = opts || {};
    dir = dir || "down";
    step = step === undefined ? 1 : step;
    tick = tick || 0;
    scale = scale || 1;

    const isGiraffe = !!opts.giraffe;
    const isBerserk = !!opts.berserk;
    const isDashing = !!opts.dashing;
    const id = (char && char.id) || "choi_yul";
    const key = isGiraffe ? "giraffe" : id;
    const img = getSheet(key);
    const sw = isGiraffe ? 128 : 96;
    const sh = isGiraffe ? 120 : 88;

    // Select-screen fitBox mode (aspect-preserved 80x80 card / live demoCycle showcase)
    if (opts.fitBox) {
      const box = opts.fitBox;
      const fitW = box;
      const fitH = Math.round(box * (sh / sw));
      let col = F_IDLE;
      let ax = ox + box * 0.5;
      let ay = oy + box - 4;
      let hopY = 0;
      let atkP = -1;

      if (opts.demoCycle) {
        const cyc = tick % 192;
        if (cyc < 44) {
          col = F_IDLE;
        } else if (cyc < 116) {
          const phase = (cyc - 44) * 0.28;
          const beat = ((Math.floor((phase / Math.PI) * 2) % 4) + 4) % 4;
          col = [F_RUNA, F_RUNAIR, F_RUNB, F_RUNAIR][beat];
          if (col === F_RUNAIR) hopY = -2.5;
        } else if (cyc < 134) {
          const u = (cyc - 116) / 18;
          col = F_WINDUP;
          ax -= 3 * u;
          atkP = u * 0.24;
        } else if (cyc < 156) {
          const u = (cyc - 134) / 22;
          col = F_STRIKE;
          ax += 5 * Math.sin(Math.min(1, u * 1.4) * Math.PI * 0.5);
          atkP = 0.24 + u * 0.42;
        } else if (cyc < 176) {
          const u = (cyc - 156) / 20;
          col = F_FOLLOW;
          ax += 3 * (1 - u);
        } else {
          const u = (cyc - 176) / 16;
          col = F_DASH;
          hopY = -2;
          ax += 4 * Math.sin(u * Math.PI);
        }
        drawEllipseShadow(ctx, ax, ay + 1, box * 0.22, box * 0.06, "rgba(15, 23, 42, 0.45)");
      } else {
        col = opts.atkAnim > 0 ? F_STRIKE : opts.moving ? F_RUNA : F_IDLE;
      }

      if (img) {
        const realCol = clampCol(img, sw, col);
        drawCellFootAnchored(
          ctx, img, realCol * sw, 0, sw, sh,
          ax, ay + hopY, fitW, fitH, false, 0, 1, 1, 1, 4
        );
      } else {
        ctx.fillStyle = (char && char.accent) || "#38bdf8";
        ctx.fillRect(ox + box * 0.25, oy + box * 0.15, box * 0.5, box * 0.7);
      }

      if (opts.demoCycle && atkP >= 0.24 && atkP < 0.68) {
        const previewGlow = (opts.atkCharId || id) === "jeong_siwoo"
          ? Math.sin(Math.min(1, (atkP - 0.24) / 0.44) * Math.PI) * 0.85
          : 0;
        drawAttackMotionOverlay(ctx, opts.atkCharId || id, ax, ay - fitH * 0.36 + hopY, box / 80, 0, atkP, Math.floor(tick / 192) % 2, false, false, false, previewGlow);
      }
      return;
    }

    // World anchor: preserves exact caller footprint (ox = x - 24*sc, oy = y - oyOff*sc)
    const footX = ox + 24 * scale;
    const footY = oy + 52 * scale;
    const dh = (isGiraffe ? 74 : 62 * (isBerserk ? 1.07 : 1)) * scale;
    const dw = dh * (sw / sh);
    const bottomOff = 2.5 * scale;

    let flip = dir === "left" ? true : dir === "right" ? false : !!opts.lastFlipX;
    let col = F_IDLE;
    let hopY = 0;
    let lungeX = 0;
    let lungeY = 0;

    const motionId = opts.atkCharId || id;
    const isAttacking = !!(opts.atkAnim && opts.atkAnim > 0);
    const maxA = opts.atkMaxAnim || 18;
    const p = isAttacking ? Math.max(0, Math.min(1, 1 - opts.atkAnim / maxA)) : 0;
    const atkAng = typeof opts.atkAng === "number" ? opts.atkAng : (flip ? Math.PI : 0);

    if (isAttacking) {
      const cosA = Math.cos(atkAng);
      const sinA = Math.sin(atkAng);
      if (Math.abs(cosA) > 0.2) flip = cosA < 0;
      const isUlt = !!opts.atkIsUlt;

      if (p < 0.24) {
        const u = p / 0.24;
        const pull = (isUlt ? 6.5 : 4.0) * u * scale;
        col = F_WINDUP;
        lungeX = -cosA * pull;
        lungeY = -sinA * pull * 0.65;
      } else if (p < 0.62) {
        const u = (p - 0.24) / 0.38;
        const ease = Math.sin(Math.min(1, u * 1.45) * Math.PI * 0.5);
        const reach = (isUlt ? 14 : 10) * ease * scale;
        col = F_STRIKE;
        lungeX = cosA * reach;
        lungeY = sinA * reach * 0.65;
        if (isUlt && (motionId === "kim_eunchan" || isGiraffe)) {
          hopY = -(isGiraffe ? 16 : 18) * Math.sin(u * Math.PI) * scale;
        }
      } else {
        const u = (p - 0.62) / 0.38;
        const fade = 1 - u;
        col = F_FOLLOW;
        lungeX = cosA * 5 * fade * scale;
        lungeY = sinA * 3.5 * fade * scale;
      }
    } else if (isDashing) {
      col = F_DASH;
      hopY = -2 * scale;
    } else if (opts.moving || step !== 1) {
      const phase = typeof opts.runPhase === "number" ? opts.runPhase : (tick * 0.24);
      const beat = ((Math.floor((phase / Math.PI) * 2) % 4) + 4) % 4;
      col = [F_RUNA, F_RUNAIR, F_RUNB, F_RUNAIR][beat];
      if (col === F_RUNAIR) hopY = (isGiraffe ? -5 : -2.5) * scale;
    } else {
      col = F_IDLE;
    }

    if (opts.hitFlash && opts.hitFlash > 0) {
      lungeX += (tick % 2 === 0 ? 1 : -1) * 2 * scale;
    }

    const realCol = clampCol(img, sw, col);

    // Afterimage silhouette mode (dash / dodge trail)
    if (opts.tint) {
      const tintHex = opts.tint === "cyan" ? "#22D3EE" : opts.tint === "gold" ? "#FACC15" : opts.tint;
      if (img) {
        drawTintedCellFootAnchored(
          ctx, img, realCol * sw, 0, sw, sh,
          footX + lungeX, footY + hopY + lungeY, dw, dh,
          tintHex, opts.alpha != null ? opts.alpha : 0.58,
          flip, 0, 1, 1, bottomOff
        );
      }
      return;
    }

    ctx.save();
    const shScale = Math.max(0.65, 1 - Math.max(0, -hopY) / (26 * scale));
    drawEllipseShadow(
      ctx,
      footX + lungeX * 0.7,
      footY + lungeY * 0.7,
      (isGiraffe ? 20 : 14.5) * scale * shScale,
      (isGiraffe ? 6 : 4.5) * scale * shScale,
      "rgba(18, 14, 30, 0.40)"
    );

    if (isBerserk) {
      for (let i = 0; i < 6; i++) {
        const fx = footX - 14 * scale + i * 5.6 * scale + Math.sin(tick * 0.22 + i) * 2.5;
        const fy = footY - 8 * scale - ((Math.floor(tick * 1.4 + i * 11)) % Math.round(35 * scale));
        ctx.fillStyle = i % 2 === 0 ? "#FB7185" : "#F43F5E";
        ctx.fillRect(fx, fy, 3, 4.5);
        ctx.fillStyle = "#FEF08A";
        ctx.fillRect(fx + 0.8, fy + 1.2, 1.4, 1.8);
      }
    }

    const ax = footX + lungeX;
    const ay = footY + hopY + lungeY;

    if (img) {
      drawCellFootAnchored(
        ctx, img, realCol * sw, 0, sw, sh,
        ax, ay, dw, dh, flip, 0, 1, 1,
        opts.alpha != null ? opts.alpha : 1, bottomOff
      );
      if (opts.hitFlash && opts.hitFlash > 0) {
        drawTintedCellFootAnchored(
          ctx, img, realCol * sw, 0, sw, sh,
          ax, ay, dw, dh, "#FFFFFF", Math.min(0.85, opts.hitFlash * 0.14),
          flip, 0, 1, 1, bottomOff
        );
      } else if (isBerserk && (tick % 10 < 4)) {
        drawTintedCellFootAnchored(
          ctx, img, realCol * sw, 0, sw, sh,
          ax, ay, dw, dh, "#FB7185", 0.22,
          flip, 0, 1, 1, bottomOff
        );
      }
    } else {
      ctx.fillStyle = (char && char.accent) || "#38BDF8";
      ctx.fillRect(ax - 9 * scale, ay - 32 * scale, 18 * scale, 32 * scale);
    }

    // Crisp weapon smear overlay strictly during active strike window so drawn WindUp/Follow stay clear
    if (isAttacking && p >= 0.24 && p < 0.68) {
      drawAttackMotionOverlay(
        ctx, motionId, ax, ay - dh * 0.36, scale * 0.82,
        atkAng, p, opts.atkCombo || 0, !!opts.atkIsUlt, isGiraffe, isBerserk, opts.bombCoreGlow || 0
      );
    }
    if (isAttacking && id === "choi_yul" && motionId !== "choi_yul" && p < 0.45) {
      ctx.fillStyle = "#E879F9";
      ctx.fillRect(ax - 3, ay - dh * 0.42 - 7, 6, 14);
      ctx.fillRect(ax - 7, ay - dh * 0.42 - 3, 14, 6);
    }

    // Stun circling stars above character head
    if (opts.stunTimer && opts.stunTimer > 0) {
      const sy = ay - dh * 0.88;
      for (let i = 0; i < 3; i++) {
        const a = tick * 0.22 + i * 2.09;
        const sx = ax + Math.cos(a) * 13 * scale;
        const ssy = sy + Math.sin(a) * 3.8 * scale;
        ctx.fillStyle = "#FACC15";
        ctx.fillRect(sx - 2.5, ssy - 0.8, 5, 1.6);
        ctx.fillRect(sx - 0.8, ssy - 2.5, 1.6, 5);
      }
    }

    ctx.restore();
  }

  // ===========================================================================
  // 2. GUARDIAN TALES-GRADE MONSTER & LOBSTER RAID BOSS RENDERER
  // ===========================================================================
  const MONSTER_META = {
    slime: { sw: 68,  sh: 68,  dw: 62,  dh: 62,  spd: 8, shRx: 18, shRy: 5,  footOff: 16 },
    wolf:  { sw: 96,  sh: 80,  dw: 90,  dh: 75,  spd: 6, shRx: 25, shRy: 6,  footOff: 18 },
    golem: { sw: 108, sh: 104, dw: 100, dh: 96,  spd: 9, shRx: 29, shRy: 8,  footOff: 22 },
    boss:  { sw: 168, sh: 148, dw: 168, dh: 148, spd: 8, shRx: 50, shRy: 12, footOff: 32 },
    orangutan: { sw: 96, sh: 88, drawW: 66, drawH: 60, footOff: 16, shadowR: 22 },
    lion:      { sw: 96, sh: 88, drawW: 70, drawH: 62, footOff: 16, shadowR: 24 },
    spider:    { sw: 96, sh: 88, drawW: 54, drawH: 48, footOff: 13, shadowR: 18 }
  };

  function drawMonsterAttackOverlay(ctx, m, ax, ay, p) {
    if (p < 0.25 || p > 0.72) return;
    const u = Math.min(1, (p - 0.25) / 0.40);
    const fade = p > 0.56 ? 1 - (p - 0.56) / 0.16 : 1;
    const ang = typeof m.atkAng === "number" ? m.atkAng : (m.lastFlipX ? Math.PI : 0);
    ctx.save();
    ctx.translate(ax, ay - (m.kind === "boss" ? 38 : m.kind === "golem" ? 28 : 16));
    ctx.rotate(ang);
    ctx.globalAlpha *= fade;
    if (m.kind === "wolf") {
      for (const yOff of [-8, 0, 8]) {
        const len = 16 + u * 16 - Math.abs(yOff) * 0.4;
        ctx.beginPath();
        ctx.moveTo(18, yOff - 1.8);
        ctx.lineTo(18 + len, yOff + yOff * 0.15);
        ctx.lineTo(18, yOff + 1.8);
        ctx.closePath();
        ctx.fillStyle = "#EF4444";
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(20, yOff - 0.8);
        ctx.lineTo(18 + len * 0.88, yOff + yOff * 0.12);
        ctx.lineTo(20, yOff + 0.8);
        ctx.closePath();
        ctx.fillStyle = "#FEE2E2";
        ctx.fill();
      }
    } else if (m.kind === "golem") {
      drawTaperedSlashSmear(ctx, 20, 0, 34, -1.15, -1.15 + u * 2.30, 8.5, "#22C55E", "#DCFCE7", 0.92);
      ctx.fillStyle = "#86EFAC";
      ctx.fillRect(26 + u * 14, -10, 3, 3);
      ctx.fillRect(32 + u * 16, 2, 3.5, 3.5);
      ctx.fillRect(24 + u * 12, 9, 3, 3);
    } else if (m.kind === "boss") {
      drawTaperedSlashSmear(ctx, 26, 0, 56, -1.25, -1.25 + u * 2.50, 12, "#F97316", "#FEF08A", 0.94);
    } else {
      const pts = [
        [16 + u * 14, -7, 4],
        [20 + u * 18, -2, 5],
        [19 + u * 16, 4, 4.5],
        [15 + u * 12, 8, 3.5]
      ];
      for (const [dx, dy, sz] of pts) {
        ctx.fillStyle = "rgba(103, 232, 249, 0.82)";
        ctx.fillRect(dx, dy - sz * 0.5, sz, sz);
        ctx.fillStyle = "#ECFEFF";
        ctx.fillRect(dx + 1, dy - sz * 0.3, 1.5, 1.5);
      }
    }
    ctx.restore();
  }

  function drawMonsterHiRes(ctx, m, tick) {
    if (m && (m.kind === "orangutan" || m.kind === "lion" || m.kind === "spider")) {
      drawCustomNewMonsterPixel(ctx, m, tick || 0);
      return;
    }
    tick = tick || 0;
    const meta = MONSTER_META[m.kind] || MONSTER_META.slime;
    const img = getSheet(m.kind);
    const flipX = typeof m.lastFlipX === "boolean" ? m.lastFlipX : ((m.vx || 0) < -0.15);
    const phase = typeof m.animPhase === "number" ? m.animPhase : ((tick * 0.14) + (m.phase || 0));
    const beat = ((Math.floor((phase / Math.PI) * 2) % 4) + 4) % 4;

    const footX = m.x;
    const footY = m.y + meta.footOff;
    const bottomOff = 3;

    let col = F_IDLE;
    let hopY = 0;
    let lungeX = 0;
    let lungeY = 0;
    let rageTint = 0;

    if (m.stun > 0) {
      col = F_IDLE;
    } else if (m.kind === "boss" && m.slamProg && m.slamProg > 0) {
      const sp = Math.max(0, Math.min(1, m.slamProg));
      col = F_WINDUP;
      hopY = -16 * sp;
      lungeX = Math.sin(tick * 1.4) * 3 * sp;
      rageTint = 0.10 + sp * 0.20;
    } else if (m.kind === "boss" && m.slamImpactTimer && m.slamImpactTimer > 0) {
      col = m.slamImpactTimer > 7 ? F_STRIKE : F_FOLLOW;
    } else if (m.atkAnimTimer && m.atkAnimTimer > 0) {
      const maxA = m.atkAnimMax || 18;
      const p = 1 - m.atkAnimTimer / maxA;
      const a = typeof m.atkAng === "number" ? m.atkAng : (flipX ? Math.PI : 0);
      if (p < 0.26) {
        const u = p / 0.26;
        col = F_WINDUP;
        lungeX = -Math.cos(a) * 6 * u;
        lungeY = -Math.sin(a) * 4 * u;
      } else if (p < 0.66) {
        const u = (p - 0.26) / 0.40;
        const ease = Math.sin(Math.min(1, u * 1.4) * Math.PI * 0.5);
        col = F_STRIKE;
        lungeX = Math.cos(a) * 13 * ease;
        lungeY = Math.sin(a) * 8 * ease;
      } else {
        const u = (p - 0.66) / 0.34;
        const fade = 1 - u;
        col = F_FOLLOW;
        lungeX = Math.cos(a) * 5 * fade;
        lungeY = Math.sin(a) * 3.5 * fade;
      }
    } else {
      col = [F_RUNA, F_RUNAIR, F_RUNB, F_IDLE][beat];
      if (col === F_RUNAIR) {
        hopY = m.kind === "slime" ? -10 : m.kind === "wolf" ? -6 : -2;
      }
    }

    if (m.hit > 0 && !(m.kind === "boss" && m.slamProg > 0)) {
      col = F_DASH;
      lungeX += (tick % 2 === 0 ? 1 : -1) * 2;
    }

    const realCol = clampCol(img, meta.sw, col);
    const ax = footX + lungeX;
    const ay = footY + hopY + lungeY;
    const shScale = Math.max(0.60, 1 - Math.max(0, -hopY) / 26);

    ctx.save();
    drawEllipseShadow(
      ctx,
      footX + lungeX * 0.7,
      footY + lungeY * 0.7,
      meta.shRx * shScale,
      meta.shRy * shScale,
      "rgba(18, 14, 30, 0.42)"
    );

    if (img) {
      drawCellFootAnchored(
        ctx, img, realCol * meta.sw, 0, meta.sw, meta.sh,
        ax, ay, meta.dw, meta.dh, flipX, 0, 1, 1, 1, bottomOff
      );
      if (m.hit > 0) {
        drawTintedCellFootAnchored(
          ctx, img, realCol * meta.sw, 0, meta.sw, meta.sh,
          ax, ay, meta.dw, meta.dh, "#FFFFFF", 0.82, flipX, 0, 1, 1, bottomOff
        );
      } else if (rageTint > 0) {
        drawTintedCellFootAnchored(
          ctx, img, realCol * meta.sw, 0, meta.sw, meta.sh,
          ax, ay, meta.dw, meta.dh, "#FB923C", rageTint, flipX, 0, 1, 1, bottomOff
        );
      } else if (m.slow > 0) {
        drawTintedCellFootAnchored(
          ctx, img, realCol * meta.sw, 0, meta.sw, meta.sh,
          ax, ay, meta.dw, meta.dh, "#84CC16", 0.34, flipX, 0, 1, 1, bottomOff
        );
      }
    } else {
      ctx.fillStyle = m.kind === "boss" ? "#DC2626" : "#38BDF8";
      ctx.fillRect(ax - 18, ay - 36, 36, 36);
    }

    if (m.atkAnimTimer && m.atkAnimTimer > 0) {
      drawMonsterAttackOverlay(ctx, m, ax, ay, 1 - m.atkAnimTimer / (m.atkAnimMax || 18));
    } else if (m.kind === "boss" && m.slamImpactTimer && m.slamImpactTimer > 0) {
      drawMonsterAttackOverlay(ctx, m, ax, ay, 1 - m.slamImpactTimer / 18);
    }

    // Crisp stun stars above monster head
    if (m.stun > 0) {
      const sy = ay - meta.dh * 0.92;
      for (let i = 0; i < 3; i++) {
        const a = tick * 0.2 + i * 2.09;
        const sx = ax + Math.cos(a) * 18;
        const ssy = sy + Math.sin(a) * 5;
        ctx.fillStyle = "#FEF08A";
        ctx.fillRect(sx - 2.5, ssy - 0.8, 5, 1.6);
        ctx.fillRect(sx - 0.8, ssy - 2.5, 1.6, 5);
      }
    }
    ctx.restore();
  }

  global.drawCharHiRes = drawCharHiRes;
  global.drawMonsterHiRes = drawMonsterHiRes;
  global.onHiResSpritesReady = onHiResSpritesReady;
  global.areHiResSpritesLoaded = areHiResSpritesLoaded;
})(typeof window !== "undefined" ? window : globalThis);
