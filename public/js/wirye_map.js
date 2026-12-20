/**
 * 소설게임 — 송파구 위례동 컴팩트 브롤 오픈월드 (21,600 x 21,600 · 기존 대비 2/3 축소 + 엄폐물 배치)
 * - 1024x1024 공간 해시 그리드(22x22 셀) 기반 실시간 뷰포트 컬링 & O(1) 충돌 판정
 * - 브롤스타즈 스타일의 다층 엄폐물(파괴 가능 벽돌벽·나무상자·화단 & 파괴 불가 철제 블록)을 맵 전역·핵심 전장에 배치
 * - IMG_4796.jpeg 위례동 배치('학' 위례솔중 ~ 스타필드시티 ~ 휴먼링/호수공원 ~ 트랜짓몰 ~ '중' 중앙광장 ~ 창곡천/남위례역)
 * - 맵 캔버스 위 지역/건물 이름표는 오직 3개('위례솔중학교', '위례 중앙광장', '스타필드시티')만 표시
 */
(function (global) {
  "use strict";

  const MAP_SCALE = 0.302; // 9660 / 32000 (기존 21600x21600 대비 면적 정확히 1/5 축소)
  const WORLD_W = 9660;
  const WORLD_H = 9660;
  const CELL = 512;
  const GRID_N = 19; // 19 * 512 = 9728 >= 9660
  const sc = (v) => Math.round(v * MAP_SCALE);

  // '학' 위례솔중학교 운동장(좌하단) & '중' 위례 중앙광장 바닥분수(상중앙)
  const SPAWN_X = sc(7200);  // 4860
  const SPAWN_Y = sc(27800); // 18765
  const BOSS_X = sc(18800);  // 12690
  const BOSS_Y = sc(10900);  // 7358

  const BUILDINGS = []; // { id, x, y, w, h, roof, wall, style, label, isCover, indestructible, maxHp, hp, destroyed, respawnAt, hitFlash, shakeTimer, crackSeed, stamp }
  const PADS = [];      // { x, y, w, h, playground, stamp }
  const TREES = [];     // { x, y, r, stamp }
  const ROADS = [];     // { pts, width, sixLane, minX, minY, maxX, maxY }
  const damagedBuildings = new Set();

  const bldGrid = Array.from({ length: GRID_N * GRID_N }, () => []);
  const padGrid = Array.from({ length: GRID_N * GRID_N }, () => []);
  const treeGrid = Array.from({ length: GRID_N * GRID_N }, () => []);

  function insertRectToGrid(grid, item, x, y, w, h) {
    const cx0 = Math.max(0, Math.floor(x / CELL));
    const cy0 = Math.max(0, Math.floor(y / CELL));
    const cx1 = Math.min(GRID_N - 1, Math.floor((x + w) / CELL));
    const cy1 = Math.min(GRID_N - 1, Math.floor((y + h) / CELL));
    for (let cy = cy0; cy <= cy1; cy++) {
      const row = cy * GRID_N;
      for (let cx = cx0; cx <= cx1; cx++) {
        grid[row + cx].push(item);
      }
    }
  }

  function addRoad(pts, width, sixLane) {
    const scaledPts = pts.map(([x, y]) => [sc(x), sc(y)]);
    const scaledW = Math.max(38, Math.round(width * 0.44));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of scaledPts) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    const pad = scaledW + 40;
    ROADS.push({ pts: scaledPts, width: scaledW, sixLane: !!sixLane, minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad });
  }

  function computeBuildingMaxHp(w, h, style) {
    if (style === "cover_iron") return 9999;
    if (style === "cover_wall") return Math.max(320, Math.min(480, Math.round((w * h) / 14)));
    if (style === "cover_crate") return Math.max(220, Math.min(320, Math.round((w * h) / 11)));
    if (style === "cover_hedge") return Math.max(240, Math.min(360, Math.round((w * h) / 13)));
    if (style === "starfield") return 1800;
    if (style === "station") return 1500;
    if (style === "school") return 1100;
    if (style === "terrace_right" || style === "terrace_left") return 1200;
    return Math.max(550, Math.min(1000, Math.round((w * h) / 130)));
  }

  function addBldRaw(x, y, w, h, roof, wall, style, label) {
    const id = BUILDINGS.length;
    const st = style || "apt";
    const isCover = st === "cover_wall" || st === "cover_crate" || st === "cover_iron" || st === "cover_hedge";
    const indestructible = st === "cover_iron";
    const maxHp = computeBuildingMaxHp(w, h, st);
    const b = {
      id,
      x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), roof, wall,
      style: st,
      label: label || "",
      isCover,
      indestructible,
      maxHp,
      hp: maxHp,
      destroyed: false,
      respawnAt: 0,
      hitFlash: 0,
      shakeTimer: 0,
      crackSeed: ((id * 2654435761) >>> 0) % 997,
      stamp: 0
    };
    BUILDINGS.push(b);
    insertRectToGrid(bldGrid, b, b.x - 30, b.y - 30, b.w + 60, b.h + 60);
    return b;
  }

  function addBld(x, y, w, h, roof, wall, style, label) {
    return addBldRaw(sc(x), sc(y), sc(w), sc(h), roof, wall, style, label);
  }

  function addPad(x, y, w, h, hasPlayground) {
    const p = { x: sc(x), y: sc(y), w: sc(w), h: sc(h), playground: !!hasPlayground, stamp: 0 };
    PADS.push(p);
    insertRectToGrid(padGrid, p, p.x, p.y, p.w, p.h);
  }

  function addTree(x, y, r) {
    const rad = Math.max(12, Math.round((r || 22) * 0.55));
    const t = { x: sc(x), y: sc(y), r: rad, stamp: 0 };
    TREES.push(t);
    insertRectToGrid(treeGrid, t, t.x - rad * 2, t.y - rad * 2, rad * 4, rad * 4);
  }

  function addAptCluster(px, py, cols, rows, bw, bh, gx, gy, roof, wall, hasPlayground) {
    const totalW = cols * bw + (cols - 1) * gx + 140;
    const totalH = rows * bh + (rows - 1) * gy + 180;
    addPad(px - 70, py - 70, totalW, totalH, hasPlayground);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const staggerY = (c % 2 === 1 && rows > 1) ? 26 : 0;
        addBld(
          px + c * (bw + gx),
          py + r * (bh + gy) + staggerY,
          bw,
          bh,
          roof || "#64748B",
          wall || "#E2E8F0",
          "apt"
        );
      }
    }
    // 단지 주변 가로수
    addTree(px - 40, py - 40, 22);
    addTree(px + totalW - 100, py - 40, 22);
    addTree(px - 40, py + totalH - 100, 22);
  }

  // ===========================================================================
  // 1. 도로망 정의 (IMG_4796.jpeg 전체 + 동서 외곽, 정사각형 21600x21600 축소 적용)
  // ===========================================================================
  addRoad([[0, 12800], [32000, 12800]], 110, true);                                       // 위례중앙로
  addRoad([[0, 7800], [32000, 7800]], 96, true);                                         // 위례순환로
  addRoad([[14600, 0], [10400, 7800], [10400, 19800], [8200, 23800], [0, 27600]], 112, true); // 위례대로
  addRoad([[15600, 7800], [15600, 13400], [15780, 15200], [15600, 20600]], 74, false);   // 위례광장로(서)
  addRoad([[22000, 2200], [22000, 13400], [21820, 15200], [22000, 20600]], 74, false);   // 트랜짓몰 동측 병행도로
  addRoad([[26400, 0], [26600, 18200], [24400, 24800], [23000, 32000]], 104, true);      // 위례서로
  addRoad([[4400, 0], [4400, 17800], [2800, 22400], [2000, 32000]], 84, false);          // 위례동로(서)
  addRoad([[1600, 31600], [11400, 28600], [16400, 24800]], 86, false);                   // 위례북로
  addRoad([[4400, 18200], [32000, 18200]], 76, false);                                   // 중간 가로 연결로
  addRoad([[8200, 24800], [32000, 24800]], 84, false);                                   // 하부 가로 연결로
  addRoad([[12000, 29200], [32000, 29200]], 80, false);                                  // 최남단 연결로

  // ===========================================================================
  // 2. 핵심 랜드마크 건물 (오직 3개만 라벨 보유: 위례솔중학교, 스타필드시티, 위례 중앙광장)
  // ===========================================================================
  // 2-1. 좌하단 '학' 위례솔중학교 + 체육관 + 인접 초등학교 실루엣 (SPAWN 7200, 27800 비충돌)
  addBld(6250, 26650, 1180, 260, "#475569", "#CBD5E1", "school", "위례솔중학교");
  addBld(6250, 26910, 240, 220, "#475569", "#CBD5E1", "school");
  addBld(5820, 27050, 340, 380, "#334155", "#94A3B8", "school");
  addBld(4950, 27650, 560, 240, "#52525B", "#E2E8F0", "school"); // 인접 초등학교 실루엣

  // 2-2. 좌중단 스타필드시티 위례
  addBld(7650, 16260, 1450, 1180, "#334155", "#E2E8F0", "starfield", "스타필드시티");

  // 2-3. 최상단 남위례역 고가 역사 (라벨 없음)
  addBld(17600, 720, 2400, 620, "#1E3A8A", "#DBEAFE", "station");

  // 2-4. 위례 중앙광장 코너 상업타워 & 트랜짓몰 양옆 테라스 상가
  // (x=17700..19900 보행몰과 x=17400..20200 중앙광장 완전 비충돌!)
  addBld(16120, 9100, 980, 1300, "#1E3A8A", "#E2E8F0", "terrace_right");
  addBld(16120, 10680, 980, 1300, "#0F766E", "#CCFBF1", "terrace_right");
  addBld(20500, 9100, 980, 1300, "#9F1239", "#FFE4E6", "terrace_left");
  addBld(20500, 10680, 980, 1300, "#B45309", "#FEF3C7", "terrace_left");

  // 트랜짓몰 남측 스트리트 테라스 상가
  addBld(16180, 13550, 1220, 1350, "#0F766E", "#CCFBF1", "terrace_right");
  addBld(20200, 13550, 1220, 1350, "#1D4ED8", "#DBEAFE", "terrace_left");

  addBld(16180, 15300, 1220, 1400, "#B45309", "#FEF3C7", "terrace_right");
  addBld(20200, 15300, 1220, 1400, "#7C2D12", "#FFEDD5", "terrace_left");

  addBld(16180, 18750, 1220, 1300, "#0369A1", "#E0F2FE", "terrace_right");
  addBld(20200, 18750, 1220, 1300, "#4338CA", "#E0E7FF", "terrace_left");

  // ===========================================================================
  // 3. 전 구역 한국형 아파트 단지 (동·서·남·북 32000x32000 전역 밀도 배치)
  // ===========================================================================
  // 북부 블록 (y < 7800)
  addAptCluster(800, 900, 3, 4, 640, 260, 280, 320, "#64748B", "#E2E8F0", true);
  addAptCluster(800, 4200, 3, 4, 640, 260, 280, 320, "#52525B", "#E4E4E7", false);
  addAptCluster(5200, 1200, 4, 3, 720, 280, 300, 340, "#64748B", "#E2E8F0", true);
  addAptCluster(5200, 4200, 3, 3, 720, 280, 320, 340, "#57534E", "#E7E5E4", false);
  addAptCluster(12800, 1600, 2, 2, 760, 280, 320, 340, "#64748B", "#E2E8F0", false);
  addAptCluster(20600, 1500, 3, 3, 720, 280, 300, 340, "#64748B", "#E2E8F0", true);
  addAptCluster(27400, 1100, 3, 4, 720, 280, 300, 340, "#52525B", "#E4E4E7", true);
  addAptCluster(27400, 4600, 3, 3, 720, 280, 300, 340, "#64748B", "#E2E8F0", false);

  // 중북부 블록 (y = 8400..12200)
  addAptCluster(800, 8600, 3, 4, 640, 260, 280, 320, "#64748B", "#E2E8F0", false);
  addAptCluster(5200, 8600, 4, 4, 700, 260, 280, 320, "#52525B", "#E4E4E7", true);
  addAptCluster(11200, 8600, 3, 4, 660, 260, 260, 320, "#64748B", "#E2E8F0", false);
  addAptCluster(22800, 8600, 3, 4, 680, 260, 280, 320, "#64748B", "#E2E8F0", true);
  addAptCluster(27400, 8600, 3, 4, 720, 260, 300, 320, "#57534E", "#E7E5E4", false);

  // 중남부 블록 (y = 13400..20200)
  addAptCluster(800, 13600, 3, 4, 640, 260, 280, 320, "#52525B", "#E4E4E7", true);
  addAptCluster(5200, 13600, 4, 3, 700, 260, 280, 320, "#64748B", "#E2E8F0", false);
  addAptCluster(11200, 13600, 3, 4, 660, 260, 280, 320, "#52525B", "#E4E4E7", true);
  addAptCluster(11200, 18750, 3, 2, 660, 260, 280, 280, "#64748B", "#E2E8F0", false);
  addAptCluster(22800, 13600, 3, 4, 680, 260, 280, 320, "#64748B", "#E2E8F0", false);
  addAptCluster(22800, 18750, 2, 2, 680, 260, 300, 280, "#52525B", "#E4E4E7", false);
  addAptCluster(27400, 13600, 3, 4, 720, 260, 300, 320, "#64748B", "#E2E8F0", true);
  addAptCluster(27400, 18800, 3, 4, 720, 280, 300, 340, "#57534E", "#E7E5E4", true);

  // 남부 블록 (y = 18800..28600 & 최남단)
  addAptCluster(700, 18900, 2, 5, 680, 260, 280, 340, "#64748B", "#E2E8F0", false);
  addAptCluster(10800, 25400, 4, 3, 720, 280, 320, 340, "#57534E", "#E7E5E4", true);
  addAptCluster(17400, 25400, 4, 3, 720, 280, 320, 340, "#64748B", "#E2E8F0", false);
  addAptCluster(24600, 25400, 4, 3, 740, 280, 320, 340, "#52525B", "#E4E4E7", true);
  addAptCluster(3600, 29700, 4, 2, 720, 260, 320, 300, "#64748B", "#E2E8F0", false);
  addAptCluster(13200, 29800, 5, 2, 760, 260, 340, 300, "#64748B", "#E2E8F0", true);
  addAptCluster(24200, 29800, 4, 2, 760, 260, 340, 300, "#52525B", "#E4E4E7", false);

  // 주요 공원/거리 가로수 등록
  [
    [12200, 21400], [13400, 21300], [16600, 21350], [19200, 21400], [21800, 21500],
    [12400, 23800], [16800, 23900], [19600, 23800], [22200, 23750],
    [5900, 28400], [8350, 27300], [17650, 9300], [19950, 9300],
    [18100, 14200], [19500, 14200], [18100, 16200], [19500, 16200],
    [18100, 19400], [19500, 19400], [12800, 4500], [24200, 4500],
    [9700, 9600], [9700, 11800], [9700, 15200], [25900, 9800], [25900, 15200]
  ].forEach(([tx, ty]) => addTree(tx, ty, 24));

  // ===========================================================================
  // 3b. 브롤스타즈 스타일 엄폐물 배치 (고정 시드 해시 · 스폰/보스/수역 자동 회피)
  // ===========================================================================
  const COVER_EXCLUSIONS = [
    // 위례솔중학교 안전 거점 & 중앙광장 보스 분수/스폰
    { x: SPAWN_X, y: SPAWN_Y, r: 136 },
    { x: BOSS_X, y: BOSS_Y, r: 157 },
    { x: BOSS_X, y: BOSS_Y + 290, r: 90 },
    // 중앙광장 레이드전 스폰 & 마물 거점
    { x: 5358, y: 3291, r: 90 }, { x: 5993, y: 3291, r: 90 },
    { x: 5675, y: 2943, r: 72 }, { x: 5675, y: 3562, r: 72 },
    { x: 5449, y: 3064, r: 72 }, { x: 5902, y: 3064, r: 72 },
    { x: 5449, y: 3517, r: 72 }, { x: 5902, y: 3517, r: 72 },
    // 위례솔 마정석 공성전 스폰, 마정석 & 제어기
    { x: 2177, y: 8395, r: 130 }, { x: 2177, y: 8217, r: 84 },
    { x: 2482, y: 8395, r: 84 }, { x: 2177, y: 8694, r: 84 },
    { x: 1881, y: 8419, r: 90 }, { x: 2400, y: 8256, r: 90 },
    { x: 2445, y: 8618, r: 78 }, { x: 1932, y: 8634, r: 78 },
    // 성좌 유물 밀수전 본진, 스폰 & 유물 거점
    { x: 5675, y: 5268, r: 119 }, { x: 5675, y: 4513, r: 119 },
    { x: 5675, y: 4890, r: 78 }, { x: 5358, y: 4890, r: 72 },
    { x: 5992, y: 4890, r: 72 }, { x: 5419, y: 4573, r: 72 },
    { x: 5932, y: 4573, r: 72 }, { x: 5419, y: 5192, r: 72 },
    { x: 5932, y: 5192, r: 72 },
    // 밤의 축제 추격전 스폰 & 옥수수 거점
    { x: 2528, y: 5337, r: 90 }, { x: 1947, y: 5132, r: 90 },
    { x: 2528, y: 4815, r: 90 }, { x: 2838, y: 5117, r: 90 },
    { x: 2415, y: 5539, r: 90 }, { x: 2023, y: 5147, r: 72 },
    { x: 2219, y: 5358, r: 72 }, { x: 2762, y: 5319, r: 72 },
    { x: 2822, y: 5087, r: 72 }
  ];

  const COVER_STYLES = {
    cover_wall: { roof: "#C2410C", wall: "#7C2D12" },
    cover_crate: { roof: "#D97706", wall: "#92400E" },
    cover_iron: { roof: "#64748B", wall: "#334155" },
    cover_hedge: { roof: "#15803D", wall: "#64748B" }
  };

  function canPlaceCover(x, y, w, h, clearance = 52) {
    if (x < 120 || y < 120 || x + w > WORLD_W - 120 || y + h > WORLD_H - 120) return false;
    // 창곡천 수역 & 호수공원 연못 수역 제외
    if (x < sc(25600) && x + w > sc(11500) && y < sc(6500) && y + h > sc(4950)) return false;
    const cx = x + w * 0.5, cy = y + h * 0.5;
    if (Math.hypot((cx - sc(14800)) / 412, (cy - sc(22600)) / 188) < 1.12) return false;

    for (let i = 0; i < COVER_EXCLUSIONS.length; i++) {
      const ex = COVER_EXCLUSIONS[i];
      const nearX = Math.max(x - 16, Math.min(ex.x, x + w + 16));
      const nearY = Math.max(y - 16, Math.min(ex.y, y + h + 16));
      const dx = ex.x - nearX, dy = ex.y - nearY;
      if (dx * dx + dy * dy <= ex.r * ex.r) return false;
    }

    const pad = Math.max(0, Number(clearance) || 0);
    const gx0 = Math.max(0, Math.floor((x - pad - 30) / CELL));
    const gy0 = Math.max(0, Math.floor((y - pad - 30) / CELL));
    const gx1 = Math.min(GRID_N - 1, Math.floor((x + w + pad + 30) / CELL));
    const gy1 = Math.min(GRID_N - 1, Math.floor((y + h + pad + 30) / CELL));
    for (let gy = gy0; gy <= gy1; gy++) {
      const row = gy * GRID_N;
      for (let gx = gx0; gx <= gx1; gx++) {
        const bucket = bldGrid[row + gx];
        for (let i = 0; i < bucket.length; i++) {
          const b = bucket[i];
          if (x - pad < b.x + b.w && x + w + pad > b.x && y - pad < b.y + b.h && y + h + pad > b.y) {
            return false;
          }
        }
      }
    }
    return true;
  }

  function addCover(x, y, w, h, style = "cover_wall", clearance = 52) {
    if (!canPlaceCover(x, y, w, h, clearance)) return null;
    const pal = COVER_STYLES[style] || COVER_STYLES.cover_wall;
    return addBldRaw(x, y, w, h, pal.roof, pal.wall, style, "");
  }

  function addCoverL(x, y, flipX, flipY, style = "cover_wall", clearance = 52) {
    if (!canPlaceCover(x, y, 92, 84, clearance)) return false;
    const pal = COVER_STYLES[style] || COVER_STYLES.cover_wall;
    const hx = x;
    const hy = flipY ? y + 42 : y;
    const vx = flipX ? x + 50 : x;
    const vy = flipY ? y : y + 42;
    addBldRaw(hx, hy, 92, 42, pal.roof, pal.wall, style, "");
    addBldRaw(vx, vy, 42, 42, pal.roof, pal.wall, style, "");
    return true;
  }

  // 1) 위례 중앙광장 (BOSS_X = 12690, BOSS_Y = 7358) 대칭 엄폐 진형
  addCoverL(BOSS_X - 420, BOSS_Y - 380, false, false, "cover_wall", 76);
  addCoverL(BOSS_X + 328, BOSS_Y - 380, true, false, "cover_wall", 76);
  addCoverL(BOSS_X - 420, BOSS_Y + 296, false, true, "cover_wall", 76);
  addCoverL(BOSS_X + 328, BOSS_Y + 296, true, true, "cover_wall", 76);
  addCover(BOSS_X - 500, BOSS_Y - 190, 54, 54, "cover_iron", 76);
  addCover(BOSS_X - 500, BOSS_Y + 136, 54, 54, "cover_iron", 76);
  addCover(BOSS_X + 446, BOSS_Y - 190, 54, 54, "cover_iron", 76);
  addCover(BOSS_X + 446, BOSS_Y + 136, 54, 54, "cover_iron", 76);
  addCover(BOSS_X - 54, BOSS_Y - 520, 108, 42, "cover_wall", 76);
  addCover(BOSS_X - 54, BOSS_Y + 470, 108, 42, "cover_wall", 76);
  for (const [dx, dy] of [[-680, -340], [620, -340], [-680, 290], [620, 290]]) {
    addCover(BOSS_X + dx, BOSS_Y + dy, 46, 46, "cover_crate", 76);
    addCover(BOSS_X + dx + 48, BOSS_Y + dy, 46, 46, "cover_crate", 0);
  }
  for (const [dx, dy] of [[-700, -48], [604, -48], [-48, -680], [-48, 638]]) {
    addCover(BOSS_X + dx, BOSS_Y + dy, 96, 42, "cover_hedge", 76);
  }

  // 2) 위례솔중학교 외곽 & 마정석 공성전 엄폐 진형 (SPAWN_X = 4860, SPAWN_Y = 18765)
  addCoverL(SPAWN_X - 360, SPAWN_Y - 300, false, false, "cover_wall", 76);
  addCoverL(SPAWN_X + 268, SPAWN_Y - 300, true, false, "cover_wall", 76);
  addCoverL(SPAWN_X - 360, SPAWN_Y + 216, false, true, "cover_wall", 76);
  addCoverL(SPAWN_X + 268, SPAWN_Y + 216, true, true, "cover_wall", 76);
  addCover(SPAWN_X - 460, SPAWN_Y - 22, 42, 92, "cover_hedge", 76);
  addCover(SPAWN_X + 418, SPAWN_Y - 22, 42, 92, "cover_hedge", 76);
  addCover(SPAWN_X + 510, SPAWN_Y + 280, 54, 54, "cover_iron", 76);
  addCover(SPAWN_X - 564, SPAWN_Y + 280, 54, 54, "cover_iron", 76);
  addCover(SPAWN_X - 54, SPAWN_Y + 460, 108, 42, "cover_crate", 76);
  addCover(SPAWN_X - 54, SPAWN_Y - 500, 108, 42, "cover_crate", 76);

  // 3) 위례 트랜짓몰 & 성좌 유물 밀수전 전장 (BOSS_X = 12690, cy = 10935)
  addCover(12690 - 220, 10935 - 26, 54, 54, "cover_iron", 76);
  addCover(12690 + 166, 10935 - 26, 54, 54, "cover_iron", 76);
  addCoverL(12690 - 380, 10935 - 420, false, false, "cover_wall", 76);
  addCoverL(12690 + 288, 10935 - 420, true, false, "cover_wall", 76);
  addCoverL(12690 - 380, 10935 + 336, false, true, "cover_wall", 76);
  addCoverL(12690 + 288, 10935 + 336, true, true, "cover_wall", 76);
  for (let y = 2600; y <= 13500; y += 380) {
    const mod = Math.floor(y / 380) % 3;
    const style = mod === 0 ? "cover_hedge" : mod === 1 ? "cover_wall" : "cover_crate";
    addCover(BOSS_X - 460, y, 86, 42, style, 82);
    addCover(BOSS_X + 374, y + 60, 86, 42, style, 82);
    if (mod === 2) addCover(BOSS_X - 24, y + 180, 52, 52, "cover_iron", 82);
  }

  // 4) 스타필드시티 골프장 & 밤의 축제 추격전 구역 (x: 3450..6400, y: 10800..12400)
  for (let gx = 3520; gx <= 4680; gx += 380) {
    for (let gy = 11060; gy <= 11960; gy += 360) {
      const idx = Math.floor((gx + gy) / 360) % 4;
      if (idx === 0) addCoverL(gx, gy, false, false, "cover_wall", 84);
      else if (idx === 1) addCover(gx, gy, 52, 52, "cover_iron", 84);
      else if (idx === 2) addCover(gx, gy, 92, 42, "cover_hedge", 84);
      else addCover(gx, gy, 46, 46, "cover_crate", 84);
    }
  }
  for (let px = 5280; px <= 6160; px += 340) {
    addCover(px, 11880, 88, 42, "cover_wall", 84);
    addCover(px + 120, 12220, 52, 52, "cover_iron", 84);
  }
  addCoverL(6040, 11120, true, false, "cover_wall", 80);
  addCoverL(5100, 10880, false, false, "cover_wall", 80);

  // 5) 위례 휴먼링 & 호수공원 (x: 7400..15800, y: 14100..16400)
  for (let x = 7600; x <= 15600; x += 620) {
    const pick = Math.floor(x / 620) % 3;
    addCover(x, 14350, 92, 42, pick === 0 ? "cover_hedge" : "cover_wall", 88);
    addCover(x + 220, 16120, 88, 42, pick === 1 ? "cover_crate" : "cover_hedge", 88);
  }

  // 6) 맵 전역 브롤스타즈 엄폐물 자동 배치 (420px 셀 · 결정론적 해시 · 최소 96px 통로 확보)
  for (let gy = 420; gy <= WORLD_H - 420; gy += 420) {
    for (let gx = 420; gx <= WORLD_W - 420; gx += 420) {
      let h = ((gx * 73856093) ^ (gy * 19349663) ^ 0x517cc1b7) >>> 0;
      if ((h % 100) >= 55) continue;
      const ox = gx + (((h >>> 8) % 120) - 60);
      const oy = gy + (((h >>> 16) % 120) - 60);
      const kind = (h >>> 24) % 6;
      if (kind === 0) {
        addCover(ox, oy, 92, 42, "cover_wall", 96);
      } else if (kind === 1) {
        addCover(ox, oy, 42, 92, "cover_wall", 96);
      } else if (kind === 2) {
        addCoverL(ox, oy, ((h >>> 4) & 1) === 1, ((h >>> 5) & 1) === 1, "cover_wall", 96);
      } else if (kind === 3) {
        if (canPlaceCover(ox, oy, 94, 46, 96)) {
          addBldRaw(ox, oy, 46, 46, COVER_STYLES.cover_crate.roof, COVER_STYLES.cover_crate.wall, "cover_crate", "");
          addBldRaw(ox + 48, oy, 46, 46, COVER_STYLES.cover_crate.roof, COVER_STYLES.cover_crate.wall, "cover_crate", "");
        }
      } else if (kind === 4) {
        if (((h >>> 6) & 1) === 0) addCover(ox, oy, 88, 42, "cover_hedge", 96);
        else addCover(ox, oy, 42, 88, "cover_hedge", 96);
      } else {
        addCover(ox, oy, 52, 52, "cover_iron", 96);
      }
    }
  }

  // ===========================================================================
  // 4. 실시간 뷰포트 렌더링 헬퍼 & 패턴 캐시
  // ===========================================================================
  let grassPattern = null;
  let turfPattern = null;
  let trackPattern = null;
  let sandPattern = null;
  let plazaPattern = null;
  let mallPattern = null;
  let waterPattern = null;
  let sidewalkPattern = null;
  let miniCanvasCache = null;
  let frameStamp = 1;
  const treeSpriteCache = new Map();
  const TILE = 512;
  const TILE_PAD = 1;
  const MAX_TILES = 64;
  const tileCache = new Map();

  function makePatternCanvas(w, h, drawFn) {
    if (typeof document === "undefined") return null;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    g.imageSmoothingEnabled = false;
    drawFn(g, w, h);
    return c;
  }

  function ensureGrassPattern(ctx) {
    if (grassPattern) return grassPattern;
    const pc = makePatternCanvas(64, 64, (pctx) => {
      pctx.fillStyle = "#4E7A51";
      pctx.fillRect(0, 0, 64, 64);
      pctx.fillStyle = "#48724B";
      pctx.fillRect(32, 0, 32, 32);
      pctx.fillRect(0, 32, 32, 32);
      // Organic tufted grass patches & 2px pixel blades
      const tufts = [
        [6, 8], [22, 16], [42, 6], [54, 24],
        [14, 38], [28, 52], [44, 42], [58, 56],
        [10, 24], [38, 22], [20, 4], [52, 40]
      ];
      for (let i = 0; i < tufts.length; i++) {
        const [tx, ty] = tufts[i];
        pctx.fillStyle = i % 2 === 0 ? "#436B46" : "#568559";
        pctx.fillRect(tx, ty, 6, 3);
        pctx.fillStyle = "#679A6A";
        pctx.fillRect(tx + 1, ty - 2, 2, 2);
        pctx.fillRect(tx + 4, ty - 1, 1, 2);
      }
      // Subtle clover / wildflower specks
      pctx.fillStyle = "#76AC78";
      pctx.fillRect(18, 28, 2, 2);
      pctx.fillRect(49, 14, 2, 2);
      pctx.fillStyle = "#D9F99D";
      pctx.fillRect(19, 28, 1, 1);
      pctx.fillStyle = "#E2E8F0";
      pctx.fillRect(50, 50, 2, 1);
    });
    if (!pc) return null;
    grassPattern = ctx.createPattern(pc, "repeat");
    return grassPattern;
  }

  function ensureTurfPattern(ctx) {
    if (turfPattern) return turfPattern;
    const pc = makePatternCanvas(128, 64, (g) => {
      g.fillStyle = "#488649";
      g.fillRect(0, 0, 64, 64);
      g.fillStyle = "#559756";
      g.fillRect(64, 0, 64, 64);
      // Crisp mowed pixel turf grain
      for (let y = 2; y < 64; y += 8) {
        for (let x = 4; x < 128; x += 12) {
          g.fillStyle = x < 64 ? "#3F7840" : "#4A884B";
          g.fillRect(x, y, 4, 2);
          g.fillStyle = x < 64 ? "#569657" : "#64A865";
          g.fillRect(x + 5, y + 3, 3, 1);
        }
      }
    });
    if (!pc) return null;
    turfPattern = ctx.createPattern(pc, "repeat");
    return turfPattern;
  }

  function ensureTrackPattern(ctx) {
    if (trackPattern) return trackPattern;
    const pc = makePatternCanvas(64, 64, (g) => {
      g.fillStyle = "#B85C4B";
      g.fillRect(0, 0, 64, 64);
      for (let y = 3; y < 64; y += 8) {
        for (let x = 2; x < 64; x += 10) {
          const sx = (x + y * 3) % 60;
          g.fillStyle = (x + y) % 16 < 8 ? "#A34D3E" : "#C96A58";
          g.fillRect(sx, y, 3, 2);
        }
      }
    });
    if (!pc) return null;
    trackPattern = ctx.createPattern(pc, "repeat");
    return trackPattern;
  }

  function ensureSandPattern(ctx) {
    if (sandPattern) return sandPattern;
    const pc = makePatternCanvas(64, 64, (g) => {
      g.fillStyle = "#C4B59B";
      g.fillRect(0, 0, 64, 64);
      const pts = [[6, 8], [18, 22], [32, 10], [48, 28], [12, 46], [36, 40], [54, 52], [24, 56]];
      for (let i = 0; i < pts.length; i++) {
        g.fillStyle = i % 2 === 0 ? "#B3A387" : "#D3C6AF";
        g.fillRect(pts[i][0], pts[i][1], 4, 2);
      }
    });
    if (!pc) return null;
    sandPattern = ctx.createPattern(pc, "repeat");
    return sandPattern;
  }

  function ensurePlazaPattern(ctx) {
    if (plazaPattern) return plazaPattern;
    const pc = makePatternCanvas(64, 64, (g) => {
      g.fillStyle = "#E5DFD3";
      g.fillRect(0, 0, 64, 64);
      const tiles = [
        [0, 0, "#EAE4D9"], [32, 0, "#DFD8CA"],
        [0, 32, "#DDD6C7"], [32, 32, "#E7E1D5"]
      ];
      for (const [tx, ty, col] of tiles) {
        g.fillStyle = col;
        g.fillRect(tx, ty, 32, 32);
        // Beveled limestone top-left rim + mortar joint
        g.fillStyle = "#F4F0E8";
        g.fillRect(tx + 1, ty + 1, 29, 2);
        g.fillRect(tx + 1, ty + 1, 2, 29);
        g.fillStyle = "#C2B9A8";
        g.fillRect(tx, ty + 30, 32, 2);
        g.fillRect(tx + 30, ty, 2, 32);
      }
    });
    if (!pc) return null;
    plazaPattern = ctx.createPattern(pc, "repeat");
    return plazaPattern;
  }

  function ensureMallPattern(ctx) {
    if (mallPattern) return mallPattern;
    const pc = makePatternCanvas(64, 64, (g) => {
      g.fillStyle = "#D6CFC2";
      g.fillRect(0, 0, 64, 64);
      for (let ty = 0; ty < 64; ty += 32) {
        for (let tx = 0; tx < 64; tx += 32) {
          g.fillStyle = ((tx + ty) / 32) % 2 === 0 ? "#DBD4C7" : "#CFC7B9";
          g.fillRect(tx, ty, 32, 32);
          g.fillStyle = "#E7E1D6";
          g.fillRect(tx + 1, ty + 1, 29, 1);
          g.fillStyle = "#B8B0A0";
          g.fillRect(tx, ty + 31, 32, 1);
          g.fillRect(tx + 31, ty, 1, 32);
        }
      }
    });
    if (!pc) return null;
    mallPattern = ctx.createPattern(pc, "repeat");
    return mallPattern;
  }

  function ensureWaterPattern(ctx) {
    if (waterPattern) return waterPattern;
    const pc = makePatternCanvas(64, 64, (g) => {
      g.fillStyle = "#0EA5E9";
      g.fillRect(0, 0, 64, 64);
      g.fillStyle = "#0284C7";
      g.fillRect(0, 14, 64, 4);
      g.fillRect(0, 44, 64, 4);
      g.fillStyle = "#38BDF8";
      g.fillRect(8, 10, 18, 3);
      g.fillRect(36, 40, 20, 3);
      g.fillStyle = "#BAE6FD";
      g.fillRect(14, 10, 6, 2);
      g.fillRect(42, 40, 7, 2);
    });
    if (!pc) return null;
    waterPattern = ctx.createPattern(pc, "repeat");
    return waterPattern;
  }

  function ensureSidewalkPattern(ctx) {
    if (sidewalkPattern) return sidewalkPattern;
    const pc = makePatternCanvas(48, 48, (g) => {
      g.fillStyle = "#B8C2CC";
      g.fillRect(0, 0, 48, 48);
      for (let y = 0; y < 48; y += 24) {
        for (let x = 0; x < 48; x += 24) {
          g.fillStyle = ((x + y) / 24) % 2 === 0 ? "#C1CBD5" : "#B2BCC7";
          g.fillRect(x, y, 24, 24);
          g.fillStyle = "#D4DCE4";
          g.fillRect(x + 1, y + 1, 21, 1);
          g.fillStyle = "#9BA6B2";
          g.fillRect(x, y + 23, 24, 1);
          g.fillRect(x + 23, y, 1, 24);
        }
      }
    });
    if (!pc) return null;
    sidewalkPattern = ctx.createPattern(pc, "repeat");
    return sidewalkPattern;
  }

  function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }

  function drawCrosswalk(ctx, x, y, w, h, vertical) {
    ctx.fillStyle = "#E2E8F0";
    if (vertical) {
      for (let py = y; py < y + h; py += 16) {
        ctx.fillStyle = "rgba(15, 23, 42, 0.22)";
        ctx.fillRect(x, py + 1, w, 9);
        ctx.fillStyle = "#F8FAFC";
        ctx.fillRect(x, py, w, 9);
      }
    } else {
      for (let px = x; px < x + w; px += 16) {
        ctx.fillStyle = "rgba(15, 23, 42, 0.22)";
        ctx.fillRect(px + 1, y, 9, h);
        ctx.fillStyle = "#F8FAFC";
        ctx.fillRect(px, y, 9, h);
      }
    }
  }

  function getCachedTreeSprite(r) {
    const key = Math.round(r);
    let cached = treeSpriteCache.get(key);
    if (cached) return cached;
    const pad = 10;
    const cw = (key + pad) * 2;
    const ch = (key + pad) * 2 + 12;
    const cx = key + pad;
    const cy = key + pad;
    const cvs = makePatternCanvas(cw, ch, (g) => {
      const fillEll = (ex, ey, rx, ry, col) => {
        g.fillStyle = col;
        g.beginPath();
        g.ellipse(ex, ey, rx, ry, 0, 0, Math.PI * 2);
        g.fill();
      };
      // Grounded shadow
      fillEll(cx + 3, cy + key + 3, key * 0.95, key * 0.36, "rgba(15, 23, 42, 0.26)");
      // Outlined bark trunk with root flare
      g.fillStyle = "#181425";
      g.fillRect(cx - 7, cy + 4, 14, key + 2);
      g.fillRect(cx - 9, cy + key + 2, 18, 5);
      g.fillStyle = "#5C2809";
      g.fillRect(cx - 5, cy + 5, 10, key);
      g.fillStyle = "#78350F";
      g.fillRect(cx - 4, cy + 5, 6, key);
      g.fillStyle = "#92400E";
      g.fillRect(cx - 3, cy + 7, 3, key - 4);
      // Leaf canopy outer dark ink outline (#181425)
      fillEll(cx - key * 0.42, cy - 1, key * 0.62 + 2, key * 0.56 + 2, "#181425");
      fillEll(cx + key * 0.42, cy - 1, key * 0.62 + 2, key * 0.56 + 2, "#181425");
      fillEll(cx, cy - key * 0.36, key * 0.78 + 2, key * 0.68 + 2, "#181425");
      fillEll(cx, cy + 2, key * 0.85 + 2, key * 0.56 + 2, "#181425");
      // Deep shade canopy clusters
      fillEll(cx - key * 0.42, cy - 1, key * 0.62, key * 0.56, "#14532D");
      fillEll(cx + key * 0.42, cy - 1, key * 0.62, key * 0.56, "#14532D");
      fillEll(cx, cy + 2, key * 0.85, key * 0.56, "#166534");
      // Mid vibrant green leaf clusters
      fillEll(cx - key * 0.34, cy - key * 0.14, key * 0.48, key * 0.44, "#16A34A");
      fillEll(cx + key * 0.28, cy - key * 0.12, key * 0.46, key * 0.42, "#16A34A");
      fillEll(cx, cy - key * 0.38, key * 0.72, key * 0.58, "#22C55E");
      // Top-left luminous highlights + crisp leaf clusters
      fillEll(cx - key * 0.16, cy - key * 0.48, key * 0.46, key * 0.34, "#4ADE80");
      g.fillStyle = "#BBF7D0";
      g.fillRect(Math.round(cx - key * 0.40), Math.round(cy - key * 0.64), 4, 3);
      g.fillRect(Math.round(cx - key * 0.15), Math.round(cy - key * 0.72), 5, 3);
      g.fillRect(Math.round(cx + key * 0.15), Math.round(cy - key * 0.50), 3, 2);
      g.fillStyle = "#14532D";
      g.fillRect(Math.round(cx + key * 0.18), Math.round(cy - key * 0.12), 4, 3);
      g.fillRect(Math.round(cx - key * 0.30), Math.round(cy + key * 0.08), 5, 3);
    });
    if (cvs) treeSpriteCache.set(key, cvs);
    return cvs;
  }

  function drawPixelTree(ctx, x, y, r) {
    const spr = getCachedTreeSprite(r);
    if (spr) {
      const pad = 10;
      ctx.drawImage(spr, Math.round(x - r - pad), Math.round(y - r - pad));
      return;
    }
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.fillRect(x - r + 5, y + r - 5, r * 2, 9);
    ctx.fillStyle = "#78350F";
    ctx.fillRect(x - 4, y + 5, 8, r);
    ctx.fillStyle = "#166534";
    ctx.fillRect(x - r, y - r, r * 2, r * 1.45);
    ctx.fillStyle = "#22C55E";
    ctx.fillRect(x - r + 4, y - r - 4, r * 2 - 8, r);
  }

  function drawBench(ctx, x, y, vertical) {
    ctx.fillStyle = "rgba(15, 23, 42, 0.28)";
    if (vertical) {
      ctx.fillRect(x + 2, y + 3, 14, 42);
      ctx.fillStyle = "#181425";
      ctx.fillRect(x, y, 16, 44);
      ctx.fillStyle = "#78350F";
      ctx.fillRect(x + 2, y + 2, 12, 40);
      ctx.fillStyle = "#B45309";
      ctx.fillRect(x + 3, y + 4, 10, 36);
      ctx.fillStyle = "#D97706";
      ctx.fillRect(x + 4, y + 4, 3, 36);
      ctx.fillStyle = "#334155";
      ctx.fillRect(x + 1, y + 2, 14, 3);
      ctx.fillRect(x + 1, y + 39, 14, 3);
    } else {
      ctx.fillRect(x + 2, y + 3, 42, 14);
      ctx.fillStyle = "#181425";
      ctx.fillRect(x, y, 44, 16);
      ctx.fillStyle = "#78350F";
      ctx.fillRect(x + 2, y + 2, 40, 12);
      ctx.fillStyle = "#B45309";
      ctx.fillRect(x + 4, y + 3, 36, 10);
      ctx.fillStyle = "#D97706";
      ctx.fillRect(x + 4, y + 4, 36, 3);
      ctx.fillStyle = "#334155";
      ctx.fillRect(x + 2, y + 1, 3, 14);
      ctx.fillRect(x + 39, y + 1, 3, 14);
    }
  }

  function drawBusShelter(ctx, x, y) {
    ctx.fillStyle = "rgba(15, 23, 42, 0.30)";
    ctx.fillRect(x - 24, y - 6, 54, 22);
    ctx.fillStyle = "#181425";
    ctx.fillRect(x - 27, y - 11, 54, 22);
    ctx.fillStyle = "#334155";
    ctx.fillRect(x - 25, y - 9, 50, 18);
    ctx.fillStyle = "#0EA5E9";
    ctx.fillRect(x - 22, y - 6, 44, 12);
    ctx.fillStyle = "#7DD3FC";
    ctx.fillRect(x - 20, y - 5, 40, 4);
    ctx.fillStyle = "#E0F2FE";
    ctx.fillRect(x - 16, y - 4, 10, 2);
    ctx.fillRect(x + 4, y - 4, 8, 2);
  }

  function drawTramCar(ctx, x, y) {
    ctx.fillStyle = "rgba(15, 23, 42, 0.32)";
    ctx.fillRect(x - 14, y - 62, 36, 136);
    ctx.fillStyle = "#181425";
    ctx.fillRect(x - 20, y - 68, 38, 136);
    ctx.fillStyle = "#E2E8F0";
    ctx.fillRect(x - 18, y - 66, 34, 132);
    ctx.fillStyle = "#F8FAFC";
    ctx.fillRect(x - 16, y - 64, 30, 128);
    // Green & sky accent bands + headlights
    ctx.fillStyle = "#059669";
    ctx.fillRect(x - 16, y - 57, 30, 10);
    ctx.fillRect(x - 16, y + 45, 30, 10);
    ctx.fillStyle = "#10B981";
    ctx.fillRect(x - 14, y - 55, 26, 6);
    ctx.fillRect(x - 14, y + 47, 26, 6);
    // Framed panoramic windows with glass highlight
    for (const wy of [-42, -2, 26]) {
      const wh = wy === 26 ? 14 : 28;
      ctx.fillStyle = "#0F172A";
      ctx.fillRect(x - 13, y + wy, 24, wh);
      ctx.fillStyle = "#0284C7";
      ctx.fillRect(x - 12, y + wy + 1, 22, wh - 2);
      ctx.fillStyle = "#7DD3FC";
      ctx.fillRect(x - 11, y + wy + 2, 16, Math.max(3, Math.floor(wh * 0.4)));
      ctx.fillStyle = "#E0F2FE";
      ctx.fillRect(x - 10, y + wy + 3, 6, 2);
    }
    // Roof pantograph diamond detail
    ctx.fillStyle = "#64748B";
    ctx.fillRect(x - 7, y - 16, 12, 10);
    ctx.fillStyle = "#94A3B8";
    ctx.fillRect(x - 5, y - 14, 8, 6);
    // Headlights & taillights
    ctx.fillStyle = "#FEF08A";
    ctx.fillRect(x - 13, y - 64, 5, 3);
    ctx.fillRect(x + 6, y - 64, 5, 3);
    ctx.fillStyle = "#F87171";
    ctx.fillRect(x - 13, y + 60, 5, 3);
    ctx.fillRect(x + 6, y + 60, 5, 3);
  }

  function drawBuilding(ctx, b) {
    if (b.destroyed) {
      if (b.isCover) {
        ctx.save();
        ctx.fillStyle = "rgba(15, 23, 42, 0.34)";
        ctx.fillRect(b.x + 3, b.y + 3, b.w - 6, b.h - 6);
        ctx.fillStyle = b.style === "cover_crate" ? "#78350F" : b.style === "cover_hedge" ? "#3F6212" : "#475569";
        const seed = b.crackSeed || 11;
        for (let k = 0; k < 5; k++) {
          const rx = b.x + 5 + (((seed * (k + 3) * 31) % Math.max(8, b.w - 16)));
          const ry = b.y + 5 + (((seed * (k + 7) * 23) % Math.max(8, b.h - 16)));
          ctx.fillRect(rx, ry, 7 + (k % 3) * 2, 5 + ((k + 1) % 2) * 2);
        }
        ctx.restore();
        return;
      }
      // 파괴된 건물 폐허/잔해 바닥 (통행 가능)
      ctx.save();
      ctx.fillStyle = "rgba(15, 23, 42, 0.42)";
      ctx.fillRect(b.x + 4, b.y + 4, b.w - 8, b.h - 8);
      ctx.fillStyle = "#334155";
      ctx.fillRect(b.x + 8, b.y + 8, b.w - 16, b.h - 16);
      ctx.strokeStyle = "#1E293B";
      ctx.lineWidth = 3;
      ctx.strokeRect(b.x + 8, b.y + 8, b.w - 16, b.h - 16);

      // 부서진 콘크리트 균열선 & 철근 자국
      ctx.strokeStyle = "#0F172A";
      ctx.lineWidth = 2;
      const seed = b.crackSeed || 13;
      const cols = Math.max(2, Math.floor(b.w / 95));
      const rows = Math.max(2, Math.floor(b.h / 95));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c + seed;
          const rx = b.x + 18 + (c / cols) * Math.max(20, b.w - 50) + ((idx * 37) % 24);
          const ry = b.y + 18 + (r / rows) * Math.max(20, b.h - 50) + ((idx * 53) % 24);
          const rw = 14 + ((idx * 19) % 18);
          const rh = 10 + ((idx * 23) % 14);
          ctx.fillStyle = idx % 3 === 0 ? (b.roof || "#64748B") : idx % 3 === 1 ? (b.wall || "#CBD5E1") : "#475569";
          ctx.fillRect(rx, ry, rw, rh);
          ctx.strokeStyle = "#0F172A";
          ctx.lineWidth = 1.5;
          ctx.strokeRect(rx, ry, rw, rh);
          if (idx % 2 === 0) {
            ctx.beginPath();
            ctx.moveTo(rx - 4, ry + rh + 2);
            ctx.lineTo(rx + rw + 6, ry - 3);
            ctx.stroke();
          }
        }
      }
      ctx.restore();
      return;
    }

    if (b.isCover) {
      const wallH = Math.max(12, Math.round(b.h * 0.36));
      const topH = b.h - wallH;
      ctx.save();
      // Drop shadow & dark pixel ink outline
      ctx.fillStyle = "rgba(15, 23, 42, 0.36)";
      ctx.fillRect(b.x + 4, b.y + 5, b.w, b.h);
      ctx.fillStyle = "#181425";
      ctx.fillRect(b.x - 3, b.y - 3, b.w + 6, b.h + 6);

      if (b.style === "cover_iron") {
        // Indestructible steel block
        ctx.fillStyle = "#64748B";
        ctx.fillRect(b.x, b.y, b.w, topH);
        ctx.fillStyle = "#94A3B8";
        ctx.fillRect(b.x + 2, b.y + 2, b.w - 4, Math.max(4, topH - 6));
        ctx.fillStyle = "#E2E8F0";
        ctx.fillRect(b.x + 3, b.y + 3, b.w - 6, 3);
        ctx.fillStyle = "#334155";
        ctx.fillRect(b.x, b.y + topH, b.w, wallH);
        ctx.fillStyle = "#1E293B";
        ctx.fillRect(b.x, b.y + topH, b.w, 4);
        // Hazard stripe & 4 corner rivets
        ctx.fillStyle = "#F59E0B";
        for (let sx = b.x + 5; sx < b.x + b.w - 6; sx += 12) {
          ctx.fillRect(sx, b.y + b.h - wallH + 5, 6, Math.max(4, wallH - 9));
        }
        ctx.fillStyle = "#0F172A";
        for (const [rx, ry] of [[b.x + 5, b.y + 5], [b.x + b.w - 9, b.y + 5], [b.x + 5, b.y + topH - 7], [b.x + b.w - 9, b.y + topH - 7]]) {
          ctx.fillRect(rx, ry, 4, 4);
        }
      } else if (b.style === "cover_crate") {
        // Destructible wooden crate with diagonal cross plank
        ctx.fillStyle = "#D97706";
        ctx.fillRect(b.x, b.y, b.w, topH);
        ctx.fillStyle = "#F59E0B";
        ctx.fillRect(b.x + 3, b.y + 3, b.w - 6, 4);
        ctx.strokeStyle = "#92400E";
        ctx.lineWidth = 3;
        ctx.strokeRect(b.x + 3, b.y + 3, b.w - 6, topH - 6);
        ctx.beginPath();
        ctx.moveTo(b.x + 5, b.y + 5); ctx.lineTo(b.x + b.w - 5, b.y + topH - 5);
        ctx.moveTo(b.x + b.w - 5, b.y + 5); ctx.lineTo(b.x + 5, b.y + topH - 5);
        ctx.stroke();
        ctx.fillStyle = "#92400E";
        ctx.fillRect(b.x, b.y + topH, b.w, wallH);
        ctx.fillStyle = "#78350F";
        ctx.fillRect(b.x, b.y + topH, b.w, 4);
        ctx.fillStyle = "#FDE68A";
        for (const [rx, ry] of [[b.x + 3, b.y + 3], [b.x + b.w - 6, b.y + 3], [b.x + 3, b.y + topH - 6], [b.x + b.w - 6, b.y + topH - 6]]) {
          ctx.fillRect(rx, ry, 3, 3);
        }
      } else if (b.style === "cover_hedge") {
        // Stone planter + lush trimmed bush
        ctx.fillStyle = "#94A3B8";
        ctx.fillRect(b.x, b.y, b.w, topH);
        ctx.fillStyle = "#166534";
        ctx.fillRect(b.x + 3, b.y + 3, b.w - 6, Math.max(8, topH - 5));
        ctx.fillStyle = "#22C55E";
        ctx.fillRect(b.x + 5, b.y + 4, b.w - 10, Math.max(5, topH - 9));
        ctx.fillStyle = "#86EFAC";
        for (let lx = b.x + 8; lx < b.x + b.w - 10; lx += 14) {
          ctx.fillRect(lx, b.y + 6, 5, 4);
        }
        ctx.fillStyle = "#64748B";
        ctx.fillRect(b.x, b.y + topH, b.w, wallH);
        ctx.fillStyle = "#475569";
        ctx.fillRect(b.x, b.y + topH, b.w, 4);
      } else {
        // Terracotta Brawl brick wall (cover_wall)
        ctx.fillStyle = "#EA580C";
        ctx.fillRect(b.x, b.y, b.w, topH);
        ctx.fillStyle = "#FB923C";
        ctx.fillRect(b.x + 2, b.y + 2, b.w - 4, 4);
        ctx.fillStyle = "#C2410C";
        ctx.fillRect(b.x + 4, b.y + 7, b.w - 8, Math.max(4, topH - 10));
        ctx.fillStyle = "#7C2D12";
        ctx.fillRect(b.x, b.y + topH, b.w, wallH);
        ctx.fillStyle = "#431407";
        ctx.fillRect(b.x, b.y + topH, b.w, 3);
        for (let bx = b.x + 12; bx < b.x + b.w - 4; bx += 18) {
          ctx.fillRect(bx, b.y + topH + 3, 2, Math.max(3, wallH - 4));
        }
      }
      ctx.restore();
      return;
    }

    const wallH = Math.round(b.h * 0.34);
    ctx.fillStyle = "rgba(15, 23, 42, 0.34)";
    ctx.fillRect(b.x + 12, b.y + 14, b.w, b.h);
    ctx.fillStyle = "#181425";
    ctx.fillRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
    ctx.fillStyle = b.roof;
    ctx.fillRect(b.x, b.y, b.w, b.h - wallH);
    // Rooftop stone parapet rim
    ctx.fillStyle = "rgba(255,255,255,0.22)";
    ctx.fillRect(b.x, b.y, b.w, 6);
    ctx.fillRect(b.x, b.y, 6, b.h - wallH);
    ctx.fillStyle = "rgba(15,23,42,0.18)";
    ctx.fillRect(b.x + 8, b.y + b.h - wallH - 8, b.w - 16, 8);

    if (b.style === "apt") {
      ctx.fillStyle = "rgba(15, 23, 42, 0.32)";
      ctx.fillRect(b.x + b.w / 2 - 30, b.y + 18, 60, 28);
      ctx.fillStyle = "#475569";
      ctx.fillRect(b.x + b.w / 2 - 28, b.y + 16, 56, 26);
      ctx.fillStyle = "#94A3B8";
      ctx.fillRect(b.x + b.w / 2 - 24, b.y + 18, 48, 20);
      ctx.fillStyle = "#CBD5E1";
      ctx.fillRect(b.x + b.w / 2 - 22, b.y + 19, 20, 4);
      if (b.w >= 400) {
        for (const ox of [b.x + 34, b.x + b.w - 64]) {
          ctx.fillStyle = "#334155";
          ctx.fillRect(ox, b.y + 20, 26, 20);
          ctx.fillStyle = "#94A3B8";
          ctx.fillRect(ox + 2, b.y + 22, 22, 16);
          ctx.fillStyle = "#475569";
          ctx.fillRect(ox + 6, b.y + 25, 14, 10);
        }
      }
    }

    if ((b.style === "terrace_right" || b.style === "terrace_left") && b.h >= 600) {
      ctx.fillStyle = "#475569";
      ctx.fillRect(b.x + 30, b.y + 30, 60, 40);
      ctx.fillStyle = "rgba(250, 204, 21, 0.55)";
      ctx.fillRect(b.x + b.w - 90, b.y + 30, 52, 52);
    }

    if (b.style === "starfield") {
      ctx.fillStyle = "#15803D";
      ctx.fillRect(b.x + 60, b.y + 60, b.w - 120, b.h - wallH - 110);
      ctx.strokeStyle = "#BBF7D0"; ctx.lineWidth = 4;
      ctx.strokeRect(b.x + 70, b.y + 70, b.w - 140, b.h - wallH - 130);
      ctx.beginPath(); ctx.moveTo(b.x + b.w / 2, b.y + 70); ctx.lineTo(b.x + b.w / 2, b.y + b.h - wallH - 60); ctx.stroke();
    }

    ctx.fillStyle = b.wall;
    ctx.fillRect(b.x, b.y + b.h - wallH, b.w, wallH);
    // Architectural eaves shadow line & base trim
    ctx.fillStyle = "rgba(15,23,42,0.28)";
    ctx.fillRect(b.x, b.y + b.h - wallH, b.w, 8);
    ctx.fillStyle = "rgba(15,23,42,0.18)";
    ctx.fillRect(b.x, b.y + b.h - 6, b.w, 6);

    // Framed pixel windows with reflection & sill shadow
    const isShop = b.style === "terrace_right" || b.style === "terrace_left";
    const winColor = isShop ? "#FDE047" : b.style === "starfield" ? "#38BDF8" : "#0284C7";
    const winHi = isShop ? "#FEF9C3" : "#BAE6FD";
    const winW = 22, winH = Math.min(30, Math.max(12, wallH - 22));
    for (let wx = b.x + 22; wx < b.x + b.w - 28; wx += 40) {
      const wy = b.y + b.h - wallH + 13;
      ctx.fillStyle = "#181425";
      ctx.fillRect(wx - 2, wy - 2, winW + 4, winH + 4);
      ctx.fillStyle = winColor;
      ctx.fillRect(wx, wy, winW, winH);
      ctx.fillStyle = winHi;
      ctx.fillRect(wx + 2, wy + 2, 7, Math.max(3, Math.floor(winH * 0.45)));
      ctx.fillStyle = "rgba(255,255,255,0.75)";
      ctx.fillRect(wx + 3, wy + 3, 3, 3);
      ctx.fillStyle = "#64748B";
      ctx.fillRect(wx - 3, wy + winH + 2, winW + 6, 3);
    }

    if (isShop) {
      const tx = b.style === "terrace_right" ? b.x + b.w + 4 : b.x - 44;
      ctx.fillStyle = "#181425";
      ctx.fillRect(tx - 1, b.y + 16, 42, b.h - 32);
      ctx.fillStyle = "#92400E";
      ctx.fillRect(tx, b.y + 18, 40, b.h - 36);
      ctx.fillStyle = "#B45309";
      ctx.fillRect(tx + 4, b.y + 22, 32, b.h - 44);
      for (let py = b.y + 38; py < b.y + b.h - 40; py += 68) {
        const isRed = ((py / 68) | 0) % 2 === 0;
        ctx.fillStyle = "#181425";
        ctx.beginPath(); ctx.arc(tx + 20, py + 12, 14.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = isRed ? "#EF4444" : "#F8FAFC";
        ctx.beginPath(); ctx.arc(tx + 20, py + 12, 13, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = isRed ? "#FCA5A5" : "#CBD5E1";
        ctx.beginPath(); ctx.arc(tx + 17, py + 9, 5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#78350F";
        ctx.fillRect(tx + 18, py + 10, 4, 4);
      }
    }

    if (b.style === "station") {
      ctx.fillStyle = b.roof;
      ctx.fillRect(b.x, b.y, b.w, b.h - wallH);
    }
  }

  function drawRoad(ctx, r) {
    const pts = r.pts;
    const width = r.width;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#94A3B8";
    ctx.lineWidth = width + 36;
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
    ctx.stroke();

    ctx.strokeStyle = "#1E293B";
    ctx.lineWidth = width + 4;
    ctx.stroke();

    ctx.strokeStyle = "#334155";
    ctx.lineWidth = width;
    ctx.stroke();

    if (r.sixLane) {
      ctx.strokeStyle = "rgba(226, 232, 240, 0.45)";
      ctx.lineWidth = 3;
      ctx.setLineDash([20, 26]);
      for (const side of [-1, 1]) {
        ctx.beginPath();
        pts.forEach((p, i) => {
          const ox = p[0] + side * (width * 0.24);
          const oy = p[1] + side * (width * 0.24);
          if (i === 0) ctx.moveTo(ox, oy);
          else ctx.lineTo(ox, oy);
        });
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    ctx.strokeStyle = "#FACC15";
    ctx.lineWidth = r.sixLane ? 6 : 4;
    ctx.setLineDash(r.sixLane ? [] : [26, 22]);
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  function drawStaticWorld(ctx, camX, camY, viewW, viewH) {
    frameStamp++;
    const vx = camX - 40, vy = camY - 40, vw = viewW + 80, vh = viewH + 80;
    const cx0 = Math.max(0, Math.floor(vx / CELL));
    const cy0 = Math.max(0, Math.floor(vy / CELL));
    const cx1 = Math.min(GRID_N - 1, Math.floor((vx + vw) / CELL));
    const cy1 = Math.min(GRID_N - 1, Math.floor((vy + vh) / CELL));

    // 1. 반복 도트 잔디 배경
    const pat = ensureGrassPattern(ctx);
    ctx.fillStyle = pat || "#4E7A51";
    ctx.fillRect(camX, camY, viewW, viewH);

    // 2. 공간 해시 내 아파트 단지 보도블록 & 화단
    const swPat = ensureSidewalkPattern(ctx);
    for (let cy = cy0; cy <= cy1; cy++) {
      const row = cy * GRID_N;
      for (let cx = cx0; cx <= cx1; cx++) {
        for (const p of padGrid[row + cx]) {
          if (p.stamp === frameStamp) continue;
          p.stamp = frameStamp;
          if (!rectsOverlap(p.x, p.y, p.w, p.h, vx, vy, vw, vh)) continue;
          ctx.fillStyle = swPat || "#B8C2CC";
          ctx.fillRect(p.x, p.y, p.w, p.h);
          ctx.strokeStyle = "#64748B"; ctx.lineWidth = 3;
          ctx.strokeRect(p.x, p.y, p.w, p.h);
          ctx.fillStyle = "#14532D";
          ctx.fillRect(p.x + 18, p.y + p.h - 46, p.w - 36, 30);
          ctx.fillStyle = "#4D8A4E";
          ctx.fillRect(p.x + 20, p.y + p.h - 44, p.w - 40, 26);
          if (p.playground) {
            ctx.fillStyle = "#92400E"; ctx.fillRect(p.x + sc(88), p.y + sc(78), sc(144), sc(80));
            ctx.fillStyle = "#D97706"; ctx.fillRect(p.x + sc(90), p.y + sc(80), sc(140), sc(76));
            ctx.fillStyle = "#F59E0B"; ctx.fillRect(p.x + sc(100), p.y + sc(90), sc(120), sc(56));
          }
        }
      }
    }

    // 3~9. 랜드마크 지형 (기존 32000 레거시 좌표계 -> MAP_SCALE 축소 변환)
    ctx.save();
    ctx.scale(MAP_SCALE, MAP_SCALE);
    const lvx = vx / MAP_SCALE, lvy = vy / MAP_SCALE, lvw = vw / MAP_SCALE, lvh = vh / MAP_SCALE;
    const lcamX = camX / MAP_SCALE, lviewW = viewW / MAP_SCALE;
    const LX_BOSS = 18800, LY_BOSS = 10900;

    // 3. 상부 창곡천 수변공원 호수 (x: 11000..26000, y: 4600..6900)
    if (rectsOverlap(11000, 4600, 15000, 2300, lvx, lvy, lvw, lvh)) {
      ctx.fillStyle = "#3B6E41";
      ctx.fillRect(11000, 4600, 15000, 2300);
      ctx.fillStyle = "#0369A1";
      ctx.beginPath(); ctx.roundRect(11600, 5050, 13800, 1300, 90); ctx.fill();
      ctx.fillStyle = ensureWaterPattern(ctx) || "#0EA5E9";
      ctx.beginPath(); ctx.roundRect(11800, 5200, 13400, 1000, 70); ctx.fill();
    }

    const drawBridgeDeck = (bx) => {
      if (!rectsOverlap(bx - 430, 4940, 860, 1520, lvx, lvy, lvw, lvh)) return;
      // 수면 그림자 & 교각 테두리
      ctx.fillStyle = "rgba(15, 23, 42, 0.28)";
      ctx.fillRect(bx - 420, 4960, 840, 1500);
      ctx.fillStyle = "#5C280B";
      ctx.fillRect(bx - 404, 4948, 808, 1504);
      ctx.fillStyle = "#78350F";
      ctx.fillRect(bx - 396, 4954, 792, 1492);
      // 베벨 목재 데크 널빤지 (뷰포트 컬링)
      const pStart = Math.max(4970, Math.floor(lvy / 56) * 56);
      const pEnd = Math.min(6420, lvy + lvh + 56);
      for (let py = pStart; py < pEnd; py += 56) {
        ctx.fillStyle = "#92400E";
        ctx.fillRect(bx - 374, py, 748, 42);
        ctx.fillStyle = "#B45309";
        ctx.fillRect(bx - 372, py + 2, 744, 24);
        ctx.fillStyle = "#D97706";
        ctx.fillRect(bx - 370, py + 2, 740, 5);
        ctx.fillStyle = "#451A03";
        ctx.fillRect(bx - 374, py + 42, 748, 4);
        // 중앙 이음새 및 대못 디테일
        ctx.fillStyle = "#5C280B";
        ctx.fillRect(bx - 2, py + 2, 4, 40);
        ctx.fillRect(bx - 356, py + 12, 5, 5);
        ctx.fillRect(bx + 351, py + 12, 5, 5);
      }
      // 좌우 난간 & 기둥
      ctx.fillStyle = "#451A03";
      ctx.fillRect(bx - 404, 4948, 30, 1504);
      ctx.fillRect(bx + 374, 4948, 30, 1504);
      ctx.fillStyle = "#B45309";
      ctx.fillRect(bx - 398, 4952, 18, 1496);
      ctx.fillRect(bx + 380, 4952, 18, 1496);
      ctx.fillStyle = "#F59E0B";
      ctx.fillRect(bx - 396, 4952, 6, 1496);
      ctx.fillRect(bx + 382, 4952, 6, 1496);
      for (let py = 4960; py <= 6400; py += 180) {
        if (py + 28 < lvy || py > lvy + lvh) continue;
        ctx.fillStyle = "#FBBF24";
        ctx.fillRect(bx - 402, py, 26, 22);
        ctx.fillRect(bx + 376, py, 26, 22);
        ctx.fillStyle = "#78350F";
        ctx.fillRect(bx - 398, py + 4, 18, 14);
        ctx.fillRect(bx + 380, py + 4, 18, 14);
      }
    };

    // 4. 위례 트랜짓몰 보행전용 거리 (x: 17700..19900, y: 3400..20400)
    if (rectsOverlap(17700, 3400, 2200, 17000, lvx, lvy, lvw, lvh)) {
      ctx.fillStyle = ensureMallPattern(ctx);
      ctx.fillRect(17700, 3400, 2200, 17000);
      // 좌우 화강암 연석 테두리
      ctx.fillStyle = "#94A3B8";
      ctx.fillRect(17700, 3400, 24, 17000);
      ctx.fillRect(19876, 3400, 24, 17000);
      ctx.fillStyle = "#E2E8F0";
      ctx.fillRect(17704, 3400, 6, 17000);
      ctx.fillRect(19880, 3400, 6, 17000);
      // 창곡천 수변 보행교 3개 (중앙 18800, 서 13500, 동 23600)
      for (const bx of [13500, 18800, 23600]) drawBridgeDeck(bx);
      // 위례선 트램 잔디 궤도 & 침목/레일
      ctx.fillStyle = "#64748B";
      ctx.fillRect(18610, 3400, 380, 17000);
      ctx.fillStyle = ensureGrassPattern(ctx);
      ctx.fillRect(18622, 3400, 356, 17000);
      // 침목 (뷰포트 컬링)
      const tStart = Math.max(3420, Math.floor(lvy / 48) * 48);
      const tEnd = Math.min(20380, lvy + lvh + 48);
      for (let ty = tStart; ty < tEnd; ty += 48) {
        ctx.fillStyle = "#451A03";
        ctx.fillRect(18666, ty, 268, 16);
        ctx.fillStyle = "#78350F";
        ctx.fillRect(18668, ty + 2, 264, 8);
      }
      // 강철 레일 (이중 음영)
      for (const rx of [18688, 18894]) {
        ctx.fillStyle = "#475569";
        ctx.fillRect(rx, 3400, 18, 17000);
        ctx.fillStyle = "#94A3B8";
        ctx.fillRect(rx + 2, 3400, 14, 17000);
        ctx.fillStyle = "#F1F5F9";
        ctx.fillRect(rx + 4, 3400, 5, 17000);
      }
      // 정거장 승강장 & 유리 캐노피
      for (const sy of [6900, 14200, 17500]) {
        if (!rectsOverlap(18260, sy - 20, 340, 460, lvx, lvy, lvw, lvh)) continue;
        // 승강장 타일 및 점자블록
        ctx.fillStyle = "#334155";
        ctx.fillRect(18284, sy - 10, 210, 440);
        ctx.fillStyle = "#475569";
        ctx.fillRect(18290, sy - 4, 198, 428);
        ctx.fillStyle = "#FACC15";
        ctx.fillRect(18474, sy - 4, 14, 428);
        // 캐노피 그림자 + 반투명 스카이 글라스 지붕
        ctx.fillStyle = "rgba(15, 23, 42, 0.24)";
        ctx.fillRect(18312, sy + 12, 180, 420);
        ctx.fillStyle = "rgba(14, 165, 233, 0.28)";
        ctx.fillRect(18300, sy, 180, 420);
        // 유리 광택 사선 & 프레임
        ctx.fillStyle = "rgba(224, 242, 254, 0.35)";
        ctx.fillRect(18308, sy + 24, 164, 18);
        ctx.fillRect(18308, sy + 160, 164, 14);
        ctx.fillRect(18308, sy + 300, 164, 18);
        ctx.strokeStyle = "#38BDF8";
        ctx.lineWidth = 4;
        ctx.strokeRect(18300, sy, 180, 420);
        ctx.fillStyle = "#94A3B8";
        for (const gy of [0, 140, 280, 412]) ctx.fillRect(18300, sy + gy, 180, 8);
      }
    } else {
      // 서/동 보행교 단독 노출 시
      for (const bx of [13500, 23600]) drawBridgeDeck(bx);
    }

    // 5. 위례 중앙광장 ('중' 보스 구역: x 17400..20200, y 9000..12400)
    if (rectsOverlap(17400, 8950, 2800, 3450, lvx, lvy, lvw, lvh)) {
      ctx.fillStyle = "#94A3B8";
      ctx.fillRect(17392, 8992, 2816, 3416);
      ctx.fillStyle = ensurePlazaPattern(ctx);
      ctx.fillRect(17400, 9000, 2800, 3400);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
      ctx.lineWidth = 4;
      ctx.strokeRect(17412, 9012, 2776, 3376);

      // 북측 잔디밭 (화단 연석 + 텍스처 잔디)
      ctx.fillStyle = "#64748B";
      ctx.beginPath(); ctx.roundRect(17642, 9212, 2316, 576, 44); ctx.fill();
      ctx.fillStyle = ensureGrassPattern(ctx);
      ctx.beginPath(); ctx.roundRect(17650, 9220, 2300, 560, 40); ctx.fill();
      ctx.strokeStyle = "#86EFAC"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.roundRect(17680, 9250, 2240, 500, 32); ctx.stroke();

      // 서측 야외공연장 계단식 스탠드 + 목재 무대
      ctx.fillStyle = "#64748B";
      ctx.beginPath(); ctx.arc(17850, 10200, 248, Math.PI * 0.5, Math.PI * 1.5); ctx.fill();
      ctx.fillStyle = "#94A3B8";
      ctx.beginPath(); ctx.arc(17850, 10200, 238, Math.PI * 0.5, Math.PI * 1.5); ctx.fill();
      ctx.fillStyle = "#CBD5E1";
      ctx.beginPath(); ctx.arc(17850, 10200, 198, Math.PI * 0.5, Math.PI * 1.5); ctx.fill();
      ctx.fillStyle = "#E2E8F0";
      ctx.beginPath(); ctx.arc(17850, 10200, 158, Math.PI * 0.5, Math.PI * 1.5); ctx.fill();
      ctx.strokeStyle = "#475569"; ctx.lineWidth = 2;
      for (const sr of [238, 198, 158]) {
        ctx.beginPath(); ctx.arc(17850, 10200, sr, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke();
      }
      ctx.fillStyle = "#5C280B"; ctx.fillRect(17846, 10056, 158, 288);
      ctx.fillStyle = "#78350F"; ctx.fillRect(17852, 10062, 146, 276);
      ctx.fillStyle = "#B45309"; ctx.fillRect(17865, 10075, 120, 250);
      ctx.fillStyle = "#92400E";
      for (let sy = 10095; sy < 10320; sy += 24) ctx.fillRect(17865, sy, 120, 3);
      ctx.fillStyle = "#FDE047";
      for (const ly of [10090, 10160, 10240, 10305]) ctx.fillRect(17976, ly, 6, 8);

      // 동측 시계탑 (벽돌 외벽 + 황금 베젤 + 입체 지붕)
      ctx.fillStyle = "rgba(15, 23, 42, 0.34)"; ctx.fillRect(19754, 10186, 124, 64);
      ctx.fillStyle = "#0F172A"; ctx.fillRect(19736, 9976, 128, 228);
      ctx.fillStyle = "#1E293B"; ctx.fillRect(19740, 9980, 120, 220);
      ctx.fillStyle = "#334155"; ctx.fillRect(19752, 9992, 96, 196);
      ctx.fillStyle = "#475569"; ctx.fillRect(19758, 10000, 84, 180);
      // 시계탑 벽돌 줄눈 음영
      ctx.fillStyle = "rgba(15, 23, 42, 0.25)";
      for (let by = 10018; by < 10178; by += 18) ctx.fillRect(19758, by, 84, 2);
      ctx.fillStyle = "#F59E0B"; ctx.beginPath(); ctx.arc(19800, 10080, 41, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#FDE047"; ctx.beginPath(); ctx.arc(19800, 10080, 38, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#F8FAFC"; ctx.beginPath(); ctx.arc(19800, 10080, 33, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#334155";
      ctx.fillRect(19798, 10050, 4, 6);
      ctx.fillRect(19798, 10104, 4, 6);
      ctx.fillRect(19770, 10078, 6, 4);
      ctx.fillRect(19824, 10078, 6, 4);
      ctx.strokeStyle = "#0F172A"; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(19800, 10080); ctx.lineTo(19800, 10056); ctx.moveTo(19800, 10080); ctx.lineTo(19818, 10084); ctx.stroke();

      // 중앙 평면 바닥분수대 (LX_BOSS, LY_BOSS)
      ctx.fillStyle = "#64748B";
      ctx.beginPath(); ctx.arc(LX_BOSS, LY_BOSS, 266, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#CBD5E1";
      ctx.beginPath(); ctx.arc(LX_BOSS, LY_BOSS, 260, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#E2E8F0";
      ctx.beginPath(); ctx.arc(LX_BOSS, LY_BOSS, 250, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#475569"; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(LX_BOSS, LY_BOSS, 214, 0, Math.PI * 2); ctx.stroke();
      // 대리석 블록 이음선
      ctx.strokeStyle = "rgba(100, 116, 139, 0.45)"; ctx.lineWidth = 2;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(LX_BOSS + Math.cos(a) * 214, LY_BOSS + Math.sin(a) * 214);
        ctx.lineTo(LX_BOSS + Math.cos(a) * 260, LY_BOSS + Math.sin(a) * 260);
        ctx.stroke();
      }
      ctx.fillStyle = ensureWaterPattern(ctx);
      ctx.beginPath(); ctx.arc(LX_BOSS, LY_BOSS, 210, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "rgba(56, 189, 248, 0.35)";
      ctx.beginPath(); ctx.arc(LX_BOSS, LY_BOSS, 132, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "rgba(125, 211, 252, 0.55)";
      ctx.beginPath(); ctx.arc(LX_BOSS, LY_BOSS, 72, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#E0F2FE";
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.beginPath(); ctx.arc(LX_BOSS + Math.cos(a) * 165, LY_BOSS + Math.sin(a) * 165, 5, 0, Math.PI * 2); ctx.fill();
      }

      // 남측 빨간 'W I R Y E' 포토존 조형물
      ctx.fillStyle = "rgba(15, 23, 42, 0.35)"; ctx.fillRect(18560, 12034, 480, 44);
      ctx.fillStyle = "#94A3B8"; ctx.fillRect(18566, 11976, 468, 84);
      ctx.fillStyle = "#FFFFFF"; ctx.fillRect(18570, 11980, 460, 76);
      ctx.fillStyle = "#F1F5F9"; ctx.fillRect(18574, 11984, 452, 16);
      ctx.font = "900 44px sans-serif"; ctx.textAlign = "center";
      ctx.fillStyle = "#991B1B"; ctx.fillText("W I R Y E", LX_BOSS, 12039);
      ctx.fillStyle = "#DC2626"; ctx.fillText("W I R Y E", LX_BOSS, 12036);

      // 벤치
      drawBench(ctx, 17560, 10800, true);
      drawBench(ctx, 17560, 11100, true);
      drawBench(ctx, 20020, 10800, true);
      drawBench(ctx, 20020, 11100, true);
      drawBench(ctx, 18250, 9920, false);
      drawBench(ctx, 19300, 9920, false);
    }

    // 6. 스타필드시티 야외 골프연습장 & 주차장 (x 4900..9400, y 16150..18000)
    if (rectsOverlap(4850, 16150, 4600, 1850, lvx, lvy, lvw, lvh)) {
      ctx.fillStyle = "#0F172A"; ctx.fillRect(4894, 16194, 2212, 1712);
      ctx.fillStyle = "#166534"; ctx.fillRect(4900, 16200, 2200, 1700);
      ctx.fillStyle = ensureTurfPattern(ctx); ctx.fillRect(4980, 16280, 2040, 1540);
      ctx.strokeStyle = "rgba(255,255,255,0.65)"; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(5180, 17050, 520, -0.7, 0.7); ctx.stroke();
      ctx.beginPath(); ctx.arc(5180, 17050, 1080, -0.55, 0.55); ctx.stroke();
      // 티 박스 & 타석 매트
      ctx.fillStyle = "#1E293B"; ctx.fillRect(4900, 16280, 184, 1540);
      ctx.fillStyle = "#334155"; ctx.fillRect(4908, 16286, 168, 1528);
      for (let gy = 16320; gy < 17780; gy += 72) {
        if (gy + 48 < lvy || gy > lvy + lvh) continue;
        ctx.fillStyle = "#0F172A"; ctx.fillRect(4998, gy, 54, 44);
        ctx.fillStyle = "#15803D"; ctx.fillRect(5002, gy + 4, 46, 36);
        ctx.fillStyle = "#E2E8F0"; ctx.fillRect(5034, gy + 19, 6, 6);
      }
      ctx.strokeStyle = "#CBD5E1"; ctx.lineWidth = 4; ctx.setLineDash([16, 10]);
      ctx.strokeRect(4900, 16200, 2200, 1700);
      ctx.setLineDash([]);

      // 스타필드 야외 주차장
      ctx.fillStyle = "#334155"; ctx.fillRect(7642, 17452, 1466, 336);
      ctx.fillStyle = "#475569"; ctx.fillRect(7650, 17460, 1450, 320);
      ctx.fillStyle = "#64748B"; ctx.fillRect(7650, 17606, 1450, 26);
      for (let px = 7720; px < 9060; px += 70) {
        ctx.strokeStyle = px < 7940 ? "#FACC15" : "rgba(255,255,255,0.68)";
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(px, 17476); ctx.lineTo(px, 17596); ctx.moveTo(px, 17642); ctx.lineTo(px, 17762); ctx.stroke();
        if (px + 54 < 9060) {
          ctx.fillStyle = "#CBD5E1";
          ctx.fillRect(px + 14, 17578, 38, 6);
          ctx.fillRect(px + 14, 17654, 38, 6);
        }
      }
    }

    // 7. 위례 휴먼링 & 위례호수공원 (x 10800..23600, y 20800..24400)
    if (rectsOverlap(10800, 20800, 12800, 3600, lvx, lvy, lvw, lvh)) {
      ctx.fillStyle = "#2E5A35";
      ctx.beginPath(); ctx.roundRect(10790, 20790, 12820, 3620, 286); ctx.fill();
      ctx.fillStyle = ensureGrassPattern(ctx);
      ctx.beginPath(); ctx.roundRect(10800, 20800, 12800, 3600, 280); ctx.fill();

      // 호수공원 연못 (석축 호안 + 애니메이션 물결 패턴)
      ctx.fillStyle = "#78716C";
      ctx.beginPath(); ctx.ellipse(14800, 22600, 1272, 562, 0.08, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#0369A1";
      ctx.beginPath(); ctx.ellipse(14800, 22600, 1250, 540, 0.08, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = ensureWaterPattern(ctx);
      ctx.beginPath(); ctx.ellipse(14740, 22560, 1140, 460, 0.08, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "rgba(125, 211, 252, 0.28)";
      ctx.beginPath(); ctx.ellipse(14700, 22520, 820, 290, 0.08, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(224, 242, 254, 0.4)"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(14720, 22540, 1020, 390, 0.08, 0, Math.PI * 2); ctx.stroke();

      // 수변 목재 데크 + 전통 정자(온조각)
      ctx.fillStyle = "#451A03"; ctx.fillRect(14194, 21794, 1112, 192);
      ctx.fillStyle = "#92400E"; ctx.fillRect(14200, 21800, 1100, 180);
      ctx.fillStyle = "#B45309"; ctx.fillRect(14206, 21806, 1088, 168);
      const dStart = Math.max(14220, Math.floor(lvx / 32) * 32);
      const dEnd = Math.min(15280, lvx + lvw + 32);
      ctx.fillStyle = "#5C280B";
      for (let dx = dStart; dx < dEnd; dx += 32) ctx.fillRect(dx, 21802, 4, 176);

      // 온조각 팔각 전통 정자
      ctx.fillStyle = "rgba(15, 23, 42, 0.35)"; ctx.beginPath(); ctx.arc(15262, 21762, 146, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#451A03"; ctx.beginPath(); ctx.arc(15250, 21750, 144, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#78350F"; ctx.beginPath(); ctx.arc(15250, 21750, 134, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#B45309"; ctx.beginPath(); ctx.arc(15250, 21750, 92, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#451A03"; ctx.lineWidth = 4;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(15250, 21750);
        ctx.lineTo(15250 + Math.cos(a) * 140, 21750 + Math.sin(a) * 140);
        ctx.stroke();
      }
      ctx.fillStyle = "#FACC15"; ctx.beginPath(); ctx.arc(15250, 21750, 18, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#FEF08A"; ctx.beginPath(); ctx.arc(15246, 21746, 8, 0, Math.PI * 2); ctx.fill();

      // 휴먼링 산책로(베이지) + 적갈색 자전거도로 (경계 연석 + 중앙선)
      ctx.lineCap = "round";
      ctx.strokeStyle = "#A89778"; ctx.lineWidth = 152;
      ctx.beginPath(); ctx.roundRect(11200, 21100, 12000, 3000, 220); ctx.stroke();
      ctx.strokeStyle = "#D6C5A3"; ctx.lineWidth = 136;
      ctx.beginPath(); ctx.roundRect(11200, 21100, 12000, 3000, 220); ctx.stroke();
      ctx.strokeStyle = "#7C2D12"; ctx.lineWidth = 64;
      ctx.beginPath(); ctx.roundRect(11260, 21160, 11880, 2880, 190); ctx.stroke();
      ctx.strokeStyle = "#9A3412"; ctx.lineWidth = 54;
      ctx.beginPath(); ctx.roundRect(11260, 21160, 11880, 2880, 190); ctx.stroke();
      ctx.strokeStyle = "rgba(254, 243, 199, 0.55)"; ctx.lineWidth = 3; ctx.setLineDash([28, 28]);
      ctx.beginPath(); ctx.roundRect(11260, 21160, 11880, 2880, 190); ctx.stroke();
      ctx.setLineDash([]);
    }

    // 8. 위례솔중학교('학') 운동장 트랙, 축구장, 농구장 (x 4900..8200, y 26550..28600)
    if (rectsOverlap(4900, 26550, 3300, 2050, lvx, lvy, lvw, lvh)) {
      ctx.fillStyle = "#94A3B8"; ctx.fillRect(5712, 26572, 2416, 1966);
      ctx.fillStyle = ensureSandPattern(ctx); ctx.fillRect(5720, 26580, 2400, 1950);
      // 육상 트랙
      ctx.fillStyle = "#7F1D1D"; ctx.beginPath(); ctx.roundRect(6532, 27352, 1356, 916, 224); ctx.fill();
      ctx.fillStyle = ensureTrackPattern(ctx); ctx.beginPath(); ctx.roundRect(6540, 27360, 1340, 900, 220); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.45)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(6590, 27408, 1240, 804, 185); ctx.stroke();
      ctx.beginPath(); ctx.roundRect(6645, 27456, 1130, 708, 156); ctx.stroke();
      // 축구장 잔디 + 규격 라인
      ctx.fillStyle = ensureTurfPattern(ctx); ctx.beginPath(); ctx.roundRect(6700, 27500, 1020, 620, 130); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.88)"; ctx.lineWidth = 4;
      ctx.strokeRect(6780, 27570, 860, 480);
      ctx.strokeRect(6780, 27700, 96, 220);
      ctx.strokeRect(7544, 27700, 96, 220);
      ctx.beginPath(); ctx.moveTo(7210, 27570); ctx.lineTo(7210, 28050); ctx.stroke();
      ctx.beginPath(); ctx.arc(7210, 27810, 95, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath(); ctx.arc(7210, 27810, 6, 0, Math.PI * 2); ctx.fill();
      // 픽셀 그물망 축구 골대
      for (const [gx, gw] of [[6748, 32], [7640, 32]]) {
        ctx.fillStyle = "rgba(255,255,255,0.22)";
        ctx.fillRect(gx, 27740, gw, 140);
        ctx.fillStyle = "rgba(255,255,255,0.45)";
        for (let ny = 27746; ny < 27878; ny += 10) ctx.fillRect(gx + 2, ny, gw - 4, 2);
        for (let nx = gx + 6; nx < gx + gw; nx += 10) ctx.fillRect(nx, 27742, 2, 136);
        ctx.strokeStyle = "#F8FAFC"; ctx.lineWidth = 4;
        ctx.strokeRect(gx, 27740, gw, 140);
      }
      // 파란 농구 코트 (3점 라인 + 자유투 키)
      ctx.fillStyle = "#1E3A8A"; ctx.fillRect(6012, 27612, 436, 556);
      ctx.fillStyle = "#1D4ED8"; ctx.fillRect(6020, 27620, 420, 540);
      ctx.fillStyle = "#EA580C";
      ctx.fillRect(6158, 27640, 144, 118);
      ctx.fillRect(6158, 28022, 144, 118);
      ctx.strokeStyle = "#FFFFFF"; ctx.lineWidth = 3;
      ctx.strokeRect(6040, 27640, 380, 500);
      ctx.strokeRect(6158, 27640, 144, 118);
      ctx.strokeRect(6158, 28022, 144, 118);
      ctx.beginPath(); ctx.moveTo(6040, 27890); ctx.lineTo(6420, 27890); ctx.stroke();
      ctx.beginPath(); ctx.arc(6230, 27890, 52, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(6230, 27664, 132, 0.12 * Math.PI, 0.88 * Math.PI); ctx.stroke();
      ctx.beginPath(); ctx.arc(6230, 28116, 132, 1.12 * Math.PI, 1.88 * Math.PI); ctx.stroke();
      // 농구 골대 백보드 & 림
      ctx.fillStyle = "#F8FAFC"; ctx.fillRect(6204, 27652, 52, 6); ctx.fillRect(6204, 28122, 52, 6);
      ctx.strokeStyle = "#F97316"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(6230, 27666, 9, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(6230, 28114, 9, 0, Math.PI * 2); ctx.stroke();
      // 인접 초등학교 운동장
      ctx.fillStyle = "#94A3B8"; ctx.fillRect(4914, 27934, 672, 392);
      ctx.fillStyle = ensureSandPattern(ctx); ctx.fillRect(4920, 27940, 660, 380);
    }

    // 9. 남위례역 고가 선로 (y=800..1100)
    if (rectsOverlap(0, 800, 32000, 300, lvx, lvy, lvw, lvh)) {
      ctx.fillStyle = "rgba(15, 23, 42, 0.25)"; ctx.fillRect(lcamX, 990, lviewW, 24);
      ctx.fillStyle = "#475569"; ctx.fillRect(lcamX, 874, lviewW, 122);
      ctx.fillStyle = "#64748B"; ctx.fillRect(lcamX, 882, lviewW, 106);
      ctx.fillStyle = "#334155"; ctx.fillRect(lcamX, 898, lviewW, 74);
      const rStart = Math.max(0, Math.floor(lcamX / 44) * 44);
      const rEnd = Math.min(32000, lcamX + lviewW + 44);
      ctx.fillStyle = "#1E293B";
      for (let rx = rStart; rx < rEnd; rx += 44) ctx.fillRect(rx, 896, 16, 78);
      ctx.fillStyle = "#94A3B8"; ctx.fillRect(lcamX, 905, lviewW, 14); ctx.fillRect(lcamX, 955, lviewW, 14);
      ctx.fillStyle = "#F1F5F9"; ctx.fillRect(lcamX, 907, lviewW, 5); ctx.fillRect(lcamX, 957, lviewW, 5);
    }
    ctx.restore();

    // 10. 뷰포트와 겹치는 도로만 렌더링 (21600 네이티브 좌표)
    for (const r of ROADS) {
      if (r.maxX >= vx && r.minX <= vx + vw && r.maxY >= vy && r.minY <= vy + vh) {
        drawRoad(ctx, r);
      }
    }

    // 주요 횡단보도 & 버스정류장 & 보행육교 & 트램 차량 (MAP_SCALE 좌표 변환)
    ctx.save();
    ctx.scale(MAP_SCALE, MAP_SCALE);
    if (rectsOverlap(18400, 12550, 800, 500, lvx, lvy, lvw, lvh)) {
      drawCrosswalk(ctx, 18520, 12660, 560, 48, false);
      drawCrosswalk(ctx, 18520, 12900, 560, 48, false);
    }
    if (rectsOverlap(18400, 7650, 800, 300, lvx, lvy, lvw, lvh)) drawCrosswalk(ctx, 18540, 7700, 520, 46, false);
    if (rectsOverlap(18400, 18050, 800, 300, lvx, lvy, lvw, lvh)) drawCrosswalk(ctx, 18540, 18100, 520, 46, false);
    if (rectsOverlap(10200, 18000, 350, 400, lvx, lvy, lvw, lvh)) drawCrosswalk(ctx, 10260, 18080, 46, 240, true);
    if (rectsOverlap(10200, 12600, 350, 400, lvx, lvy, lvw, lvh)) drawCrosswalk(ctx, 10260, 12680, 46, 240, true);
    if (rectsOverlap(7000, 26300, 400, 200, lvx, lvy, lvw, lvh)) drawCrosswalk(ctx, 7040, 26360, 240, 44, false);

    for (const [bx, by] of [[10640, 15800], [14800, 12620], [26380, 14200]]) {
      if (rectsOverlap(bx - 60, by - 40, 120, 80, lvx, lvy, lvw, lvh)) drawBusShelter(ctx, bx, by);
    }

    // 휴먼링 보행육교 (도로 위를 건너는 목재/석재 육교, 통행 가능)
    if (rectsOverlap(9800, 21700, 1300, 260, lvx, lvy, lvw, lvh)) {
      ctx.fillStyle = "#D6C5A3"; ctx.fillRect(9800, 21730, 1280, 190);
      ctx.fillStyle = "#9A3412"; ctx.fillRect(9800, 21790, 1280, 65);
      ctx.strokeStyle = "#78350F"; ctx.lineWidth = 4; ctx.strokeRect(9800, 21730, 1280, 190);
    }
    if (rectsOverlap(23400, 22100, 2800, 260, lvx, lvy, lvw, lvh)) {
      ctx.fillStyle = "#D6C5A3"; ctx.fillRect(23400, 22130, 2800, 190);
      ctx.fillStyle = "#9A3412"; ctx.fillRect(23400, 22190, 2800, 65);
      ctx.strokeStyle = "#78350F"; ctx.lineWidth = 4; ctx.strokeRect(23400, 22130, 2800, 190);
    }

    // 트램 차량 도트
    for (const ty of [3800, 16800]) {
      if (rectsOverlap(LX_BOSS - 40, ty - 80, 80, 160, lvx, lvy, lvw, lvh)) drawTramCar(ctx, LX_BOSS, ty);
    }
    ctx.restore();

    // 11. 공간 해시 내 건물 렌더링
    for (let cy = cy0; cy <= cy1; cy++) {
      const row = cy * GRID_N;
      for (let cx = cx0; cx <= cx1; cx++) {
        for (const b of bldGrid[row + cx]) {
          if (b.stamp === frameStamp) continue;
          b.stamp = frameStamp;
          if (rectsOverlap(b.x - 50, b.y - 20, b.w + 100, b.h + 40, vx, vy, vw, vh)) {
            drawBuilding(ctx, b);
          }
        }
      }
    }

    // 12. 공간 해시 내 가로수/공원 나무 렌더링
    for (let cy = cy0; cy <= cy1; cy++) {
      const row = cy * GRID_N;
      for (let cx = cx0; cx <= cx1; cx++) {
        for (const t of treeGrid[row + cx]) {
          if (t.stamp === frameStamp) continue;
          t.stamp = frameStamp;
          if (rectsOverlap(t.x - 40, t.y - 40, 80, 80, vx, vy, vw, vh)) {
            drawPixelTree(ctx, t.x, t.y, t.r);
          }
        }
      }
    }
  }

  function drawLandmarkLabel(ctx, cx, y, label, strokeCol, textCol) {
    ctx.save();
    ctx.font = "bold 20px sans-serif";
    ctx.textAlign = "center";
    const tw = ctx.measureText(label).width + 28;
    ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
    ctx.fillRect(cx - tw / 2, y, tw, 34);
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - tw / 2, y, tw, 34);
    ctx.fillStyle = textCol;
    ctx.fillText(label, cx, y + 24);
    ctx.restore();
  }

  function drawBuildingDamageOverlay(ctx, b) {
    const ratio = Math.max(0, Math.min(1, b.hp / Math.max(1, b.maxHp)));
    const dmgRatio = 1 - ratio;
    ctx.save();
    if (b.shakeTimer > 0) {
      const shx = Math.sin(b.shakeTimer * 2.1) * 3;
      const shy = Math.cos(b.shakeTimer * 1.7) * 2;
      ctx.translate(shx, shy);
    }

    // Damage cracks scaled by missing HP
    const seed = b.crackSeed || 17;
    const crackCount = Math.max(2, Math.min(8, Math.ceil(dmgRatio * 8)));
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let k = 0; k < crackCount; k++) {
      const ox = b.x + (((seed * (k + 3) * 73) % 79 + 10) / 100) * b.w;
      const oy = b.y + (((seed * (k + 5) * 41) % 76 + 12) / 100) * b.h;
      const ang = (((seed + k * 97) % 360) * Math.PI) / 180;
      const segLen = 20 + dmgRatio * 42;
      const mx = ox + Math.cos(ang) * segLen * 0.55 + Math.sin(ang) * 7;
      const my = oy + Math.sin(ang) * segLen * 0.55 - Math.cos(ang) * 7;
      const ex = ox + Math.cos(ang) * segLen;
      const ey = oy + Math.sin(ang) * segLen;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(mx, my);
      ctx.lineTo(ex, ey);
      ctx.strokeStyle = "rgba(15, 23, 42, 0.85)";
      ctx.lineWidth = 3.6;
      ctx.stroke();
      ctx.strokeStyle = dmgRatio > 0.5 ? "rgba(251, 146, 60, 0.72)" : "rgba(148, 163, 184, 0.65)";
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    // Hit flash border
    if (b.hitFlash > 0) {
      ctx.strokeStyle = `rgba(254, 240, 138, ${Math.min(1, b.hitFlash / 6).toFixed(2)})`;
      ctx.lineWidth = 3;
      ctx.strokeRect(b.x - 2, b.y - 2, b.w + 4, b.h + 4);
    }

    // Sleek compact building HP bar (only shown while damaged)
    const bw = b.isCover
      ? Math.max(36, Math.min(76, Math.round(b.w * 0.85)))
      : Math.max(76, Math.min(126, Math.round(b.w * 0.45)));
    const bx = Math.round(b.x + b.w / 2 - bw / 2);
    const by = Math.round(b.y - 14);
    ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
    ctx.fillRect(bx - 1, by - 1, bw + 2, 7);
    ctx.fillStyle = ratio > 0.5 ? "#F59E0B" : "#EF4444";
    ctx.fillRect(bx, by, Math.max(2, Math.round(bw * ratio)), 5);
    ctx.restore();
  }

  function drawDynamicOverlays(ctx, camX, camY, viewW, viewH, tick, opts) {
    const vx = camX - 40, vy = camY - 40, vw = viewW + 80, vh = viewH + 80;
    drawInteractProps(ctx, vx, vy, vw, vh, tick);
    if (damagedBuildings.size > 0) {
      for (const b of damagedBuildings) {
        if (b.destroyed || b.hp >= b.maxHp) continue;
        if (rectsOverlap(b.x - 30, b.y - 30, b.w + 60, b.h + 60, vx, vy, vw, vh)) {
          drawBuildingDamageOverlay(ctx, b);
        }
      }
    }
    if (rectsOverlap(BOSS_X - 180, BOSS_Y - 180, 360, 360, vx, vy, vw, vh)) {
      const fPulse = ((tick || 0) * 1.6) % 120;
      ctx.strokeStyle = "rgba(224, 242, 254, 0.55)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(BOSS_X, BOSS_Y, 20 + fPulse, 0, Math.PI * 2);
      ctx.stroke();
    }
    if ((!opts || !opts.hideSafeZone) && rectsOverlap(SPAWN_X - 350, SPAWN_Y - 350, 700, 700, vx, vy, vw, vh)) {
      ctx.save();
      ctx.strokeStyle = "#38BDF8";
      ctx.lineWidth = 5;
      ctx.setLineDash([14, 9]);
      ctx.beginPath();
      ctx.arc(SPAWN_X, SPAWN_Y, 310, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
    if (rectsOverlap(BOSS_X - 230, BOSS_Y - 230, 460, 460, vx, vy, vw, vh)) {
      ctx.save();
      ctx.strokeStyle = "#FACC15";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(BOSS_X, BOSS_Y, 195, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    // 3개 핵심 랜드마크 라벨 (타일 경계 절단 방지 + 네이티브 선명도)
    if (rectsOverlap(sc(6250) - 60, sc(26650), sc(1300), 120, vx, vy, vw, vh)) {
      drawLandmarkLabel(ctx, sc(6840), sc(26668), "위례솔중학교", "#38BDF8", "#F8FAFC");
    }
    if (rectsOverlap(sc(7650) - 60, sc(16260), sc(1570), 120, vx, vy, vw, vh)) {
      drawLandmarkLabel(ctx, sc(8375), sc(16278), "스타필드시티", "#F59E0B", "#F8FAFC");
    }
    if (rectsOverlap(BOSS_X - 200, sc(9000), 400, 80, vx, vy, vw, vh)) {
      drawLandmarkLabel(ctx, BOSS_X, sc(9020), "위례 중앙광장", "#FACC15", "#FDE047");
    }
  }

  function invalidateTilesForRect(x, y, w, h, invalidateMini) {
    if (invalidateMini) miniCanvasCache = null;
    if (tileCache.size === 0) return;
    const maxIdx = Math.ceil(WORLD_W / TILE) - 1;
    const tx0 = Math.max(0, Math.floor((x - TILE_PAD) / TILE));
    const ty0 = Math.max(0, Math.floor((y - TILE_PAD) / TILE));
    const tx1 = Math.min(maxIdx, Math.floor((x + w + TILE_PAD) / TILE));
    const ty1 = Math.min(maxIdx, Math.floor((y + h + TILE_PAD) / TILE));
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const key = (ty << 10) | tx;
        const old = tileCache.get(key);
        if (old) {
          tileCache.delete(key);
          old.width = 0;
          old.height = 0;
        }
      }
    }
  }

  function getWorldTile(txIdx, tyIdx) {
    const key = (tyIdx << 10) | txIdx;
    const hit = tileCache.get(key);
    if (hit) {
      tileCache.delete(key);
      tileCache.set(key, hit);
      return hit;
    }
    if (tileCache.size >= MAX_TILES) {
      const oldestKey = tileCache.keys().next().value;
      const old = tileCache.get(oldestKey);
      tileCache.delete(oldestKey);
      if (old) { old.width = 0; old.height = 0; }
    }
    const tc = document.createElement("canvas");
    tc.width = TILE + TILE_PAD;
    tc.height = TILE + TILE_PAD;
    const tctx = tc.getContext("2d");
    const wx = txIdx * TILE;
    const wy = tyIdx * TILE;
    tctx.translate(-wx, -wy);
    drawStaticWorld(tctx, wx, wy, TILE + TILE_PAD, TILE + TILE_PAD);
    tileCache.set(key, tc);
    return tc;
  }

  function drawViewport(ctx, camX, camY, viewW, viewH, tick, opts) {
    if (typeof document === "undefined") {
      drawStaticWorld(ctx, camX, camY, viewW, viewH);
      drawDynamicOverlays(ctx, camX, camY, viewW, viewH, tick, opts);
      return;
    }
    const maxIdx = Math.ceil(WORLD_W / TILE) - 1;
    const tx0 = Math.max(0, Math.floor(camX / TILE));
    const ty0 = Math.max(0, Math.floor(camY / TILE));
    const tx1 = Math.min(maxIdx, Math.floor((camX + viewW) / TILE));
    const ty1 = Math.min(maxIdx, Math.floor((camY + viewH) / TILE));
    const prevSmooth = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    if (camX < 0 || camY < 0 || camX + viewW > WORLD_W || camY + viewH > WORLD_H) {
      ctx.fillStyle = "#4E7A51";
      ctx.fillRect(camX, camY, viewW, viewH);
    }
    for (let ty = ty0; ty <= ty1; ty++) {
      const wy = ty * TILE;
      for (let tx = tx0; tx <= tx1; tx++) {
        ctx.drawImage(getWorldTile(tx, ty), tx * TILE, wy);
      }
    }
    ctx.imageSmoothingEnabled = prevSmooth;
    drawDynamicOverlays(ctx, camX, camY, viewW, viewH, tick, opts);
  }

  // ===========================================================================
  // 5. 충돌 / 안전구역 / 건물 파괴·복구 / 구역명 / 정사각형 미니맵 / 동적 스폰
  // ===========================================================================
  function isSolid(wx, wy, rad) {
    const r = rad || 12;
    if (wx < r + 24 || wx > WORLD_W - r - 24 || wy < r + 24 || wy > WORLD_H - r - 24) return true;
    const cx0 = Math.max(0, Math.floor((wx - r) / CELL));
    const cy0 = Math.max(0, Math.floor((wy - r) / CELL));
    const cx1 = Math.min(GRID_N - 1, Math.floor((wx + r) / CELL));
    const cy1 = Math.min(GRID_N - 1, Math.floor((wy + r) / CELL));
    for (let cy = cy0; cy <= cy1; cy++) {
      const row = cy * GRID_N;
      for (let cx = cx0; cx <= cx1; cx++) {
        const bucket = bldGrid[row + cx];
        for (let i = 0; i < bucket.length; i++) {
          const b = bucket[i];
          if (b.destroyed) continue;
          if (wx + r > b.x && wx - r < b.x + b.w && wy + r > b.y && wy - r < b.y + b.h) return true;
        }
      }
    }
    return false;
  }

  function getBuildingById(id) {
    const idx = Number(id);
    if (!Number.isInteger(idx) || idx < 0 || idx >= BUILDINGS.length) return null;
    return BUILDINGS[idx] || null;
  }

  function queryBuildingsInCircle(cx, cy, r) {
    const res = [];
    const rad = Math.max(4, Number(r) || 0);
    frameStamp++;
    const x0 = Math.max(0, Math.floor((cx - rad - 30) / CELL));
    const y0 = Math.max(0, Math.floor((cy - rad - 30) / CELL));
    const x1 = Math.min(GRID_N - 1, Math.floor((cx + rad + 30) / CELL));
    const y1 = Math.min(GRID_N - 1, Math.floor((cy + rad + 30) / CELL));
    const r2 = rad * rad;
    for (let gy = y0; gy <= y1; gy++) {
      const row = gy * GRID_N;
      for (let gx = x0; gx <= x1; gx++) {
        const bucket = bldGrid[row + gx];
        for (let i = 0; i < bucket.length; i++) {
          const b = bucket[i];
          if (b.destroyed || b.stamp === frameStamp) continue;
          b.stamp = frameStamp;
          const nearX = Math.max(b.x, Math.min(cx, b.x + b.w));
          const nearY = Math.max(b.y, Math.min(cy, b.y + b.h));
          const dx = cx - nearX, dy = cy - nearY;
          if (dx * dx + dy * dy <= r2) res.push(b);
        }
      }
    }
    return res;
  }

  function queryBuildingsAlongRay(x, y, dx, dy, len, halfWidth, maxHits = 16) {
    const res = [];
    const hw = Math.max(2, Number(halfWidth) || 0);
    const L = Math.max(1, Number(len) || 0);
    const ex = x + dx * L;
    const ey = y + dy * L;
    const minX = Math.min(x, ex) - hw - 30;
    const maxX = Math.max(x, ex) + hw + 30;
    const minY = Math.min(y, ey) - hw - 30;
    const maxY = Math.max(y, ey) + hw + 30;
    const gx0 = Math.max(0, Math.floor(minX / CELL));
    const gy0 = Math.max(0, Math.floor(minY / CELL));
    const gx1 = Math.min(GRID_N - 1, Math.floor(maxX / CELL));
    const gy1 = Math.min(GRID_N - 1, Math.floor(maxY / CELL));
    frameStamp++;

    const invDx = Math.abs(dx) > 1e-8 ? 1 / dx : 1e8;
    const invDy = Math.abs(dy) > 1e-8 ? 1 / dy : 1e8;

    for (let gy = gy0; gy <= gy1; gy++) {
      const row = gy * GRID_N;
      for (let gx = gx0; gx <= gx1; gx++) {
        const bucket = bldGrid[row + gx];
        for (let i = 0; i < bucket.length; i++) {
          const b = bucket[i];
          if (b.destroyed || b.stamp === frameStamp) continue;
          b.stamp = frameStamp;

          const rx0 = b.x - hw, rx1 = b.x + b.w + hw;
          const ry0 = b.y - hw, ry1 = b.y + b.h + hw;
          const tx1 = (rx0 - x) * invDx, tx2 = (rx1 - x) * invDx;
          let tmin = Math.min(tx1, tx2);
          let tmax = Math.max(tx1, tx2);
          const ty1 = (ry0 - y) * invDy, ty2 = (ry1 - y) * invDy;
          tmin = Math.max(tmin, Math.min(ty1, ty2));
          tmax = Math.min(tmax, Math.max(ty1, ty2));
          if (tmax >= Math.max(0, tmin) && tmin <= L) {
            const hitT = Math.max(0, tmin);
            res.push({
              b,
              dist: hitT,
              hx: Math.round(x + dx * hitT),
              hy: Math.round(y + dy * hitT)
            });
          }
        }
      }
    }
    res.sort((a, c) => a.dist - c.dist);
    return res.length > maxHits ? res.slice(0, maxHits) : res;
  }

  function raycastFirstSolid(x, y, dx, dy, maxLen, halfWidth = 4) {
    const hits = queryBuildingsAlongRay(x, y, dx, dy, maxLen, halfWidth, 1);
    return hits.length > 0 ? hits[0] : null;
  }

  function hasLineOfSight(x1, y1, x2, y2, pad = 2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.hypot(dx, dy);
    if (dist <= 18) return true;
    const hit = raycastFirstSolid(x1, y1, dx / dist, dy / dist, dist - 10, pad);
    return !hit;
  }

  function damageBuilding(id, dmg) {
    const b = getBuildingById(id);
    if (!b || b.destroyed || b.indestructible) return null;
    const prevHp = b.hp;
    const amount = Math.max(1, Math.round(Number(dmg) || 0));
    b.hp = Math.max(0, b.hp - amount);
    b.hitFlash = 8;
    b.shakeTimer = 10;
    damagedBuildings.add(b);
    let newlyDestroyed = false;
    if (b.hp <= 0) {
      b.destroyed = true;
      newlyDestroyed = true;
      invalidateTilesForRect(b.x - 60, b.y - 60, b.w + 120, b.h + 120, true);
    }
    return { b, prevHp, hp: b.hp, newlyDestroyed, destroyed: b.destroyed };
  }

  function setBuildingState(id, hp, destroyed) {
    const b = getBuildingById(id);
    if (!b) return null;
    const wasDestroyed = b.destroyed;
    const nextHp = Math.max(0, Math.min(b.maxHp, Number(hp) || 0));
    const nextDestroyed = !!destroyed || nextHp <= 0;
    const tookHit = nextHp < b.hp;
    b.hp = nextDestroyed ? 0 : nextHp;
    b.destroyed = nextDestroyed;
    if (tookHit) {
      b.hitFlash = 8;
      b.shakeTimer = 10;
    }
    if (b.destroyed || b.hp < b.maxHp) damagedBuildings.add(b);
    else damagedBuildings.delete(b);
    if (wasDestroyed !== b.destroyed) {
      invalidateTilesForRect(b.x - 60, b.y - 60, b.w + 120, b.h + 120, true);
    }
    return b;
  }

  function restoreBuilding(id) {
    const b = getBuildingById(id);
    if (!b) return null;
    const wasDestroyed = b.destroyed;
    b.destroyed = false;
    b.hp = b.maxHp;
    b.respawnAt = 0;
    b.hitFlash = 0;
    b.shakeTimer = 0;
    damagedBuildings.delete(b);
    if (wasDestroyed) {
      invalidateTilesForRect(b.x - 60, b.y - 60, b.w + 120, b.h + 120, true);
    }
    return b;
  }

  function resetAllBuildings() {
    let anyChanged = false;
    for (const b of damagedBuildings) {
      if (b.destroyed) anyChanged = true;
      b.destroyed = false;
      b.hp = b.maxHp;
      b.respawnAt = 0;
      b.hitFlash = 0;
      b.shakeTimer = 0;
    }
    damagedBuildings.clear();
    if (anyChanged) {
      for (const old of tileCache.values()) {
        if (old) { old.width = 0; old.height = 0; }
      }
      tileCache.clear();
      miniCanvasCache = null;
    }
  }

  function pushOutOfBuilding(entity, b, rad = 14) {
    if (!entity || !b) return false;
    const ex = entity.x, ey = entity.y;
    const pad = rad + 14;
    if (ex + rad > b.x && ex - rad < b.x + b.w && ey + rad > b.y && ey - rad < b.y + b.h) {
      const dLeft = Math.abs(ex - b.x);
      const dRight = Math.abs((b.x + b.w) - ex);
      const dTop = Math.abs(ey - b.y);
      const dBot = Math.abs((b.y + b.h) - ey);
      const minD = Math.min(dLeft, dRight, dTop, dBot);
      if (minD === dLeft) entity.x = Math.max(40, b.x - pad);
      else if (minD === dRight) entity.x = Math.min(WORLD_W - 40, b.x + b.w + pad);
      else if (minD === dTop) entity.y = Math.max(40, b.y - pad);
      else entity.y = Math.min(WORLD_H - 40, b.y + b.h + pad);
      return true;
    }
    return false;
  }

  function tickDamagedBuildings() {
    for (const b of damagedBuildings) {
      if (b.hitFlash > 0) b.hitFlash--;
      if (b.shakeTimer > 0) b.shakeTimer--;
    }
  }

  function isSafeZone(wx, wy) {
    return Math.hypot(wx - SPAWN_X, wy - SPAWN_Y) <= 190;
  }

  function getZoneName(wx, wy) {
    if (Math.hypot(wx - SPAWN_X, wy - SPAWN_Y) <= 340) return "위례솔중학교 (안전 거점)";
    const lx = wx / MAP_SCALE;
    const ly = wy / MAP_SCALE;
    if (lx >= 17400 && lx <= 20200 && ly >= 8950 && ly <= 12450) return "위례 중앙광장 (보스 구역)";
    if (lx >= 17700 && lx <= 19900 && ly >= 12900 && ly <= 20400) return "위례 트랜짓몰";
    if (lx >= 11000 && lx <= 26000 && ly >= 4600 && ly <= 6900) return "창곡천 수변공원";
    if (Math.hypot(lx - 8375, ly - 16850) <= 1300) return "스타필드시티";
    if (lx >= 10800 && lx <= 23600 && ly >= 20800 && ly <= 24400) return "위례 휴먼링 · 호수공원";
    if (lx < 4400) return "위례동로 서부";
    if (lx > 26400) return "위례서로 동부";
    if (ly < 7800) return "위례 북부";
    if (ly < 12800) return "위례순환로";
    if (ly < 18200) return "위례중앙로 · 위례대로";
    if (ly < 24800) return "위례광장로";
    return "위례북로 · 위례솔중 인근";
  }

  function buildMiniCache() {
    if (miniCanvasCache || typeof document === "undefined") return miniCanvasCache;
    const S = 240;
    const mc = document.createElement("canvas");
    mc.width = S; mc.height = S;
    const c = mc.getContext("2d");
    const sx = S / WORLD_W, sy = S / WORLD_H;
    const lsx = S / 32000, lsy = S / 32000;

    c.fillStyle = "#3E6642";
    c.fillRect(0, 0, S, S);

    // 아파트 패드
    c.fillStyle = "#8492A6";
    for (const p of PADS) c.fillRect(p.x * sx, p.y * sy, Math.max(1, p.w * sx), Math.max(1, p.h * sy));

    // 수변공원 · 휴먼링 · 중앙광장 · 트랜짓몰 · 학교
    c.fillStyle = "#0EA5E9";
    c.fillRect(11600 * lsx, 5050 * lsy, 13800 * lsx, 1300 * lsy);
    c.fillStyle = "#2E5B34";
    c.fillRect(10800 * lsx, 20800 * lsy, 12800 * lsx, 3600 * lsy);
    c.fillStyle = "#0EA5E9";
    c.fillRect(13600 * lsx, 22100 * lsy, 2400 * lsx, 1000 * lsy);
    c.fillStyle = "#D6CFC2";
    c.fillRect(17700 * lsx, 3400 * lsy, 2200 * lsx, 17000 * lsy);
    c.fillStyle = "#E5DFD3";
    c.fillRect(17400 * lsx, 9000 * lsy, 2800 * lsx, 3400 * lsy);
    c.fillStyle = "#B85C4B";
    c.fillRect(5720 * lsx, 26580 * lsy, 2400 * lsx, 1950 * lsy);
    c.fillStyle = "#22C55E";
    c.fillRect(4900 * lsx, 16200 * lsy, 2200 * lsx, 1700 * lsy);

    // 도로
    c.strokeStyle = "#334155";
    c.lineCap = "round";
    for (const r of ROADS) {
      c.lineWidth = Math.max(1.5, r.width * sx);
      c.beginPath();
      r.pts.forEach((p, i) => (i === 0 ? c.moveTo(p[0] * sx, p[1] * sy) : c.lineTo(p[0] * sx, p[1] * sy)));
      c.stroke();
    }

    // 건물 & 엄폐물 실루엣
    for (const b of BUILDINGS) {
      c.fillStyle = b.destroyed ? "#64748B" : b.indestructible ? "#94A3B8" : b.isCover ? "#9A3412" : "#475569";
      c.fillRect(b.x * sx, b.y * sy, Math.max(1.2, b.w * sx), Math.max(1.2, b.h * sy));
    }

    miniCanvasCache = mc;
    return miniCanvasCache;
  }

  function drawMinimap(mctx, mw, mh) {
    mctx.save();
    mctx.imageSmoothingEnabled = false;
    mctx.fillStyle = "#0F172A";
    mctx.fillRect(0, 0, mw, mh);
    const cache = buildMiniCache();
    if (cache) mctx.drawImage(cache, 0, 0, mw, mh);

    const sx = mw / WORLD_W, sy = mh / WORLD_H;
    // 학교 안전거점(반투명 외곽선 원), 스타필드(윤곽 다이아몬드), 중앙광장(윤곽 금색 원)
    mctx.fillStyle = "rgba(56, 189, 248, 0.24)";
    mctx.strokeStyle = "#7DD3FC";
    mctx.lineWidth = 1.2;
    mctx.beginPath(); mctx.arc(SPAWN_X * sx, SPAWN_Y * sy, 4.5, 0, Math.PI * 2); mctx.fill(); mctx.stroke();

    const sfx = sc(8375) * sx, sfy = sc(16850) * sy, sfd = 3.2;
    mctx.fillStyle = "#FB923C";
    mctx.strokeStyle = "#0F172A";
    mctx.lineWidth = 1.1;
    mctx.beginPath();
    mctx.moveTo(sfx, sfy - sfd);
    mctx.lineTo(sfx + sfd, sfy);
    mctx.lineTo(sfx, sfy + sfd);
    mctx.lineTo(sfx - sfd, sfy);
    mctx.closePath();
    mctx.fill();
    mctx.stroke();

    mctx.fillStyle = "#FACC15";
    mctx.strokeStyle = "#0F172A";
    mctx.lineWidth = 1.2;
    mctx.beginPath(); mctx.arc(BOSS_X * sx, BOSS_Y * sy, 4.0, 0, Math.PI * 2); mctx.fill(); mctx.stroke();
    mctx.restore();
  }

  function drawMinimapRegion(mctx, mw, mh, minX, minY, span) {
    const safeSpan = Math.max(600, Math.min(WORLD_W, Number(span) || WORLD_W));
    const clampedX = Math.max(0, Math.min(WORLD_W - safeSpan, Number(minX) || 0));
    const clampedY = Math.max(0, Math.min(WORLD_H - safeSpan, Number(minY) || 0));
    mctx.save();
    mctx.imageSmoothingEnabled = true;
    mctx.fillStyle = "#0F172A";
    mctx.fillRect(0, 0, mw, mh);
    const cache = buildMiniCache();
    if (cache) {
      const S = cache.width;
      const sx = (clampedX / WORLD_W) * S;
      const sy = (clampedY / WORLD_H) * S;
      const sw = Math.max(4, (safeSpan / WORLD_W) * S);
      const sh = Math.max(4, (safeSpan / WORLD_H) * S);
      mctx.drawImage(cache, sx, sy, sw, sh, 0, 0, mw, mh);
    }
    mctx.restore();
    return { minX: clampedX, minY: clampedY, span: safeSpan };
  }

  function findSpawnNear(cx, cy, minDist, maxDist, rad) {
    const r = rad || 22;
    const lo = minDist || 240;
    const hi = maxDist || 720;
    for (let i = 0; i < 28; i++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = lo + Math.random() * (hi - lo);
      const x = Math.round(cx + Math.cos(ang) * dist);
      const y = Math.round(cy + Math.sin(ang) * dist);
      if (x < 60 || x > WORLD_W - 60 || y < 60 || y > WORLD_H - 60) continue;
      if (isSafeZone(x, y)) continue;
      if (!isSolid(x, y, r)) return { x, y };
    }
    return null;
  }

  function getMonsterSpawnPoints() {
    const pts = [];
    for (let y = 480; y <= WORLD_H - 480; y += 760) {
      for (let x = 480; x <= WORLD_W - 480; x += 760) {
        if (Math.hypot(x - SPAWN_X, y - SPAWN_Y) < 380) continue;
        if (!isSolid(x, y, 24)) pts.push({ x, y });
      }
    }
    for (let y = 1150; y <= 6050; y += 500) {
      if (!isSolid(BOSS_X, y, 24)) pts.push({ x: BOSS_X, y });
    }
    for (let x = 3450; x <= 6950; x += 560) {
      if (!isSolid(x, sc(22600), 24)) pts.push({ x, y: sc(22600) });
    }
    return pts;
  }


  // =============================================================================
  // INTERACTIVE GIMMICKS (1, 2, 3, 4 ONLY)
  // 1) 쇼핑카트·공유 킥보드 탑승 & 미사일 사출
  // 2) 길가 사물 집어 던지기 (소화전 물대포 · 벤치 · 쓰레기통 · 나무상자)
  // 3) 위례선 트램 강제 호출
  // 4) 하수구 맨홀 잠입 & 뚜껑 날리며 기습 튀어나오기
  // =============================================================================
  const INTERACT_PROPS = [];
  function addInteractProp(id, kind, x, y, label, icon, color, cdMs, extra) {
    let px = Math.round(x), py = Math.round(y);
    if (isSolid(px, py, 16)) {
      const dirs = [[0,42],[42,0],[0,-42],[-42,0],[42,42],[-42,-42],[42,-42],[-42,42],[0,84],[84,0],[-84,0],[0,-84]];
      for (const [dx, dy] of dirs) {
        if (!isSolid(px + dx, py + dy, 16)) { px += dx; py += dy; break; }
      }
    }
    INTERACT_PROPS.push(Object.assign({
      id, kind, x: px, y: py, r: 22, label, icon, color, cdMs: cdMs || 10000, cdUntil: 0
    }, extra || {}));
  }

  // 1) 쇼핑카트 & 공유 킥보드
  addInteractProp("cart_school", "cart", SPAWN_X + 115, SPAWN_Y - 55, "공유 킥보드 탑승 (돌진·미사일 사출)", "🛴", "#38BDF8", 12000, { vehicleName: "공유 킥보드", vehicleIcon: "🛴" });
  addInteractProp("cart_starfield", "cart", sc(8375) + 170, sc(16850) + 110, "스타필드 쇼핑카트 탑승 (볼링 돌진!)", "🛒", "#F59E0B", 12000, { vehicleName: "쇼핑카트", vehicleIcon: "🛒" });
  addInteractProp("cart_plaza", "cart", BOSS_X - 180, BOSS_Y + 150, "공유 킥보드 탑승 (돌진·미사일 사출)", "🛴", "#38BDF8", 12000, { vehicleName: "공유 킥보드", vehicleIcon: "🛴" });
  addInteractProp("cart_transit", "cart", BOSS_X + 145, sc(16400), "스타필드 쇼핑카트 탑승 (볼링 돌진!)", "🛒", "#F59E0B", 12000, { vehicleName: "쇼핑카트", vehicleIcon: "🛒" });

  // 2) 길가 사물 집어 던지기 (소화전: 6초 고압 물대포 / 벤치 / 쓰레기통)
  addInteractProp("throw_hydrant_school", "throwable", SPAWN_X - 95, SPAWN_Y + 60, "소화전 뽑아 들기 (던지면 물대포!)", "🚒", "#EF4444", 10000, { throwType: "hydrant", throwIcon: "🧯", throwName: "소화전" });
  addInteractProp("throw_hydrant_plaza", "throwable", BOSS_X + 165, BOSS_Y - 95, "소화전 뽑아 들기 (던지면 물대포!)", "🚒", "#EF4444", 10000, { throwType: "hydrant", throwIcon: "🧯", throwName: "소화전" });
  addInteractProp("throw_hydrant_starfield", "throwable", sc(8375) - 150, sc(16850) - 120, "소화전 뽑아 들기 (던지면 물대포!)", "🚒", "#EF4444", 10000, { throwType: "hydrant", throwIcon: "🧯", throwName: "소화전" });
  addInteractProp("throw_bench_school", "throwable", SPAWN_X + 70, SPAWN_Y + 95, "공원 벤치 번쩍 들기 (투척 기절)", "🪑", "#D97706", 8000, { throwType: "bench", throwIcon: "🪑", throwName: "벤치" });
  addInteractProp("throw_trash_transit", "throwable", BOSS_X - 135, sc(15200), "철제 쓰레기통 들기 (투척 넉백)", "🗑️", "#94A3B8", 8000, { throwType: "trash", throwIcon: "🗑️", throwName: "쓰레기통" });
  addInteractProp("throw_bench_lake", "throwable", sc(14800) + 120, sc(22600) - 190, "호수 벤치 번쩍 들기 (투척 기절)", "🪑", "#D97706", 8000, { throwType: "bench", throwIcon: "🪑", throwName: "벤치" });

  // 3) 위례선 트램 강제 호출
  addInteractProp("tram_ctrl_plaza", "tram_ctrl", BOSS_X - 95, BOSS_Y + 195, "위례선 트램 강제 호출! (선로 쓸어버림)", "🚋", "#22D3EE", 18000, { railX: BOSS_X, startY: sc(21500), endY: sc(7500), dir: -1 });
  addInteractProp("tram_ctrl_transit", "tram_ctrl", BOSS_X + 95, sc(18200), "위례선 트램 강제 호출! (선로 쓸어버림)", "🚋", "#22D3EE", 18000, { railX: BOSS_X, startY: sc(7500), endY: sc(21500), dir: 1 });

  // 4) 하수구 맨홀 잠입 & 기습 튀어나오기
  addInteractProp("manhole_school", "manhole", SPAWN_X - 130, SPAWN_Y - 105, "하수구 맨홀 잠입 → 중앙광장 기습!", "🕳️", "#A855F7", 9000, { destId: "manhole_plaza", destName: "위례 중앙광장" });
  addInteractProp("manhole_plaza", "manhole", BOSS_X + 195, BOSS_Y + 170, "하수구 맨홀 잠입 → 스타필드 기습!", "🕳️", "#A855F7", 9000, { destId: "manhole_starfield", destName: "스타필드시티" });
  addInteractProp("manhole_starfield", "manhole", sc(8375) + 185, sc(16850) - 140, "하수구 맨홀 잠입 → 호수공원 기습!", "🕳️", "#A855F7", 9000, { destId: "manhole_lake", destName: "휴먼링 호수공원" });
  addInteractProp("manhole_lake", "manhole", sc(14800) - 160, sc(22600) + 170, "하수구 맨홀 잠입 → 위례솔중 기습!", "🕳️", "#A855F7", 9000, { destId: "manhole_school", destName: "위례솔중학교" });

  function getBuildingInteraction(b) {
    if (!b || b.destroyed) return null;
    if (b.style === "cover_crate") {
      return { action: "pickup_crate", icon: "📦", label: "나무상자 뽑아 들기 (F로 투척!)", color: "#FBBF24", cdMs: 7000 };
    }
    return null;
  }

  function getPropById(id) {
    for (let i = 0; i < INTERACT_PROPS.length; i++) {
      if (INTERACT_PROPS[i].id === id) return INTERACT_PROPS[i];
    }
    return null;
  }

  function setPropCooldown(id, cdMs) {
    const p = getPropById(id);
    if (p) p.cdUntil = Date.now() + (cdMs || p.cdMs || 10000);
  }

  function queryNearestInteractable(wx, wy, maxDist) {
    const limit = maxDist || 100;
    let best = null;
    let bestDist = limit;
    const now = Date.now();

    for (let i = 0; i < INTERACT_PROPS.length; i++) {
      const p = INTERACT_PROPS[i];
      const d = Math.hypot(wx - p.x, wy - p.y);
      if (d < bestDist) {
        bestDist = d;
        best = {
          targetKind: "prop", targetId: p.id, action: p.kind,
          x: p.x, y: p.y, icon: p.icon, label: p.label, color: p.color,
          cdMs: p.cdMs, cdRemainMs: Math.max(0, (p.cdUntil || 0) - now), prop: p
        };
      }
    }

    const blds = queryBuildingsInCircle(wx, wy, limit + 36);
    for (let i = 0; i < blds.length; i++) {
      const b = blds[i];
      if (b.destroyed) continue;
      const info = getBuildingInteraction(b);
      if (!info) continue;
      const cx = Math.max(b.x, Math.min(wx, b.x + b.w));
      const cy = Math.max(b.y, Math.min(wy, b.y + b.h));
      const d = Math.hypot(wx - cx, wy - cy);
      if (d < bestDist) {
        bestDist = d;
        best = {
          targetKind: "building", targetId: String(b.id), action: info.action,
          x: cx, y: cy, bx: b.x + b.w * 0.5, by: b.y,
          icon: info.icon, label: info.label, color: info.color,
          cdMs: info.cdMs, cdRemainMs: Math.max(0, (b._interactCdUntil || 0) - now), building: b
        };
      }
    }
    return best;
  }

  function drawPixelPropSprite(ctx, p) {
    // Crisp 2px pixel-art object rendering (no emoji circles)
    const t = p.type;
    if (t === "cart") {
      // Shopping cart
      ctx.fillStyle = "rgba(15,23,42,0.35)"; ctx.fillRect(-13, 9, 26, 5);
      ctx.fillStyle = "#2563EB"; ctx.fillRect(-14, -10, 4, 14); // handle bar
      ctx.fillStyle = "#1E40AF"; ctx.fillRect(-16, -11, 5, 3);  // grip
      ctx.fillStyle = "#94A3B8"; ctx.fillRect(-10, -8, 22, 13); // basket outer
      ctx.fillStyle = "#E2E8F0"; ctx.fillRect(-8, -6, 18, 9);   // basket inner
      ctx.fillStyle = "#64748B";
      ctx.fillRect(-4, -6, 2, 9); ctx.fillRect(2, -6, 2, 9); ctx.fillRect(7, -6, 2, 9);
      ctx.fillRect(-8, -2, 18, 2);
      ctx.fillStyle = "#475569"; ctx.fillRect(-10, 5, 22, 3);   // base frame
      ctx.fillStyle = "#0F172A"; ctx.fillRect(-9, 8, 5, 5); ctx.fillRect(5, 8, 5, 5); // wheels
      ctx.fillStyle = "#CBD5E1"; ctx.fillRect(-7, 10, 2, 2); ctx.fillRect(7, 10, 2, 2);
    } else if (t === "scooter") {
      // Shared electric kickboard
      ctx.fillStyle = "rgba(15,23,42,0.35)"; ctx.fillRect(-12, 9, 24, 4);
      ctx.fillStyle = "#84CC16"; ctx.fillRect(-10, -13, 8, 3);  // lime handlebar
      ctx.fillStyle = "#1E293B"; ctx.fillRect(-7, -10, 3, 17);  // stem
      ctx.fillStyle = "#A3E635"; ctx.fillRect(-7, -8, 3, 5);    // accent stripe
      ctx.fillStyle = "#334155"; ctx.fillRect(-8, 6, 20, 4);    // deck
      ctx.fillStyle = "#84CC16"; ctx.fillRect(-6, 7, 16, 2);
      ctx.fillStyle = "#0F172A"; ctx.fillRect(-11, 8, 5, 5); ctx.fillRect(8, 8, 5, 5); // wheels
      ctx.fillStyle = "#E2E8F0"; ctx.fillRect(-9, 10, 2, 2); ctx.fillRect(10, 10, 2, 2);
    } else if (t === "hydrant") {
      // Fire hydrant
      ctx.fillStyle = "rgba(15,23,42,0.38)"; ctx.fillRect(-9, 10, 18, 4);
      ctx.fillStyle = "#991B1B"; ctx.fillRect(-8, 7, 16, 4);    // base flange
      ctx.fillStyle = "#EF4444"; ctx.fillRect(-6, -8, 12, 16);  // body
      ctx.fillStyle = "#FCA5A5"; ctx.fillRect(-4, -6, 3, 12);   // highlight
      ctx.fillStyle = "#DC2626"; ctx.fillRect(-10, -4, 4, 5); ctx.fillRect(6, -4, 4, 5); // side nozzles
      ctx.fillStyle = "#E2E8F0"; ctx.fillRect(-11, -3, 2, 3); ctx.fillRect(9, -3, 2, 3);
      ctx.fillStyle = "#B91C1C"; ctx.fillRect(-7, -10, 14, 3);  // dome rim
      ctx.fillStyle = "#EF4444"; ctx.fillRect(-4, -13, 8, 3);   // top cap
      ctx.fillStyle = "#FDE047"; ctx.fillRect(-2, -15, 4, 2);   // bolt
    } else if (t === "bench") {
      // Park wooden bench
      ctx.fillStyle = "rgba(15,23,42,0.35)"; ctx.fillRect(-15, 8, 30, 4);
      ctx.fillStyle = "#1E293B"; ctx.fillRect(-13, -7, 3, 17); ctx.fillRect(10, -7, 3, 17); // legs
      ctx.fillStyle = "#92400E"; ctx.fillRect(-15, -9, 30, 5);  // backrest slat 1
      ctx.fillStyle = "#B45309"; ctx.fillRect(-15, -3, 30, 4);  // backrest slat 2
      ctx.fillStyle = "#D97706"; ctx.fillRect(-16, 2, 32, 5);   // seat plank
      ctx.fillStyle = "#F59E0B"; ctx.fillRect(-15, 3, 30, 2);   // highlight
    } else if (t === "trash") {
      // Street trash bin
      ctx.fillStyle = "rgba(15,23,42,0.35)"; ctx.fillRect(-9, 10, 18, 4);
      ctx.fillStyle = "#334155"; ctx.fillRect(-8, -6, 16, 17);  // body
      ctx.fillStyle = "#475569"; ctx.fillRect(-6, -4, 12, 13);
      ctx.fillStyle = "#64748B"; ctx.fillRect(-10, -10, 20, 4); // lid
      ctx.fillStyle = "#94A3B8"; ctx.fillRect(-4, -12, 8, 2);   // handle
      ctx.fillStyle = "#38BDF8"; ctx.fillRect(-4, 0, 8, 5);     // recycle badge
      ctx.fillStyle = "#E0F2FE"; ctx.fillRect(-2, 1, 4, 3);
    } else if (t === "tram_ctrl") {
      // Wirye Line Tram Signal Box
      ctx.fillStyle = "rgba(15,23,42,0.38)"; ctx.fillRect(-8, 11, 16, 4);
      ctx.fillStyle = "#475569"; ctx.fillRect(-3, -2, 6, 14);   // pole
      ctx.fillStyle = "#EAB308"; ctx.fillRect(-9, -15, 18, 14); // signal housing
      ctx.fillStyle = "#1E293B"; ctx.fillRect(-7, -13, 14, 10); // screen
      ctx.fillStyle = "#22C55E"; ctx.fillRect(-5, -11, 4, 4);   // green light
      ctx.fillStyle = "#FACC15"; ctx.fillRect(1, -11, 4, 4);    // yellow light
      ctx.fillStyle = "#38BDF8"; ctx.fillRect(-5, -6, 10, 2);   // track bar
    } else if (t === "manhole") {
      // Sewer Manhole cover
      ctx.fillStyle = "#1E293B"; ctx.fillRect(-12, -10, 24, 20);
      ctx.fillStyle = "#334155"; ctx.fillRect(-10, -12, 20, 24);
      ctx.fillStyle = "#475569"; ctx.fillRect(-9, -9, 18, 18);
      ctx.fillStyle = "#0F172A";
      ctx.fillRect(-7, -1, 14, 2); ctx.fillRect(-1, -7, 2, 14);
      ctx.fillRect(-6, -6, 3, 3); ctx.fillRect(3, -6, 3, 3);
      ctx.fillRect(-6, 3, 3, 3); ctx.fillRect(3, 3, 3, 3);
      ctx.fillStyle = "#94A3B8"; ctx.fillRect(-8, -8, 16, 1);
    } else {
      ctx.fillStyle = p.color || "#F59E0B";
      ctx.fillRect(-8, -8, 16, 16);
    }
  }

  function drawInteractProps(ctx, vx, vy, vw, vh, tick) {
    const now = Date.now();
    const pulse = 0.5 + 0.5 * Math.sin((tick || 0) * 0.09);
    ctx.save();
    for (let i = 0; i < INTERACT_PROPS.length; i++) {
      const p = INTERACT_PROPS[i];
      if (p.x + 48 < vx || p.x - 48 > vx + vw || p.y + 48 < vy || p.y - 48 > vy + vh) continue;
      const onCd = (p.cdUntil || 0) > now;
      ctx.save();
      ctx.translate(Math.round(p.x), Math.round(p.y));
      ctx.globalAlpha = onCd ? 0.38 : 1;

      if (!onCd) {
        // Subtle ground highlight ring so interactive pixel props are easy to spot
        ctx.strokeStyle = (p.color || "#F59E0B") + "88";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.ellipse(0, 10, 15 + pulse * 2.5, 6 + pulse * 1.1, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      drawPixelPropSprite(ctx, p);

      if (onCd) {
        const rem = Math.ceil(((p.cdUntil || 0) - now) / 1000);
        ctx.font = "bold 10px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillStyle = "#0F172A"; ctx.fillText(rem + "s", 1, 21);
        ctx.fillStyle = "#F8FAFC"; ctx.fillText(rem + "s", 0, 20);
      }
      ctx.restore();
    }
    ctx.restore();
  }

  function initMapCanvas() {
    return buildMiniCache();
  }

  global.WIRYE_MAP = {
    MAP_SCALE, WORLD_W, WORLD_H, SPAWN_X, SPAWN_Y, BOSS_X, BOSS_Y,
    BUILDINGS, damagedBuildings,
    initMapCanvas, drawViewport, isSolid, isSafeZone, getZoneName,
    drawMinimap, drawMinimapRegion, findSpawnNear, getMonsterSpawnPoints,
    getBuildingById, queryBuildingsInCircle, queryBuildingsAlongRay,
    raycastFirstSolid, hasLineOfSight,
    damageBuilding, setBuildingState, restoreBuilding, resetAllBuildings,
    pushOutOfBuilding, tickDamagedBuildings,
    INTERACT_PROPS, getBuildingInteraction, getPropById, setPropCooldown, queryNearestInteractable
  };
})(typeof window !== "undefined" ? window : globalThis);
