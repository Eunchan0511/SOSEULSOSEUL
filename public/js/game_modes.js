/**
 * Shared Novel Game Modes Catalog, Teams, Relics, Voting & Arena Helpers
 * Used identically by Node.js (server.js / vote_manager.js / match_manager.js) and Browser UI/Renderer.
 */
(function (global) {
  "use strict";

  const OPEN_WORLD_ID = "open_world";
  const SERVER_VERSION = 3;

  const VOTE_DURATION_MS = 15000;
  const REJECT_COOLDOWN_MS = 10000;
  const CANCEL_COOLDOWN_MS = 5000;
  const REQUESTER_CANCEL_COOLDOWN_MS = 10000;
  const POST_MATCH_GRACE_MS = 5000;
  const RETURN_GRACE_MS = 10000;
  const COUNTDOWN_MS = 3000;
  const ENDED_MS = 5000;

  const TEAMS = {
    blue: {
      id: "blue",
      defaultName: "블루팀",
      badge: "B",
      color: "#38BDF8",
      dark: "#075985",
      glow: "rgba(56,189,248,0.28)"
    },
    red: {
      id: "red",
      defaultName: "레드팀",
      badge: "R",
      color: "#F43F5E",
      dark: "#9F1239",
      glow: "rgba(244,63,94,0.28)"
    },
    hunter: {
      id: "hunter",
      defaultName: "밤의 가면단",
      badge: "술래",
      color: "#C026D3",
      dark: "#581C87",
      glow: "rgba(192,38,211,0.34)"
    },
    survivor: {
      id: "survivor",
      defaultName: "위례 생존자",
      badge: "생존",
      color: "#22C55E",
      dark: "#14532D",
      glow: "rgba(34,197,94,0.26)"
    },
    coop: {
      id: "coop",
      defaultName: "위례 연합",
      badge: "C",
      color: "#22D3EE",
      dark: "#164E63",
      glow: "rgba(34,211,238,0.25)"
    }
  };

  const RELICS = {
    honguipo: {
      id: "honguipo",
      name: "[홍의포]",
      shortName: "홍의포",
      icon: "💥",
      color: "#FB923C",
      desc: "공격력 +35% · 폭발 파동",
      points: 25
    },
    iseo_sword: {
      id: "iseo_sword",
      name: "[이서의 환도]",
      shortName: "이서의 환도",
      icon: "⚔",
      color: "#67E8F9",
      desc: "스킬·대쉬 쿨타임 -25%",
      points: 25
    },
    honggildong_robe: {
      id: "honggildong_robe",
      name: "[홍길동의 의복]",
      shortName: "홍길동의 의복",
      icon: "💨",
      color: "#34D399",
      desc: "이동속도 +20% · 대쉬 쿨 절반",
      points: 25
    },
    eye_of_horus: {
      id: "eye_of_horus",
      name: "[호루스의 눈]",
      shortName: "호루스의 눈",
      icon: "👁",
      color: "#FACC15",
      desc: "초당 HP +35 · 위치 탐지",
      points: 25
    },
    golden_bag: {
      id: "golden_bag",
      name: "『황금 밀수가방 (99,999,999원)』",
      shortName: "황금 가방",
      icon: "💼",
      color: "#FDE047",
      desc: "위치 공개 · 본진 반납 시 +50점!",
      points: 50,
      revealOnMap: true
    },
    life_corn: {
      id: "life_corn",
      name: "생명의 옥수수",
      shortName: "옥수수",
      icon: "🌽",
      color: "#A3E635",
      desc: "HP +350 · 4초 이속 +18%"
    }
  };

  const CHARACTER_BASE_HP = {
    choi_yul: 880,
    kim_hyunseung: 1020,
    kim_gyua: 1020,
    kim_eunchan: 1320,
    seo_yeonwoo: 1020,
    kwon_dokyung: 940,
    jang_kijun: 1020,
    kim_junhyuk: 820,
    shin_dongbin: 1020,
    kim_hajin: 1020,
    lee_hyena: 1020,
    jeong_siwoo: 1020,
    jeon_hyunjun: 1020,
    jeong_haejun: 1480,
    kwon_seokjun: 1180,
    kim_gaon: 920
  };

  const LIST = [
    {
      id: "raid_clash",
      name: "중앙광장 레이드전",
      icon: "🦞",
      formatLabel: "2팀 PvPvE",
      teamLayout: "2team",
      minPlayers: 1,
      durationSec: 120,
      respawnDelayMs: 4000,
      useOpenWorldSafeZone: false,
      teamNames: { blue: "위례솔 대표단", red: "세계 연합 파티" },
      novelRef: "2장 거대 랍스터 · 37~38장 87 vs 89 레이드전",
      subtitle: "마물 토벌과 거대 랍스터 막타로 전광판 점수를 겨루는 2팀 레이드전",
      objectiveHint: "마물·적 처치 + 중앙 랍스터 막타로 높은 점수를 획득하세요! (마지막 30초 2배)",
      arena: { shape: "circle", cx: 5675, cy: 3291, r: 648 },
      spawns: {
        blue: [{ x: 5358, y: 3291 }],
        red: [{ x: 5993, y: 3291 }]
      },
      monsterSpots: [
        { x: 5675, y: 2943 },
        { x: 5675, y: 3562 },
        { x: 5449, y: 3064 },
        { x: 5902, y: 3064 },
        { x: 5449, y: 3517 },
        { x: 5902, y: 3517 }
      ]
    },
    {
      id: "mana_siege",
      name: "위례솔 마정석 공성전",
      icon: "💎",
      formatLabel: "공/수 공성전",
      teamLayout: "2team",
      minPlayers: 1,
      durationSec: 150,
      respawnDelayMs: 4000,
      defenderRespawnMs: 5000,
      useOpenWorldSafeZone: false,
      teamNames: { blue: "위례솔 수비대", red: "균열 공성단" },
      novelRef: "4장 마정석 파괴 · 23~25장 공성전 & 아르키메데스",
      subtitle: "학교 중앙 마정석을 지키는 수비대와 마물 웨이브를 이끄는 공성단의 공방전",
      objectiveHint: "수비대는 마정석 방어 · 공성단은 제어기 과부하 후 마정석을 파괴하세요!",
      arena: { shape: "circle", cx: 2177, cy: 8395, r: 600 },
      spawns: {
        blue: [{ x: 2177, y: 8217 }],
        red: [{ x: 2482, y: 8395 }, { x: 2177, y: 8694 }]
      },
      manaStone: { x: 2177, y: 8395, turretRadius: 180 },
      relays: [
        { id: "relay_w", name: "서측 전력제어기", x: 1881, y: 8419, r: 78 },
        { id: "relay_e", name: "동측 전력제어기", x: 2400, y: 8256, r: 78 }
      ],
      siegeSpawns: [
        { x: 2445, y: 8618 },
        { x: 1932, y: 8634 }
      ]
    },
    {
      id: "relic_heist",
      name: "성좌 유물 밀수전",
      icon: "🏺",
      formatLabel: "유물 쟁탈전",
      teamLayout: "2team",
      minPlayers: 1,
      durationSec: 150,
      targetScore: 150,
      soloTargetScore: 100,
      respawnDelayMs: 4000,
      useOpenWorldSafeZone: false,
      teamNames: { blue: "위례솔 남쪽단", red: "한빛 북쪽단" },
      novelRef: "12~20장 밀수 게임 · 49~50장 성좌 유물 쟁탈전",
      subtitle: "트랜짓몰 성좌 유물로 버프를 얻어 본진으로 밀수하는 2팀 쟁탈전",
      objectiveHint: "중앙 유물을 집어 버프를 받고 우리 팀 본진으로 밀수하세요! (+25 / 황금가방 +50)",
      arena: { shape: "circle", cx: 5675, cy: 4890, r: 672 },
      spawns: {
        blue: [{ x: 5675, y: 5268 }],
        red: [{ x: 5675, y: 4513 }]
      },
      bases: {
        blue: { x: 5675, y: 5268, r: 129 },
        red: { x: 5675, y: 4513, r: 129 }
      },
      relicSpots: [
        { x: 5675, y: 4890 },
        { x: 5358, y: 4890 },
        { x: 5992, y: 4890 },
        { x: 5419, y: 4573 },
        { x: 5932, y: 4573 },
        { x: 5419, y: 5192 },
        { x: 5932, y: 5192 }
      ]
    },
    {
      id: "night_festival",
      name: "밤이 되었습니다: 가면 추격전",
      icon: "🎭",
      formatLabel: "비대칭 추격",
      teamLayout: "asymmetric",
      convertOnKill: true,
      minPlayers: 1,
      durationSec: 120,
      duelDurationSec: 90,
      respawnDelayMs: 3000,
      hunterRespawnMs: 6000,
      useOpenWorldSafeZone: false,
      teamNames: { hunter: "밤의 가면단", survivor: "위례 생존자" },
      novelRef: "50~51장 스타필드 밤의 축제 · 43장 가면 감염 & 옥수수",
      subtitle: "어둠 속 스타필드에서 레이더에 잡히지 않고 빠르게 쫓아오는 가면 술래를 피해 버티는 비대칭 생존전",
      objectiveHint: "생존자는 레이더에 안 보이는 빠른 술래를 피해 생존 · 가면 술래는 모든 생존자 감염!",
      arena: { shape: "circle", cx: 2415, cy: 5132, r: 792 },
      spawns: {
        hunter: [{ x: 2528, y: 5337 }],
        survivor: [
          { x: 1947, y: 5132 },
          { x: 2528, y: 4815 },
          { x: 2838, y: 5117 },
          { x: 2415, y: 5539 }
        ]
      },
      cornSpots: [
        { x: 2023, y: 5147 },
        { x: 2219, y: 5358 },
        { x: 2762, y: 5319 },
        { x: 2528, y: 4815 },
        { x: 2822, y: 5087 }
      ]
    }
  ];

  const byId = Object.create(null);
  for (let i = 0; i < LIST.length; i++) {
    byId[LIST[i].id] = LIST[i];
  }

  function evaluateVoteTally(eligibleCount, yesCount, noCount, minPlayers) {
    const n = Math.max(0, Number(eligibleCount) || 0);
    const yes = Math.max(0, Number(yesCount) || 0);
    const no = Math.max(0, Number(noCount) || 0);
    const minP = Math.max(1, Number(minPlayers) || 1);
    const neededYes = Math.floor(n / 2) + 1;
    const remaining = Math.max(0, n - yes - no);

    let decision = "pending";
    if (n <= 0) {
      decision = "cancel_empty";
    } else if (n < minP) {
      decision = "cancel_min_players";
    } else if (yes >= neededYes) {
      decision = "pass";
    } else if (yes + remaining < neededYes) {
      decision = "reject";
    }

    return {
      eligibleCount: n,
      yesCount: yes,
      noCount: no,
      neededYes,
      remaining,
      decision
    };
  }

  function isOutsideArena(arena, wx, wy, rad) {
    if (!arena) return false;
    const r = Number(rad) || 0;
    if (arena.shape === "circle") {
      const limit = Math.max(20, arena.r - r);
      return Math.hypot(wx - arena.cx, wy - arena.cy) > limit;
    }
    if (arena.shape === "box") {
      return wx < arena.minX + r || wx > arena.maxX - r || wy < arena.minY + r || wy > arena.maxY - r;
    }
    return false;
  }

  function clampToArena(arena, wx, wy, rad) {
    if (!arena) return { x: wx, y: wy, clamped: false };
    const r = Number(rad) || 12;
    if (arena.shape === "circle") {
      const maxR = Math.max(20, arena.r - r);
      const dx = wx - arena.cx;
      const dy = wy - arena.cy;
      const d = Math.hypot(dx, dy);
      if (d <= maxR) return { x: wx, y: wy, clamped: false };
      const k = maxR / (d || 1);
      return { x: arena.cx + dx * k, y: arena.cy + dy * k, clamped: true };
    }
    if (arena.shape === "box") {
      const nx = Math.max(arena.minX + r, Math.min(arena.maxX - r, wx));
      const ny = Math.max(arena.minY + r, Math.min(arena.maxY - r, wy));
      return { x: nx, y: ny, clamped: nx !== wx || ny !== wy };
    }
    return { x: wx, y: wy, clamped: false };
  }

  function getTeamLabel(modeId, teamId) {
    if (!teamId) return "";
    const mode = byId[modeId];
    if (mode && mode.teamNames && mode.teamNames[teamId]) return mode.teamNames[teamId];
    const t = TEAMS[teamId];
    return t ? t.defaultName : String(teamId);
  }

  function getTeamStyle(teamId) {
    return TEAMS[teamId] || null;
  }

  const GAME_MODES = {
    OPEN_WORLD_ID,
    SERVER_VERSION,
    VOTE_DURATION_MS,
    REJECT_COOLDOWN_MS,
    CANCEL_COOLDOWN_MS,
    REQUESTER_CANCEL_COOLDOWN_MS,
    POST_MATCH_GRACE_MS,
    RETURN_GRACE_MS,
    COUNTDOWN_MS,
    ENDED_MS,
    TEAMS,
    RELICS,
    CHARACTER_BASE_HP,
    LIST,
    byId,
    evaluateVoteTally,
    isOutsideArena,
    clampToArena,
    getTeamLabel,
    getTeamStyle
  };

  global.GAME_MODES = GAME_MODES;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = GAME_MODES;
  }
})(typeof window !== "undefined" ? window : globalThis);
