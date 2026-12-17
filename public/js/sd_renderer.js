/**
 * 소설게임 — 고퀄 SD 캐릭터·몬스터 스프라이트 & 애니 초상화 렌더러 (SD_RENDERER)
 * - 서버(/assets/*.webp) 및 스탠드얼론 인라인(window.EMBEDDED_ASSETS) 양쪽 지원
 * - 방향 반전(우향 정규화), 호흡 스쿼시-스트레치, 도약 러닝 애니메이션, 공격 런지,
 *   정확한 실루엣 흰색 피격 플래시 & 시안/골드 잔상(source-atop) 제공
 */
(function (global) {
  "use strict";

  const SPRITE_KEYS = [
    "choi_yul", "kim_hyunseung", "kim_gyua", "kim_eunchan", "seo_yeonwoo",
    "kwon_dokyung", "jang_kijun", "kim_junhyuk", "shin_dongbin", "kim_hajin",
    "giraffe", "boss", "slime", "wolf", "golem", "xp_crystal"
  ];

  const sprites = Object.create(null);
  let tintCanvas = null;
  let tintCtx = null;

  function ensureTintBuf() {
    if (tintCanvas || typeof document === "undefined") return;
    tintCanvas = document.createElement("canvas");
    tintCanvas.width = 216;
    tintCanvas.height = 216;
    tintCtx = tintCanvas.getContext("2d");
  }

  function getPortraitSrc(charId) {
    const emb = global.EMBEDDED_ASSETS;
    if (emb && emb.portraits && emb.portraits[charId]) return emb.portraits[charId];
    return `/assets/portraits/${charId}.webp`;
  }

  function getAvatarSrc(charId) {
    const emb = global.EMBEDDED_ASSETS;
    if (emb && emb.avatars && emb.avatars[charId]) return emb.avatars[charId];
    return `/assets/avatars/${charId}.webp`;
  }

  function getSpriteSrc(key) {
    const emb = global.EMBEDDED_ASSETS;
    if (emb && emb.sprites && emb.sprites[key]) return emb.sprites[key];
    return `/assets/sprites/${key}.webp`;
  }

  function getBgSelectSrc() {
    const emb = global.EMBEDDED_ASSETS;
    if (emb && emb.bg_select) return emb.bg_select;
    return "/assets/bg_select.webp";
  }

  function preloadAll() {
    if (typeof Image === "undefined") return;
    for (const key of SPRITE_KEYS) {
      if (sprites[key]) continue;
      const img = new Image();
      const entry = { img, loaded: false };
      img.onload = () => { entry.loaded = img.naturalWidth > 0; };
      img.onerror = () => { entry.loaded = false; };
      img.src = getSpriteSrc(key);
      if (img.complete && img.naturalWidth > 0) entry.loaded = true;
      sprites[key] = entry;
    }
  }

  function getSpriteEntry(key) {
    if (!sprites[key]) preloadAll();
    return sprites[key];
  }

  function drawTintedSprite(ctx, img, dx, dy, dw, dh, color, alpha, flipX) {
    ensureTintBuf();
    if (!tintCtx) return;
    const tw = Math.min(216, Math.max(24, Math.ceil(dw)));
    const th = Math.min(216, Math.max(24, Math.ceil(dh)));
    tintCtx.save();
    tintCtx.setTransform(1, 0, 0, 1, 0, 0);
    tintCtx.clearRect(0, 0, tw, th);
    tintCtx.imageSmoothingEnabled = true;
    tintCtx.imageSmoothingQuality = "high";
    if (flipX) {
      tintCtx.translate(tw, 0);
      tintCtx.scale(-1, 1);
    }
    tintCtx.drawImage(img, 0, 0, tw, th);
    tintCtx.setTransform(1, 0, 0, 1, 0, 0);
    tintCtx.globalCompositeOperation = "source-atop";
    tintCtx.fillStyle = color;
    tintCtx.fillRect(0, 0, tw, th);
    tintCtx.restore();

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawImage(tintCanvas, 0, 0, tw, th, dx, dy, dw, dh);
    ctx.restore();
  }

  function resolveFlipX(dir, lastFlipX) {
    if (dir === "left") return true;
    if (dir === "right") return false;
    return !!lastFlipX;
  }

  function drawCharacterSD(ctx, char, wx, wy, dir, moving, tick, opts = {}) {
    const isGiraffe = !!opts.giraffe;
    const isBerserk = !!opts.berserk;
    const key = isGiraffe ? "giraffe" : (char && char.id) || "choi_yul";
    const entry = getSpriteEntry(key);

    if (!entry || !entry.loaded) {
      if (typeof global.drawCharHiRes === "function" && char) {
        global.drawCharHiRes(ctx, char, wx - 24, wy - 36, 1, dir || "down", moving ? (Math.floor(tick / 4) % 3) : 1, tick, {
          giraffe: isGiraffe, berserk: isBerserk
        });
      }
      return;
    }

    const flipX = resolveFlipX(dir, opts.lastFlipX);
    const baseSize = (isGiraffe ? 106 : 74) * (opts.scale || 1) * (isBerserk ? 1.12 : 1);
    const phase = (tick || 0) * (moving ? 0.34 : 0.11) + (opts.seed || 0);
    const squashY = moving
      ? 1 + Math.sin(phase * 2) * 0.055
      : 1 + Math.sin(phase) * 0.025;
    const squashX = 2 - squashY;
    const hopY = moving ? Math.abs(Math.sin(phase)) * 5.2 : 0;
    const leanRad = moving ? Math.cos(phase) * 0.055 * (flipX ? -1 : 1) : 0;

    let lungeX = 0, lungeY = 0;
    if (opts.atkAnim && opts.atkAnim > 0) {
      const p = Math.sin((opts.atkAnim / (opts.atkMaxAnim || 10)) * Math.PI);
      const a = typeof opts.atkAng === "number" ? opts.atkAng : (flipX ? Math.PI : 0);
      lungeX = Math.cos(a) * p * 7;
      lungeY = Math.sin(a) * p * 5;
    }

    const drawW = baseSize * squashX;
    const drawH = baseSize * squashY;
    const footY = wy + 16;

    ctx.save();
    if (typeof opts.alpha === "number") ctx.globalAlpha *= opts.alpha;

    // Soft grounded shadow ellipse
    const shRx = baseSize * (isGiraffe ? 0.30 : 0.27);
    const shRy = baseSize * 0.095;
    ctx.fillStyle = "rgba(8, 13, 24, 0.34)";
    ctx.beginPath();
    ctx.ellipse(wx, footY - 1, shRx * (1 - hopY * 0.03), shRy, 0, 0, Math.PI * 2);
    ctx.fill();

    // Subtle local player accent foot arc
    if (opts.isSelf && char && char.accent) {
      ctx.strokeStyle = isBerserk ? "#F43F5E" : isGiraffe ? "#FACC15" : char.accent;
      ctx.globalAlpha = (typeof opts.alpha === "number" ? opts.alpha : 1) * 0.45;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(wx, footY - 1, shRx + 4, shRy + 2.5, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = typeof opts.alpha === "number" ? opts.alpha : 1;
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.translate(wx + lungeX, footY - hopY + lungeY);
    if (leanRad) ctx.rotate(leanRad);
    if (flipX) ctx.scale(-1, 1);

    ctx.drawImage(entry.img, -drawW * 0.5, -drawH, drawW, drawH);

    // Exact silhouette hit-flash or dash tint
    if (opts.hitFlash && opts.hitFlash > 0) {
      drawTintedSprite(ctx, entry.img, -drawW * 0.5, -drawH, drawW, drawH, "#FFFFFF", 0.72, false);
    } else if (opts.dashing) {
      drawTintedSprite(ctx, entry.img, -drawW * 0.5, -drawH, drawW, drawH, "#38BDF8", 0.28, false);
    }

    ctx.restore();
  }

  function drawAfterimageSD(ctx, char, wx, wy, dir, tintColor, alpha, isGiraffe = false) {
    const key = isGiraffe ? "giraffe" : (char && char.id) || "choi_yul";
    const entry = getSpriteEntry(key);
    if (!entry || !entry.loaded) return;
    const baseSize = isGiraffe ? 106 : 74;
    const flipX = resolveFlipX(dir, false);
    drawTintedSprite(
      ctx,
      entry.img,
      wx - baseSize * 0.5,
      wy + 16 - baseSize,
      baseSize,
      baseSize,
      tintColor || "#22D3EE",
      alpha,
      flipX
    );
  }

  function drawMonsterSD(ctx, m, tick, playerRef) {
    const key = m.kind || "slime";
    const entry = getSpriteEntry(key);
    if (!entry || !entry.loaded) {
      if (typeof global.drawMonsterHiRes === "function") {
        global.drawMonsterHiRes(ctx, m, tick);
      }
      return;
    }

    const isBoss = m.kind === "boss";
    const baseSize = isBoss ? 128 : m.kind === "golem" ? 82 : m.kind === "wolf" ? 72 : 64;
    const phase = (tick || 0) * (isBoss ? 0.14 : 0.22) + (m.phase || 0);
    const squashY = m.kind === "slime"
      ? 1 + Math.sin(phase) * 0.085
      : 1 + Math.sin(phase) * 0.035;
    const squashX = 2 - squashY;
    const bob = m.kind === "slime" ? 0 : Math.abs(Math.sin(phase)) * (isBoss ? 3.5 : 3.0);

    let flipX = false;
    if (playerRef) {
      flipX = playerRef.x < m.x - 6;
    }

    const drawW = baseSize * squashX;
    const drawH = baseSize * squashY;
    const footY = m.y + m.r * 0.85;

    ctx.save();
    // Contact shadow
    ctx.fillStyle = isBoss ? "rgba(15, 5, 10, 0.42)" : "rgba(8, 13, 24, 0.34)";
    ctx.beginPath();
    ctx.ellipse(m.x, footY, baseSize * 0.32, baseSize * 0.10, 0, 0, Math.PI * 2);
    ctx.fill();

    // Boss subtle crimson threat perimeter under feet
    if (isBoss) {
      ctx.strokeStyle = "rgba(239, 68, 68, 0.52)";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(m.x, footY, baseSize * 0.39, baseSize * 0.13, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.translate(m.x, footY - bob);
    if (flipX) ctx.scale(-1, 1);

    ctx.drawImage(entry.img, -drawW * 0.5, -drawH, drawW, drawH);

    if (m.hit > 0) {
      drawTintedSprite(ctx, entry.img, -drawW * 0.5, -drawH, drawW, drawH, "#FFFFFF", 0.72, false);
    } else if (m.slow > 0) {
      drawTintedSprite(ctx, entry.img, -drawW * 0.5, -drawH, drawW, drawH, "#38BDF8", 0.32, false);
    }
    ctx.restore();

    // Stun indicator orbit above monster
    if (m.stun > 0) {
      ctx.save();
      ctx.fillStyle = "#FACC15";
      ctx.strokeStyle = "#1E293B";
      ctx.lineWidth = 1.5;
      const sy = footY - drawH - 12;
      for (let k = 0; k < 3; k++) {
        const a = (tick || 0) * 0.18 + (k * Math.PI * 2) / 3;
        const sx = m.x + Math.cos(a) * 16;
        const ssy = sy + Math.sin(a) * 4;
        ctx.beginPath();
        ctx.arc(sx, ssy, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawXpCrystalSD(ctx, x, y, tick) {
    const entry = getSpriteEntry("xp_crystal");
    const bob = Math.sin((tick || 0) * 0.14 + x * 0.1) * 3;
    if (entry && entry.loaded) {
      ctx.save();
      ctx.fillStyle = "rgba(8, 25, 48, 0.28)";
      ctx.beginPath();
      ctx.ellipse(x, y + 9, 8, 3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(entry.img, x - 14, y - 15 + bob, 28, 28);
      ctx.restore();
    } else {
      ctx.fillStyle = "#38BDF8";
      ctx.beginPath();
      ctx.moveTo(x, y - 7 + bob);
      ctx.lineTo(x + 6, y + bob);
      ctx.lineTo(x, y + 7 + bob);
      ctx.lineTo(x - 6, y + bob);
      ctx.closePath();
      ctx.fill();
    }
  }

  preloadAll();

  global.SD_RENDERER = {
    getPortraitSrc,
    getAvatarSrc,
    getSpriteSrc,
    getBgSelectSrc,
    preloadAll,
    getSpriteEntry,
    drawCharacterSD,
    drawAfterimageSD,
    drawMonsterSD,
    drawXpCrystalSD
  };
})(typeof window !== "undefined" ? window : globalThis);
