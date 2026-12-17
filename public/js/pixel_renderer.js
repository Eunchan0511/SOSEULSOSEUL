/**
 * 소설게임 — 하이레스(1:1 월드 스케일) 정통 픽셀아트 렌더러 (PIXEL_RENDERER)
 * - 서버(/assets/pixel/*) 및 스탠드얼론(window.EMBEDDED_PIXEL_ASSETS) 양쪽 지원
 * - 모든 캔버스 출력 imageSmoothingEnabled=false + 정수 픽셀 좌표 스냅
 * - 80x80 캐릭터(4프레임), 116x116 기린, 152x136 랍스터 보스, 몬스터, 32x32 아이템, 96x128 초상화, 16x16 스킬 아이콘
 * - 로비용 640x360 라이브 애니메이션 노을 위례솔중 교정 픽셀 디오라마 제공
 */
(function (global) {
  "use strict";

  const CHAR_IDS = [
    "choi_yul", "kim_hyunseung", "kim_gyua", "kim_eunchan", "seo_yeonwoo",
    "kwon_dokyung", "jang_kijun", "kim_junhyuk", "shin_dongbin", "kim_hajin"
  ];
  const MONSTER_KEYS = ["slime", "wolf", "golem", "boss", "giraffe"];
  const ATLAS_KEYS = ["tileset", "props", "icons", "items"];

  const ICON_INDEX = {
    prism: 0, spear: 1, bow: 2, mace: 3, sword: 4, thorn: 5,
    dash: 6, fist: 7, heal: 8, bat: 9, bolt: 10, quake: 11
  };

  // Exact 2x hi-res atlas rects for 1024x640 props.png
  const PROPS_RECTS = {
    tree_zelkova: [0, 0, 80, 96],
    tree_cherry: [80, 0, 80, 96],
    bush_green: [160, 0, 48, 36],
    bush_flower: [208, 0, 48, 36],
    lamp_post: [256, 0, 28, 72],
    bench_h: [288, 0, 56, 32],
    bench_v: [352, 0, 32, 56],
    goal_left: [384, 0, 48, 112],
    goal_right: [432, 0, 48, 112],
    corner_flag_0: [480, 0, 24, 36],
    corner_flag_1: [504, 0, 24, 36],
    soccer_ball: [528, 0, 24, 24],
    bleacher: [560, 0, 96, 44],
    vending: [656, 0, 36, 56],
    notice_board: [696, 0, 56, 44],
    fountain_plume_0: [752, 0, 64, 72],
    fountain_plume_1: [816, 0, 64, 72],
    fountain_plume_2: [880, 0, 64, 72],
    fountain_plume_3: [944, 0, 64, 72],
    parasol_red: [0, 128, 48, 48],
    parasol_teal: [48, 128, 48, 48],
    bus_shelter: [96, 128, 80, 48],
    tram_car: [192, 128, 56, 136],
    safe_pillar: [256, 128, 32, 44],
    drinking_fountain: [296, 128, 32, 36],
    fountain_basin: [0, 280, 320, 320]
  };

  const sprites = Object.create(null);
  const atlases = Object.create(null);

  let tintCanvas = null;
  let tintCtx = null;
  let dioBuf = null;
  let dioStatic = null;

  function ensureTintBuf() {
    if (tintCanvas || typeof document === "undefined") return;
    tintCanvas = document.createElement("canvas");
    tintCanvas.width = 180;
    tintCanvas.height = 180;
    tintCtx = tintCanvas.getContext("2d");
  }

  function loadImg(src) {
    const img = new Image();
    const entry = { img, loaded: false };
    img.onload = () => { entry.loaded = img.naturalWidth > 0; };
    img.onerror = () => { entry.loaded = false; };
    img.src = src;
    if (img.complete && img.naturalWidth > 0) entry.loaded = true;
    return entry;
  }

  function getPortraitSrc(charId) {
    const emb = global.EMBEDDED_PIXEL_ASSETS;
    if (emb && emb.portraits && emb.portraits[charId]) return emb.portraits[charId];
    return `/assets/pixel/portraits/${charId}.png`;
  }

  function getAvatarSrc(charId) {
    const emb = global.EMBEDDED_PIXEL_ASSETS;
    if (emb && emb.avatars && emb.avatars[charId]) return emb.avatars[charId];
    return `/assets/pixel/avatars/${charId}.png`;
  }

  function getSpriteSrc(key) {
    const emb = global.EMBEDDED_PIXEL_ASSETS;
    if (emb && emb.sprites && emb.sprites[key]) return emb.sprites[key];
    return `/assets/pixel/sprites/${key}.png`;
  }

  function getAtlasSrc(name) {
    const emb = global.EMBEDDED_PIXEL_ASSETS;
    if (emb) {
      if (emb[name]) return emb[name];
      if (name === "items" && emb.sprites && emb.sprites.items) return emb.sprites.items;
    }
    return name === "items" ? "/assets/pixel/sprites/items.png" : `/assets/pixel/${name}.png`;
  }

  function preloadAll() {
    if (typeof Image === "undefined") return;
    for (const key of CHAR_IDS.concat(MONSTER_KEYS)) {
      if (!sprites[key]) sprites[key] = loadImg(getSpriteSrc(key));
    }
    for (const a of ATLAS_KEYS) {
      if (!atlases[a]) atlases[a] = loadImg(getAtlasSrc(a));
    }
  }

  function getAtlas(name) {
    if (!atlases[name]) preloadAll();
    const e = atlases[name];
    return e && e.loaded ? e.img : null;
  }

  function getSprite(key) {
    if (!sprites[key]) preloadAll();
    const e = sprites[key];
    return e && e.loaded ? e.img : null;
  }

  function drawIconToCanvas(canvasEl, iconKey) {
    if (!canvasEl) return;
    const g = canvasEl.getContext("2d");
    const w = canvasEl.width, h = canvasEl.height;
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, w, h);
    const atlas = getAtlas("icons");
    if (!atlas) {
      setTimeout(() => drawIconToCanvas(canvasEl, iconKey), 90);
      return;
    }
    const idx = ICON_INDEX[iconKey] != null ? ICON_INDEX[iconKey] : 4;
    g.drawImage(atlas, idx * 16, 0, 16, 16, 0, 0, w, h);
  }

  function drawTintedCell(pctx, img, sx, sy, sw, sh, dx, dy, dw, dh, color, alpha, flipX) {
    ensureTintBuf();
    if (!tintCtx) return;
    tintCtx.save();
    tintCtx.setTransform(1, 0, 0, 1, 0, 0);
    tintCtx.clearRect(0, 0, sw, sh);
    tintCtx.imageSmoothingEnabled = false;
    if (flipX) {
      tintCtx.translate(sw, 0);
      tintCtx.scale(-1, 1);
    }
    tintCtx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    tintCtx.setTransform(1, 0, 0, 1, 0, 0);
    tintCtx.globalCompositeOperation = "source-atop";
    tintCtx.fillStyle = color;
    tintCtx.fillRect(0, 0, sw, sh);
    tintCtx.restore();

    pctx.save();
    pctx.imageSmoothingEnabled = false;
    pctx.globalAlpha = alpha;
    pctx.drawImage(tintCanvas, 0, 0, sw, sh, Math.round(dx), Math.round(dy), dw, dh);
    pctx.restore();
  }

  function drawCell(pctx, img, sx, sy, sw, sh, dx, dy, dw, dh, flipX, alpha) {
    pctx.save();
    pctx.imageSmoothingEnabled = false;
    if (typeof alpha === "number" && alpha < 1) pctx.globalAlpha *= alpha;
    const rx = Math.round(dx);
    const ry = Math.round(dy);
    if (flipX) {
      pctx.translate(rx + dw, ry);
      pctx.scale(-1, 1);
      pctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
    } else {
      pctx.drawImage(img, sx, sy, sw, sh, rx, ry, dw, dh);
    }
    pctx.restore();
  }

  function drawPixelEllipseShadow(pctx, cx, cy, rx, ry, col) {
    pctx.fillStyle = col;
    const ix = Math.round(cx), iy = Math.round(cy);
    for (let y = -ry; y <= ry; y++) {
      const span = Math.round(rx * Math.sqrt(Math.max(0, 1 - (y * y) / Math.max(1, ry * ry + 0.4))));
      if (span > 0) pctx.fillRect(ix - span, iy + y, span * 2, 1);
    }
  }

  function resolveFlip(dir, lastFlipX) {
    if (dir === "left") return true;
    if (dir === "right") return false;
    return !!lastFlipX;
  }

  // ===========================================================================
  // CHARACTER PIXEL RENDERER (Hi-Res 1:1 Pixel Buffer Coordinates: 1 px = 1 world)
  // ===========================================================================
  function drawCharacterPixel(pctx, char, px, py, dir, moving, tick, opts = {}, lightsOut = null) {
    const isGiraffe = !!opts.giraffe;
    const isBerserk = !!opts.berserk;
    const key = isGiraffe ? "giraffe" : ((char && char.id) || "choi_yul");
    const img = getSprite(key);
    const sw = isGiraffe ? 116 : 80;
    const sh = isGiraffe ? 116 : 80;
    const sc = (opts.scale || 1) * (isBerserk ? 1.1 : 1);
    const dw = Math.round(sw * sc);
    const dh = Math.round(sh * sc);

    const flip = resolveFlip(dir || "right", opts.lastFlipX);
    let col = 0;
    if (opts.atkAnim && opts.atkAnim > 0) {
      col = 3;
    } else if (moving) {
      col = [1, 0, 2, 0][Math.floor((tick || 0) / 6) % 4];
    }

    const bobY = (!moving && Math.floor((tick || 0) / 22) % 2 === 1 && !(opts.atkAnim > 0)) ? 2 : 0;
    let lungePx = 0, lungePy = 0;
    if (opts.atkAnim && opts.atkAnim > 0) {
      const p = Math.sin((opts.atkAnim / (opts.atkMaxAnim || 10)) * Math.PI);
      const a = typeof opts.atkAng === "number" ? opts.atkAng : (flip ? Math.PI : 0);
      lungePx = Math.round(Math.cos(a) * p * 7);
      lungePy = Math.round(Math.sin(a) * p * 5);
    }

    const footX = Math.round(px);
    const footY = Math.round(py + (isGiraffe ? 22 : 16));
    const dx = Math.round(footX - dw / 2 + lungePx);
    const dy = Math.round(footY - dh + 3 + bobY + lungePy);

    pctx.save();
    if (typeof opts.alpha === "number" && opts.alpha < 1) pctx.globalAlpha *= opts.alpha;

    // Grounded crisp ellipse shadow
    drawPixelEllipseShadow(pctx, footX, footY, isGiraffe ? 30 : 20, isGiraffe ? 8 : 6, "rgba(18, 14, 30, 0.40)");

    // Local player crisp pixel foot brackets
    if (opts.isSelf && char && char.accent) {
      pctx.fillStyle = isBerserk ? "#f43f5e" : isGiraffe ? "#facc15" : char.accent;
      pctx.fillRect(footX - 20, footY + 2, 6, 2);
      pctx.fillRect(footX + 14, footY + 2, 6, 2);
      pctx.fillRect(footX - 12, footY + 4, 24, 2);
    }

    // Berserk pixel flames behind player
    if (isBerserk) {
      for (let i = 0; i < 8; i++) {
        const fx = footX - 22 + i * 6 + Math.round(Math.sin((tick || 0) * 0.22 + i) * 3);
        const fy = footY - 8 - ((Math.floor((tick || 0) * 1.6 + i * 13)) % 52);
        pctx.fillStyle = i % 2 === 0 ? "#fb7185" : "#f43f5e";
        pctx.fillRect(fx, fy, 4, 6);
        pctx.fillStyle = "#fef08a";
        pctx.fillRect(fx + 1, fy + 2, 2, 2);
      }
      if (lightsOut) lightsOut.push({ x: footX, y: footY - 30, r: 84, color: "rgba(244, 63, 94, 0.34)" });
    }

    if (isGiraffe && lightsOut) {
      lightsOut.push({ x: footX, y: footY - 46, r: 92, color: "rgba(250, 204, 21, 0.28)" });
    }

    if (img) {
      if (opts.dashing) {
        drawTintedCell(pctx, img, col * sw, 0, sw, sh, dx - lungePx * 2 - (flip ? -6 : 6), dy, dw, dh, "#38bdf8", 0.42, flip);
      }

      drawCell(pctx, img, col * sw, 0, sw, sh, dx, dy, dw, dh, flip, 1);

      if (opts.hitFlash && opts.hitFlash > 0) {
        drawTintedCell(pctx, img, col * sw, 0, sw, sh, dx, dy, dw, dh, "#ffffff", Math.min(0.88, opts.hitFlash * 0.14), flip);
      } else if (isBerserk && ((tick || 0) % 10 < 4)) {
        drawTintedCell(pctx, img, col * sw, 0, sw, sh, dx, dy, dw, dh, "#fb7185", 0.24, flip);
      }
    } else {
      pctx.fillStyle = (char && char.accent) || "#38bdf8";
      pctx.fillRect(footX - 12, footY - 46, 24, 44);
    }

    if (lightsOut && opts.isSelf) {
      lightsOut.push({ x: footX, y: footY - 26, r: 60, color: "rgba(255, 245, 220, 0.12)" });
    }
    pctx.restore();
  }

  function drawAfterimagePixel(pctx, char, px, py, dir, tick, tintHex, alpha, isGiraffe = false) {
    const key = isGiraffe ? "giraffe" : ((char && char.id) || "seo_yeonwoo");
    const img = getSprite(key);
    if (!img) return;
    const sw = isGiraffe ? 116 : 80;
    const sh = isGiraffe ? 116 : 80;
    const flip = resolveFlip(dir || "right", false);
    const col = [1, 0, 2, 0][Math.floor((tick || 0) / 6) % 4];
    const footX = Math.round(px);
    const footY = Math.round(py + (isGiraffe ? 22 : 16));
    drawTintedCell(pctx, img, col * sw, 0, sw, sh, footX - sw / 2, footY - sh + 3, sw, sh, tintHex || "#38bdf8", alpha || 0.55, flip);
  }

  // ===========================================================================
  // MONSTER & LOBSTER RAID BOSS RENDERER (Hi-Res 1:1)
  // ===========================================================================
  const MONSTER_META = {
    slime: { sw: 60,  sh: 60,  spd: 8, shRx: 18, shRy: 5,  footOff: 14 },
    wolf:  { sw: 84,  sh: 72,  spd: 6, shRx: 26, shRy: 6,  footOff: 16 },
    golem: { sw: 96,  sh: 96,  spd: 9, shRx: 30, shRy: 8,  footOff: 18 },
    boss:  { sw: 152, sh: 136, spd: 8, shRx: 48, shRy: 12, footOff: 28 }
  };

  function drawMonsterPixel(pctx, m, px, py, tick, pl, lightsOut) {
    const meta = MONSTER_META[m.kind] || MONSTER_META.slime;
    const img = getSprite(m.kind);
    const frame = Math.floor(((tick || 0) + (m.phase || 0) * 8) / meta.spd) % 4;
    const flipX = pl ? (pl.x < m.x) : (m.vx < 0);

    const footX = Math.round(px);
    const footY = Math.round(py + meta.footOff);
    const dx = Math.round(footX - meta.sw / 2);
    const dy = Math.round(footY - meta.sh + 3);

    pctx.save();
    drawPixelEllipseShadow(pctx, footX, footY, meta.shRx, meta.shRy, "rgba(18, 14, 30, 0.44)");

    // Boss warning slam pixel crosshairs
    if (m.kind === "boss" && m.slamCd && m.slamCd < 42) {
      const p = 1 - m.slamCd / 42;
      const rr = Math.round(104 * p);
      drawPixelEllipseShadow(pctx, footX, footY - 16, 104, 84, "rgba(239, 68, 68, 0.16)");
      pctx.fillStyle = "#fde047";
      pctx.fillRect(footX - rr, footY - 16, rr * 2, 2);
      pctx.fillRect(footX - 1, footY - 16 - Math.round(rr * 0.7), 2, Math.round(rr * 1.4));
    }

    if (img) {
      drawCell(pctx, img, frame * meta.sw, 0, meta.sw, meta.sh, dx, dy, meta.sw, meta.sh, flipX, 1);
      if (m.hit > 0) {
        drawTintedCell(pctx, img, frame * meta.sw, 0, meta.sw, meta.sh, dx, dy, meta.sw, meta.sh, "#ffffff", 0.85, flipX);
      } else if (m.slow > 0) {
        drawTintedCell(pctx, img, frame * meta.sw, 0, meta.sw, meta.sh, dx, dy, meta.sw, meta.sh, "#38bdf8", 0.30, flipX);
      }
    } else {
      pctx.fillStyle = m.kind === "boss" ? "#dc2626" : "#38bdf8";
      pctx.fillRect(footX - 16, footY - 32, 32, 32);
    }

    // Crisp hi-res pixel stun stars
    if (m.stun > 0) {
      const sy = dy - 6;
      for (let i = 0; i < 3; i++) {
        const a = (tick || 0) * 0.2 + i * 2.09;
        const sx = Math.round(footX + Math.cos(a) * 18);
        const ssy = Math.round(sy + Math.sin(a) * 6);
        pctx.fillStyle = "#fef08a";
        pctx.fillRect(sx - 2, ssy, 5, 2);
        pctx.fillRect(sx, ssy - 2, 2, 5);
      }
    }

    if (lightsOut) {
      if (m.kind === "boss") {
        lightsOut.push({ x: footX, y: footY - 46, r: 120, color: "rgba(251, 146, 60, 0.30)" });
      } else if (m.kind === "slime") {
        lightsOut.push({ x: footX, y: footY - 20, r: 44, color: "rgba(56, 189, 248, 0.20)" });
      }
    }
    pctx.restore();
  }

  function drawDropPixel(pctx, d, px, py, tick, lightsOut) {
    const items = getAtlas("items");
    const bob = Math.round(Math.sin((tick || 0) * 0.14 + d.x * 0.1) * 3);
    const frame = Math.floor((tick || 0) / 8) % 4;
    const rx = Math.round(px - 16);
    const ry = Math.round(py - 16 + bob);
    drawPixelEllipseShadow(pctx, px, py + 12, 10, 4, "rgba(18, 14, 30, 0.35)");
    if (items) {
      const row = d.type === "xp" ? 0 : 1;
      pctx.imageSmoothingEnabled = false;
      pctx.drawImage(items, frame * 32, row * 32, 32, 32, rx, ry, 32, 32);
    } else {
      pctx.fillStyle = d.type === "xp" ? "#38bdf8" : "#22c55e";
      pctx.fillRect(rx + 8, ry + 8, 16, 16);
    }
    if (lightsOut) {
      lightsOut.push({
        x: Math.round(px), y: Math.round(py + bob), r: 40,
        color: d.type === "xp" ? "rgba(56, 189, 248, 0.25)" : "rgba(74, 222, 128, 0.22)"
      });
    }
  }

  // ===========================================================================
  // LIVE ANIMATED HI-RES PIXEL DIORAMA FOR CHARACTER SELECT LOBBY (640x360)
  // ===========================================================================
  function ensureDioramaStatic() {
    if (dioStatic || typeof document === "undefined") return;
    const W = 640, H = 360;
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d");
    g.imageSmoothingEnabled = false;

    const skyBands = [
      [0, 52, "#161229"],
      [52, 52, "#221a3d"],
      [104, 48, "#362354"],
      [152, 44, "#593263"],
      [196, 44, "#874363"],
      [240, 40, "#bd655e"],
      [280, 80, "#e69c6c"]
    ];
    for (const [y0, hh, col] of skyBands) {
      g.fillStyle = col;
      g.fillRect(0, y0, W, hh);
    }
    for (let i = 1; i < skyBands.length - 1; i++) {
      const seamY = skyBands[i][0];
      g.fillStyle = skyBands[i][2];
      for (let x = 0; x < W; x += 3) g.fillRect(x, seamY - 1, 2, 1);
      g.fillStyle = skyBands[i - 1][2];
      for (let x = 2; x < W; x += 6) g.fillRect(x, seamY + 1, 2, 1);
    }

    // Stars & crisp curved crescent moon (2x scale)
    const stars = [[48,24],[104,44],[188,18],[264,36],[368,22],[432,50],[536,28],[596,64],[148,76],[320,60],[490,18],[82,58]];
    for (let i = 0; i < stars.length; i++) {
      g.fillStyle = i % 3 === 0 ? "#fef08a" : "#e2e8f0";
      g.fillRect(stars[i][0], stars[i][1], 2, 2);
    }
    const moonRows = [
      [542, 40, 8], [538, 42, 8], [536, 44, 6], [534, 46, 6],
      [534, 48, 4], [534, 50, 4], [534, 52, 6], [536, 54, 8],
      [538, 56, 10], [542, 58, 8]
    ];
    g.fillStyle = "#fef9c3";
    for (const [mx, my, mw] of moonRows) g.fillRect(mx, my, mw, 2);
    g.fillStyle = "#fde047";
    g.fillRect(536, 54, 4, 2);
    g.fillRect(540, 56, 6, 2);

    // Distant Wirye apartment silhouettes + warm lights
    const apts = [
      [20, 164, 52, 124], [76, 148, 48, 140], [144, 176, 44, 112],
      [228, 156, 56, 132], [476, 144, 56, 144], [544, 160, 64, 128]
    ];
    for (const [ax, ay, aw, ah] of apts) {
      g.fillStyle = "#241d3d";
      g.fillRect(ax, ay, aw, ah);
      g.fillStyle = "#312852";
      g.fillRect(ax + 2, ay, aw - 4, 4);
      for (let wy = ay + 12; wy < 268; wy += 14) {
        for (let wx = ax + 8; wx < ax + aw - 10; wx += 12) {
          if (((wx * 7 + wy * 13) % 5) === 0) {
            g.fillStyle = ((wx + wy) % 3 === 0) ? "#fde047" : "#7dd3fc";
            g.fillRect(wx, wy, 4, 6);
          }
        }
      }
    }

    // Midground Wirye Sol Middle School silhouette
    g.fillStyle = "#1b1630";
    g.fillRect(184, 204, 272, 88);
    g.fillStyle = "#2d254a";
    g.fillRect(180, 198, 280, 8);
    g.fillRect(292, 184, 56, 16);
    g.fillStyle = "#fef08a";
    g.fillRect(314, 188, 12, 10);
    for (let wx = 200; wx < 440; wx += 22) {
      for (let wy = 218; wy <= 246; wy += 24) {
        g.fillStyle = ((wx + wy) % 4 === 0) ? "#fde047" : "#fb923c";
        g.fillRect(wx, wy, 12, 12);
      }
    }

    // Schoolyard grass, running track strip & courtyard wall
    g.fillStyle = "#2a4f36";
    g.fillRect(0, 288, W, 72);
    g.fillStyle = "#8a383a";
    g.fillRect(0, 308, W, 28);
    g.fillStyle = "#e6ddd0";
    g.fillRect(0, 320, W, 2);
    g.fillStyle = "#1e3a28";
    g.fillRect(0, 336, W, 24);
    g.fillStyle = "#3c3752";
    g.fillRect(0, 280, W, 12);
    g.fillStyle = "#564f70";
    g.fillRect(0, 278, W, 4);

    dioStatic = c;
  }

  function drawSelectBackdropDiorama(targetCanvas, tick) {
    if (!targetCanvas) return;
    ensureDioramaStatic();
    if (!dioBuf) {
      dioBuf = document.createElement("canvas");
      dioBuf.width = 640;
      dioBuf.height = 360;
    }
    const g = dioBuf.getContext("2d");
    g.imageSmoothingEnabled = false;
    g.drawImage(dioStatic, 0, 0);

    // Animated drifting twilight pixel clouds
    const cloudDrift = (tick * 0.28) % 720;
    const clouds = [[80, 72, 88], [280, 52, 112], [496, 88, 76]];
    for (const [bx, cy, cw] of clouds) {
      const cx = Math.round(((bx + cloudDrift) % 720) - 80);
      g.fillStyle = "#482c5c";
      g.fillRect(cx, cy, cw, 10);
      g.fillRect(cx + 12, cy - 6, cw - 24, 8);
      g.fillStyle = "#c96a5d";
      g.fillRect(cx + 4, cy + 8, cw - 8, 2);
    }

    // Hi-res props atlas streetlamps & swaying cherry blossom trees
    const props = getAtlas("props");
    if (props) {
      for (const lx of [136, 372, 564]) {
        g.drawImage(props, 256, 0, 28, 72, lx, 224, 28, 72);
        g.fillStyle = "rgba(254, 240, 138, 0.16)";
        g.fillRect(lx - 8, 220, 44, 32);
      }
      const sway = Math.round(Math.sin(tick * 0.03) * 2.0);
      g.drawImage(props, 80, 0, 80, 96, 24 + sway, 216, 80, 96);
      g.drawImage(props, 80, 0, 80, 96, 444 - sway, 212, 80, 96);
      g.drawImage(props, 0, 0, 80, 96, 536 + sway, 224, 80, 96);
    }

    // Falling crisp cherry blossom petals
    for (let i = 0; i < 28; i++) {
      const px = Math.round((i * 73 + tick * (0.65 + (i % 3) * 0.24)) % 640);
      const py = Math.round((i * 47 + tick * (0.48 + (i % 2) * 0.18) + Math.sin(tick * 0.05 + i) * 10) % 350);
      g.fillStyle = i % 3 === 0 ? "#fdf2f8" : "#f9a8d4";
      g.fillRect(px, py, 3, 2);
    }

    const tc = targetCanvas.getContext("2d");
    tc.imageSmoothingEnabled = false;
    tc.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
    tc.drawImage(dioBuf, 0, 0, 640, 360, 0, 0, targetCanvas.width, targetCanvas.height);
  }

  preloadAll();

  global.PIXEL_RENDERER = {
    CHAR_IDS,
    ICON_INDEX,
    PROPS_RECTS,
    preloadAll,
    getAtlas,
    getSprite,
    getPortraitSrc,
    getAvatarSrc,
    drawIconToCanvas,
    drawCharacterPixel,
    drawAfterimagePixel,
    drawMonsterPixel,
    drawDropPixel,
    drawSelectBackdropDiorama
  };
})(typeof window !== "undefined" ? window : globalThis);
