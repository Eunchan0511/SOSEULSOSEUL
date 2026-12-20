"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// Load shared map geometry and movement/collision config for authoritative open-world sync
global.window = global;
require("./public/js/wirye_map.js");
require("./public/js/movement_config.js");
require("./public/js/game_modes.js");
const WIRYE_MAP = global.WIRYE_MAP;
const MOVEMENT_CONFIG = global.MOVEMENT_CONFIG;
const GAME_MODES = global.GAME_MODES;
const { createVoteManager } = require("./server/vote_manager.js");
const { createMatchManager } = require("./server/match_manager.js");

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, "public");
const DIST_WIKI_PATH = path.join(__dirname, "dist", "index.html");
const DEFAULT_HOME_IS_WIKI = process.env.DEFAULT_HOME === "wiki";
const MAX_WS_BUF_BYTES = 131072; // 128KB per-socket frame buffer cap

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

// =============================================================================
// 1. ZERO-DEPENDENCY RFC 6455 WEBSOCKET HELPER
// =============================================================================
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function wsSend(socket, obj) {
  if (!socket || socket.destroyed || !socket.writable) return;
  const payload = Buffer.from(JSON.stringify(obj), "utf8");
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  try {
    socket.write(Buffer.concat([header, payload]));
  } catch (_) {}
}

function wsSendPing(socket) {
  if (!socket || socket.destroyed || !socket.writable) return;
  try {
    socket.write(Buffer.from([0x89, 0x00]));
  } catch (_) {}
}

function wsSendPong(socket, data) {
  if (!socket || socket.destroyed || !socket.writable) return;
  const header = Buffer.from([0x8a, data.length & 0x7f]);
  try {
    socket.write(Buffer.concat([header, data]));
  } catch (_) {}
}

function parseWsFrames(buffer, onMessage, onPing, onPong, onClose) {
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let pos = offset + 2;

    if (payloadLen === 126) {
      if (pos + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(pos);
      pos += 2;
    } else if (payloadLen === 127) {
      if (pos + 8 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(pos));
      pos += 8;
    }

    if (payloadLen > MAX_WS_BUF_BYTES) {
      onClose();
      return Buffer.alloc(0);
    }

    const maskLen = masked ? 4 : 0;
    if (pos + maskLen + payloadLen > buffer.length) break;

    let payload = buffer.subarray(pos + maskLen, pos + maskLen + payloadLen);
    if (masked) {
      const mask = buffer.subarray(pos, pos + 4);
      const unmasked = Buffer.allocUnsafe(payloadLen);
      for (let i = 0; i < payloadLen; i++) unmasked[i] = payload[i] ^ mask[i & 3];
      payload = unmasked;
    }

    offset = pos + maskLen + payloadLen;

    if (opcode === 0x8) {
      onClose();
      return Buffer.alloc(0);
    } else if (opcode === 0x9) {
      onPing(payload);
    } else if (opcode === 0xa) {
      if (onPong) onPong(payload);
    } else if (opcode === 0x1) {
      let parsed = null;
      try {
        parsed = JSON.parse(payload.toString("utf8"));
      } catch (_) {}
      if (parsed) {
        try { onMessage(parsed); } catch (err) { console.error("[WS message error]", err); }
      }
    }
  }
  return offset > 0 ? buffer.subarray(offset) : buffer;
}

// =============================================================================
// 2. SINGLE OPEN-WORLD STATE (PLAYERS + SHARED MONSTERS + BOSS)
// =============================================================================
const clients = new Map(); // id -> { id, socket, player, lastAlive }
const spawnPoints = WIRYE_MAP.getMonsterSpawnPoints();
let nextMonsterId = 1;
const monsters = new Map();
let bossRespawnAt = 0;

function getInWorldCount() {
  let n = 0;
  for (const c of clients.values()) {
    if (c.player) n++;
  }
  return n;
}

function isTooCloseToMonster(mx, my, minDist = 180) {
  const minSq = minDist * minDist;
  for (const m of monsters.values()) {
    const dx = m.x - mx, dy = m.y - my;
    if (dx * dx + dy * dy < minSq) return true;
  }
  return false;
}

const MONSTER_TYPES = [
  { kind: "slime", name: "변이 슬라임", hp: 280, dmg: 56, spd: MOVEMENT_CONFIG.getMonsterSpeed("slime", 2.05), xp: 35, r: 16 },
  { kind: "wolf", name: "촉수 마견", hp: 420, dmg: 82, spd: MOVEMENT_CONFIG.getMonsterSpeed("wolf", 2.75), xp: 60, r: 18 },
  { kind: "golem", name: "균열 골렘", hp: 720, dmg: 118, spd: MOVEMENT_CONFIG.getMonsterSpeed("golem", 1.65), xp: 110, r: 22 },
  { kind: "orangutan", name: "아크로바틱 오랑우탄", hp: 560, dmg: 95, spd: MOVEMENT_CONFIG.getMonsterSpeed("wolf", 2.55), xp: 85, r: 20 },
  { kind: "lion", name: "갈기 사자 마물", hp: 640, dmg: 110, spd: MOVEMENT_CONFIG.getMonsterSpeed("wolf", 2.7), xp: 95, r: 21 },
  { kind: "spider", name: "독거미 마물", hp: 360, dmg: 68, spd: MOVEMENT_CONFIG.getMonsterSpeed("wolf", 2.9), xp: 55, r: 16 },
  { kind: "boss", name: "거대 랍스터 괴수", hp: 2800, dmg: 165, spd: MOVEMENT_CONFIG.getMonsterSpeed("boss", 2.3), xp: 450, r: 34 }
];

const DATA_DIR = path.join(__dirname, "data");
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (_) {}
const PROFILES_FILE = path.join(DATA_DIR, "profiles.json");
const ACTIVITY_LOG_FILE = path.join(DATA_DIR, "player_activity.jsonl");
const ACTIVITY_SUMMARY_FILE = path.join(DATA_DIR, "activity_summary.json");
const STATS_RESET_EPOCH_TAG = "r1";

function getActiveSeasonId() {
  // KST (UTC+9) YYYY-MM so all accounts automatically reset on the 1st of every month in Korea
  const kst = new Date(Date.now() + 9 * 3600 * 1000);
  const ym = kst.toISOString().slice(0, 7);
  return `${ym}-${STATS_RESET_EPOCH_TAG}`;
}

function makeResetProfile(prev) {
  return {
    seasonId: getActiveSeasonId(),
    lvl: 1,
    xp: 0,
    nextXp: 100,
    totalKills: 0,
    pvpKills: 0,
    bossKills: 0,
    deaths: 0,
    buildingsDestroyed: 0,
    matchesWon: 0,
    lastCharId: (prev && prev.lastCharId) || "choi_yul",
    lastSpawn: (prev && prev.lastSpawn) || "school",
    updatedAt: Date.now()
  };
}

const damagedBuildings = new Map(); // bid -> { bid, hp, maxHp, destroyed, respawnAt }
const accountProfiles = new Map();  // accountKey -> sanitized profile object
let profileSaveTimer = null;

function loadProfilesFromDisk() {
  try {
    if (!fs.existsSync(PROFILES_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(PROFILES_FILE, "utf8"));
    const curSeason = getActiveSeasonId();
    for (const [k, v] of Object.entries(raw || {})) {
      if (!k) continue;
      if (!v || v.seasonId !== curSeason) {
        accountProfiles.set(k, makeResetProfile(v));
      } else {
        accountProfiles.set(k, v);
      }
    }
  } catch (e) {
    console.warn("[profiles] load skipped:", e.message);
  }
}

function scheduleSaveProfiles() {
  if (profileSaveTimer) return;
  profileSaveTimer = setTimeout(() => {
    profileSaveTimer = null;
    try {
      const obj = {};
      for (const [k, v] of accountProfiles.entries()) obj[k] = v;
      fs.writeFileSync(PROFILES_FILE, JSON.stringify(obj, null, 2), "utf8");
    } catch (e) {
      console.warn("[profiles] save failed:", e.message);
    }
  }, 400);
}
loadProfilesFromDisk();

// Real-time Player Activity Learning & Telemetry Store (Item #11)
const activityStats = {
  startedAt: new Date().toISOString(),
  totalEvents: 0,
  byEvent: {},
  byChar: {},
  byAccount: {},
  recentEvents: []
};
try {
  if (fs.existsSync(ACTIVITY_SUMMARY_FILE)) {
    const prev = JSON.parse(fs.readFileSync(ACTIVITY_SUMMARY_FILE, "utf8"));
    if (prev && typeof prev === "object") Object.assign(activityStats, prev);
  }
} catch (_) {}

let activitySummaryTimer = null;
function recordPlayerActivity(ev) {
  const entry = {
    ts: Date.now(),
    iso: new Date().toISOString(),
    account: String(ev.account || ev.nick || "guest").slice(0, 28),
    charId: String(ev.charId || "unknown").slice(0, 24),
    event: String(ev.event || "action").slice(0, 32),
    detail: ev.detail && typeof ev.detail === "object" ? ev.detail : {}
  };
  activityStats.totalEvents++;
  activityStats.byEvent[entry.event] = (activityStats.byEvent[entry.event] || 0) + 1;
  activityStats.byChar[entry.charId] = (activityStats.byChar[entry.charId] || 0) + 1;
  if (!activityStats.byAccount[entry.account]) {
    activityStats.byAccount[entry.account] = { events: 0, lastChar: entry.charId, lastSeen: entry.iso, skills: 0, kills: 0, gimmicks: 0 };
  }
  const acc = activityStats.byAccount[entry.account];
  acc.events++;
  acc.lastChar = entry.charId;
  acc.lastSeen = entry.iso;
  if (entry.event === "skill") acc.skills++;
  if (entry.event === "kill") acc.kills++;
  if (entry.event === "gimmick") acc.gimmicks++;

  activityStats.recentEvents.push(entry);
  if (activityStats.recentEvents.length > 120) activityStats.recentEvents.shift();

  try {
    fs.appendFile(ACTIVITY_LOG_FILE, JSON.stringify(entry) + "\n", () => {});
  } catch (_) {}
  if (!activitySummaryTimer) {
    activitySummaryTimer = setTimeout(() => {
      activitySummaryTimer = null;
      try { fs.writeFileSync(ACTIVITY_SUMMARY_FILE, JSON.stringify(activityStats, null, 2), "utf8"); } catch (_) {}
    }, 1500);
  }
}

function sanitizeAccountProfile(raw, prev) {
  const curSeason = getActiveSeasonId();
  const base = (prev && prev.seasonId === curSeason) ? prev : makeResetProfile(prev);
  const src = (raw && typeof raw === "object" && raw.seasonId === curSeason) ? raw : null;
  if (!src) {
    return { ...base, seasonId: curSeason, updatedAt: Date.now() };
  }
  const lvl = Math.max(1, Math.min(99, Math.max(Number(base.lvl) || 1, Number(src.lvl) || 1)));
  const xp = Math.max(0, Number(src.xp) || 0);
  const nextXp = Math.max(100, Number(src.nextXp) || (100 + (lvl - 1) * 55));
  return {
    seasonId: curSeason,
    lvl,
    xp,
    nextXp,
    totalKills: Math.max(Number(base.totalKills) || 0, Number(src.totalKills) || 0),
    pvpKills: Math.max(Number(base.pvpKills) || 0, Number(src.pvpKills) || 0),
    bossKills: Math.max(Number(base.bossKills) || 0, Number(src.bossKills) || 0),
    deaths: Math.max(Number(base.deaths) || 0, Number(src.deaths) || 0),
    buildingsDestroyed: Math.max(Number(base.buildingsDestroyed) || 0, Number(src.buildingsDestroyed) || 0),
    matchesWon: Math.max(Number(base.matchesWon) || 0, Number(src.matchesWon) || 0),
    lastCharId: String(src.lastCharId || base.lastCharId || "choi_yul").slice(0, 24),
    lastSpawn: String(src.lastSpawn || base.lastSpawn || "school").slice(0, 24),
    updatedAt: Date.now()
  };
}

function getDamagedBuildingsSnapshot() {
  const arr = [];
  for (const b of damagedBuildings.values()) {
    arr.push({ bid: b.bid, hp: b.hp, maxHp: b.maxHp, destroyed: !!b.destroyed });
  }
  return arr;
}

function spawnNormalMonsterAt(mx, my) {
  const roll = Math.random();
  const idx = my < 10125 ? (roll < 0.35 ? 1 : 2) : roll < 0.5 ? 0 : 1;
  const t = MONSTER_TYPES[idx];
  const id = "m" + nextMonsterId++;
  monsters.set(id, {
    id, ...t, x: Math.round(mx), y: Math.round(my), maxHp: t.hp,
    stun: 0, slow: 0, vx: 0, vy: 0, phase: Math.random() * 6,
    attackers: new Map()
  });
}

let matchManager = null;
let voteManager = null;

function broadcast(obj, excludeId) {
  for (const [id, c] of clients) {
    if (id !== excludeId) wsSend(c.socket, obj);
  }
}

function sendTo(clientId, obj) {
  const c = clients.get(clientId);
  if (c) wsSend(c.socket, obj);
}

function ensureMonsters() {
  if (matchManager && !matchManager.isOpenWorld()) return;

  const living = [];
  for (const c of clients.values()) {
    if (c.player && !c.player.dead) living.push(c.player);
  }
  const nearTarget = living.length <= 1 ? 8 : living.length <= 3 ? 5 : 3;

  if (living.length > 0 && monsters.size > 24) {
    for (const [id, m] of monsters) {
      if (m.kind === "boss") continue;
      let nearestSq = Infinity;
      for (const p of living) {
        const dx = m.x - p.x, dy = m.y - p.y;
        const dSq = dx * dx + dy * dy;
        if (dSq < nearestSq) nearestSq = dSq;
      }
      if (nearestSq > 1500 * 1500) {
        monsters.delete(id);
        if (monsters.size <= 24) break;
      }
    }
  }

  const multiCap = 19 + living.length * nearTarget;
  if (living.length >= 2 && monsters.size > multiCap) {
    for (const [id, m] of monsters) {
      if (m.kind === "boss") continue;
      let nearestSq = Infinity;
      for (const p of living) {
        const dx = m.x - p.x, dy = m.y - p.y;
        const dSq = dx * dx + dy * dy;
        if (dSq < nearestSq) nearestSq = dSq;
      }
      if (nearestSq > 1250 * 1250) {
        monsters.delete(id);
        if (monsters.size <= multiCap) break;
      }
    }
  }

  let normalCount = 0;
  let hasBoss = false;
  for (const m of monsters.values()) {
    if (m.kind === "boss") hasBoss = true;
    else normalCount++;
  }

  let tries = 0;
  while (normalCount < 18 && tries++ < 260) {
    const pt = spawnPoints[Math.floor(Math.random() * spawnPoints.length)];
    if (!pt) break;
    const mx = pt.x + (Math.random() - 0.5) * 32;
    const my = pt.y + (Math.random() - 0.5) * 32;
    if (WIRYE_MAP.isSolid(mx, my, 20) || WIRYE_MAP.isSafeZone(mx, my)) continue;
    if (isTooCloseToMonster(mx, my, 180)) continue;
    spawnNormalMonsterAt(mx, my);
    normalCount++;
  }

  for (const p of living) {
    let nearCount = 0;
    for (const m of monsters.values()) {
      if (m.kind === "boss") continue;
      if (Math.hypot(m.x - p.x, m.y - p.y) <= 980) nearCount++;
    }
    let playerTries = 0;
    while (nearCount < nearTarget && monsters.size < 42 && playerTries++ < 32) {
      const pt = WIRYE_MAP.findSpawnNear(p.x, p.y, 320, 820, 22);
      if (!pt || isTooCloseToMonster(pt.x, pt.y, 180)) continue;
      spawnNormalMonsterAt(pt.x, pt.y);
      nearCount++;
    }
  }

  if (!hasBoss && Date.now() >= bossRespawnAt) {
    const b = MONSTER_TYPES[3];
    const id = "boss_" + nextMonsterId++;
    monsters.set(id, {
      id, ...b, x: WIRYE_MAP.BOSS_X, y: WIRYE_MAP.BOSS_Y, maxHp: b.hp,
      stun: 0, slow: 0, vx: 0, vy: 0, phase: 0, slamCd: 100,
      attackers: new Map()
    });
  }
}

function resetAllBuildings() {
  if (damagedBuildings.size === 0) return;
  WIRYE_MAP.resetAllBuildings();
  damagedBuildings.clear();
  broadcast({ type: "buildings_reset" });
}

matchManager = createMatchManager({
  crypto,
  WIRYE_MAP,
  MOVEMENT_CONFIG,
  GAME_MODES,
  MONSTER_TYPES,
  clients,
  monsters,
  nextMonsterIdFn: () => nextMonsterId++,
  ensureOpenWorldMonsters: ensureMonsters,
  resetBossRespawn: () => { bossRespawnAt = 0; },
  broadcast,
  sendTo,
  onMatchEndedCallback: () => {
    if (voteManager) voteManager.onMatchEnded();
  },
  onResetBuildings: resetAllBuildings
});

voteManager = createVoteManager({
  GAME_MODES,
  getEligibleIds: () => {
    const ids = [];
    for (const c of clients.values()) {
      if (c.player) ids.push(c.id);
    }
    return ids;
  },
  getClientNick: (cid) => {
    const c = clients.get(cid);
    return c && c.player ? c.player.nick : "플레이어";
  },
  getActiveModeState: () => matchManager.getActiveModeState(),
  broadcast,
  sendTo,
  onModeApproved: (modeId) => matchManager.startMode(modeId)
});

ensureMonsters();

// 20Hz Authoritative World Tick (modes + monsters AI + boss slam + building respawns + state snapshot)
let serverTick = 0;
const worldInterval = setInterval(() => {
  serverTick++;
  if (clients.size === 0) return;

  const now = Date.now();
  matchManager.tick(now, serverTick);

  if (serverTick % 60 === 0 && matchManager.isOpenWorld()) ensureMonsters();

  // Check destroyed buildings every 1s (20 ticks) for 60s reconstruction
  if (serverTick % 20 === 0 && damagedBuildings.size > 0) {
    for (const [bid, rec] of damagedBuildings) {
      if (rec.destroyed && rec.respawnAt > 0 && now >= rec.respawnAt) {
        const b = WIRYE_MAP.restoreBuilding(bid);
        damagedBuildings.delete(bid);
        if (b) {
          for (const c of clients.values()) {
            if (c.player && WIRYE_MAP.pushOutOfBuilding(c.player, b, 14)) {
              sendTo(c.id, { type: "force_pos", x: c.player.x, y: c.player.y });
            }
          }
          for (const m of monsters.values()) {
            WIRYE_MAP.pushOutOfBuilding(m, b, m.r || 18);
          }
          broadcast({ type: "building_restored", bid });
        }
      }
    }
  }

  const activePlayers = [];
  for (const c of clients.values()) {
    if (c.player && !c.player.dead) activePlayers.push(c.player);
  }

  const isOpen = matchManager.isOpenWorld();
  const useSafeZone = isOpen || matchManager.match.useOpenWorldSafeZone;
  const manaStone = (!isOpen && matchManager.match.manaStoneId) ? monsters.get(matchManager.match.manaStoneId) : null;

  const monsterNow = Date.now();
  for (const m of monsters.values()) {
    if (m.stationary) continue;
    if (m.rbcLockUntil > monsterNow) { m.vx = 0; m.vy = 0; continue; }
    if (m.stun > 0) m.stun--;
    if (m.slow > 0) m.slow--;

    if (Math.abs(m.vx) > 0.1 || Math.abs(m.vy) > 0.1) {
      MOVEMENT_CONFIG.moveWithSlide(m, m.vx, m.vy, WIRYE_MAP.isSolid, m.r * 0.65);
      m.vx *= 0.72;
      m.vy *= 0.72;
    }

    if (m.stun === 0) {
      let nearest = null;
      let bestD = m.modeTag === "solo_hunter" ? 2400 : m.kind === "boss" ? 460 : (m.team === "red" && manaStone ? 260 : 340);
      for (const p of activePlayers) {
        if (useSafeZone && WIRYE_MAP.isSafeZone(p.x, p.y)) continue;
        if (!isOpen && m.team && p.team && m.team === p.team) continue;
        const d = Math.hypot(p.x - m.x, p.y - m.y);
        if (d < bestD) { bestD = d; nearest = p; }
      }
      const stepSpd = m.spd * 2.7 * (m.slow > 0 ? 0.5 : 1);
      if (nearest && bestD > m.r + 16) {
        const nx = (nearest.x - m.x) / bestD;
        const ny = (nearest.y - m.y) / bestD;
        MOVEMENT_CONFIG.moveWithSlide(m, nx * stepSpd, ny * stepSpd, WIRYE_MAP.isSolid, m.r * 0.65);
      } else if (!nearest && m.team === "red" && manaStone) {
        const sdx = manaStone.x - m.x;
        const sdy = manaStone.y - m.y;
        const sd = Math.hypot(sdx, sdy);
        if (sd > m.r + manaStone.r + 16) {
          MOVEMENT_CONFIG.moveWithSlide(m, (sdx / sd) * stepSpd, (sdy / sd) * stepSpd, WIRYE_MAP.isSolid, m.r * 0.65);
        } else {
          if (m.stoneAtkCd > 0) m.stoneAtkCd--;
          else {
            m.stoneAtkCd = 20;
            manaStone.hp -= m.dmg;
            if (manaStone.hp <= 0) {
              monsters.delete(manaStone.id);
              matchManager.onMonsterKilled(manaStone, null);
              break;
            }
          }
        }
      } else if (!nearest) {
        const wx = Math.cos(serverTick * 0.05 + m.phase) * stepSpd * 0.35;
        const wy = Math.sin(serverTick * 0.06 + m.phase) * stepSpd * 0.35;
        MOVEMENT_CONFIG.moveWithSlide(m, wx, wy, WIRYE_MAP.isSolid, m.r * 0.65);
      }

      if (!isOpen && matchManager.match.arena) {
        const cl = GAME_MODES.clampToArena(matchManager.match.arena, m.x, m.y, m.r || 18);
        if (cl.clamped) { m.x = cl.x; m.y = cl.y; }
      }

      if (m.kind === "boss") {
        if (typeof m.slamCd !== "number") m.slamCd = 100;
        if (m.slamCd > 0) m.slamCd--;
        if (m.slamCd <= 0 && nearest && bestD <= 230) {
          m.slamCd = 110;
          broadcast({
            type: "boss_slam",
            mid: m.id,
            x: Math.round(m.x),
            y: Math.round(m.y),
            r: 135,
            dmg: 150
          });
        }
      }
    }
  }

  matchManager.tickRbcExpiry(now);

  // Compact snapshot broadcast (includes team, buff flags, and lastFlipX for crisp sync)
  const playerSnap = [];
  for (const c of clients.values()) {
    if (!c.player) continue;
    const p = c.player;
    playerSnap.push({
      id: c.id, charId: p.charId, nick: p.nick,
      x: Math.round(p.x), y: Math.round(p.y), dir: p.dir,
      lastFlipX: !!p.lastFlipX, moving: !!p.moving,
      hp: Math.round(p.hp), maxHp: Math.round(p.maxHp), lvl: p.lvl || 1,
      giraffe: !!p.giraffe, berserk: !!p.berserk, dodge: !!p.dodge, dashing: !!p.dashing, dead: !!p.dead,
      team: p.team || null,
      modeRole: p.modeRole || null,
      shield: p.spawnShieldUntil > now ? 1 : 0,
      relicId: p.relicId || null,
      blessed: p.blessedUntil > now ? 1 : 0,
      awakened: !!p.awakened,
      cornBoost: p.cornBoostUntil > now ? 1 : 0,
      rbcCarry: !!p.rbcCarry,
      rbcControlled: p.rbcControlledUntil > now ? 1 : 0,
      rbcMode: p.rbcControlledUntil > now ? (p.rbcControlledMode || "basic") : "",
      rbcSeq: p.rbcControlSeq || 0,
      lifeSeq: p.lifeSeq || 1
    });
  }
  const monsterSnap = [];
  for (const m of monsters.values()) {
    monsterSnap.push({
      id: m.id, kind: m.kind, name: m.name,
      x: Math.round(m.x), y: Math.round(m.y),
      hp: Math.round(m.hp), maxHp: m.maxHp, r: m.r, dmg: m.dmg, xp: m.xp,
      stun: m.stun > 0 ? 1 : 0, slow: m.slow > 0 ? 1 : 0,
      team: m.team || null,
      lowHp: (m.maxHp > 0 && (m.hp / m.maxHp) <= 0.3) ? 1 : 0,
      modeTag: m.modeTag || null,
      rbcControlled: m.rbcLockUntil > now ? 1 : 0
    });
  }

  broadcast({ type: "world", players: playerSnap, monsters: monsterSnap });
}, 50);

// Heartbeat interval (20s WS ping + prune stale sockets > 50s silent)
const heartbeatInterval = setInterval(() => {
  const now = Date.now();
  for (const c of clients.values()) {
    if (now - c.lastAlive > 50000) {
      if (c._cleanup) c._cleanup();
    } else {
      wsSendPing(c.socket);
    }
  }
}, 20000);

// =============================================================================
// 3. HTTP SERVER + WEBSOCKET UPGRADE
// =============================================================================
const server = http.createServer((req, res) => {
  setCorsHeaders(res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const urlPath = (req.url || "/").split("?")[0];
  if (urlPath === "/api/profile") {
    const u = new URL(req.url, "http://localhost");
    const accKey = String(u.searchParams.get("account") || "").trim().slice(0, 24);
    if (req.method === "GET") {
      if (!accKey) {
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: "missing account" }));
        return;
      }
      const existing = accountProfiles.get(accKey);
      const curSeason = getActiveSeasonId();
      const prof = (existing && existing.seasonId === curSeason) ? existing : makeResetProfile(existing);
      accountProfiles.set(accKey, prof);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, account: accKey, seasonId: curSeason, profile: prof }));
      return;
    }
    if (req.method === "POST") {
      let body = "";
      req.on("data", chunk => { body += chunk; if (body.length > 16384) req.destroy(); });
      req.on("end", () => {
        try {
          const parsed = JSON.parse(body || "{}");
          const k = String(parsed.account || accKey || "").trim().slice(0, 24);
          if (!k) throw new Error("missing account");
          const merged = sanitizeAccountProfile(parsed.profile, accountProfiles.get(k));
          accountProfiles.set(k, merged);
          scheduleSaveProfiles();
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: true, account: k, seasonId: getActiveSeasonId(), profile: merged }));
        } catch (e) {
          res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: e.message }));
        }
      });
      return;
    }
  }

  if (urlPath === "/api/activity") {
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, seasonId: getActiveSeasonId(), stats: activityStats }));
      return;
    }
    if (req.method === "POST") {
      let body = "";
      req.on("data", chunk => { body += chunk; if (body.length > 16384) req.destroy(); });
      req.on("end", () => {
        try {
          const parsed = JSON.parse(body || "{}");
          recordPlayerActivity(parsed);
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: true }));
        } catch (e) {
          res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: e.message }));
        }
      });
      return;
    }
  }

  if (urlPath === "/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({
      ok: true,
      service: "novel-game-wirye",
      version: GAME_MODES.SERVER_VERSION,
      players: getInWorldCount(),
      connections: clients.size,
      monsters: monsters.size,
      mode: matchManager.getHealthSummary(),
      vote: voteManager.getHealthSummary(),
      uptimeSec: Math.floor(process.uptime())
    }));
    return;
  }

  if (urlPath === "/wiki" || urlPath === "/wiki/") {
    fs.readFile(DIST_WIKI_PATH, "utf8", (err, html) => {
      if (err) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Wiki bundle not built yet");
        return;
      }
      const injected = html.replace(
        "<head>",
        "<head>\n  <script>window.DEFAULT_GAME_SERVER_URL = location.origin;</script>"
      );
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(injected);
    });
    return;
  }

  if (urlPath === "/" && DEFAULT_HOME_IS_WIKI && fs.existsSync(DIST_WIKI_PATH)) {
    fs.readFile(DIST_WIKI_PATH, "utf8", (err, html) => {
      if (err) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Error loading wiki bundle");
        return;
      }
      const injected = html.replace(
        "<head>",
        "<head>\n  <script>window.DEFAULT_GAME_SERVER_URL = location.origin;</script>"
      );
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(injected);
    });
    return;
  }

  let filePath = path.join(PUBLIC_DIR, urlPath === "/" ? "index.html" : urlPath);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403); res.end("Forbidden"); return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(data);
  });
});

server.on("upgrade", (req, socket) => {
  const key = req.headers["sec-websocket-key"];
  if (!key) { socket.destroy(); return; }

  const accept = crypto.createHash("sha1").update(key + WS_GUID).digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\n" +
    "Upgrade: websocket\r\n" +
    "Connection: Upgrade\r\n" +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  const id = "u_" + crypto.randomBytes(4).toString("hex");
  const client = { id, socket, player: null, lastAlive: Date.now(), _cleanup: null };
  clients.set(id, client);

  const releaseMonstersControlledBy = (cid) => {
    for (const m of monsters.values()) {
      if (m.rbcControlledBy === cid) {
        m.rbcLockUntil = 0;
        m.rbcControlledBy = null;
      }
    }
  };

  // Send immediate welcome with live count, active mode, active vote, and damaged buildings
  wsSend(socket, {
    type: "welcome",
    id,
    serverVersion: GAME_MODES.SERVER_VERSION,
    online: getInWorldCount(),
    mode: matchManager.getWelcomeModeState(),
    vote: voteManager.getVoteSnapshot(),
    voteCooldownMs: voteManager.getCooldownRemainingMs(),
    buildings: getDamagedBuildingsSnapshot(),
    lifeSeq: 1,
    rbcSeq: client.player ? (client.player.rbcControlSeq || 0) : 0
  });

  let buf = Buffer.alloc(0);

  const cleanup = () => {
    if (!clients.has(id)) return;
    const prevPlayer = client.player;
    const nick = prevPlayer ? prevPlayer.nick : null;
    clients.delete(id);
    releaseMonstersControlledBy(id);
    if (prevPlayer) {
      voteManager.onPlayerLeft(id);
      matchManager.onPlayerLeave(id, prevPlayer);
      broadcast({ type: "system", text: `${nick}님이 퇴장했습니다.` });
      broadcast({ type: "online_count", count: getInWorldCount() });
    }
    try { socket.destroy(); } catch (_) {}
  };
  client._cleanup = cleanup;

  socket.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    if (buf.length > MAX_WS_BUF_BYTES) {
      cleanup();
      return;
    }
    buf = parseWsFrames(
      buf,
      (msg) => {
        if (!msg || typeof msg.type !== "string") return;
        client.lastAlive = Date.now();

        if (msg.type === "ping") {
          wsSend(socket, { type: "pong", t: msg.t || Date.now(), online: getInWorldCount() });
        } else if (msg.type === "join") {
          const nick = String(msg.nick || "플레이어").slice(0, 12);
          const dir = String(msg.dir || "down");
          const accKey = (typeof msg.account === "string" && msg.account.trim()) ? msg.account.trim().slice(0, 24) : "";
          let mergedProf = null;
          if (accKey) {
            client.account = accKey;
            mergedProf = sanitizeAccountProfile(msg.profile, accountProfiles.get(accKey));
            accountProfiles.set(accKey, mergedProf);
            scheduleSaveProfiles();
          }
          recordPlayerActivity({ account: accKey || nick, charId: String(msg.charId || "choi_yul"), event: "join", detail: { nick } });
          client.player = {
            id,
            charId: String(msg.charId || "choi_yul"),
            nick,
            x: Number(msg.x) || WIRYE_MAP.SPAWN_X,
            y: Number(msg.y) || WIRYE_MAP.SPAWN_Y,
            dir,
            lastFlipX: typeof msg.lastFlipX === "boolean" ? msg.lastFlipX : dir === "left",
            moving: false,
            hp: Number(msg.hp) || 1000, maxHp: Number(msg.maxHp) || 1000,
            lvl: Math.max(1, Number(msg.lvl) || 1),
            giraffe: false, berserk: false, dodge: false, dashing: false, dead: false,
            rbcCarry: false, rbcControlledUntil: 0, rbcControlledBy: null, rbcControlledMode: "", rbcControlSeq: 0, rbcReleaseHoldUntil: 0, rbcAckSeqRequired: 0, lastReleaseResendAt: 0, lastForceResendAt: 0, lifeSeq: 1, respawnGraceUntil: 0, team: null, modeRole: null
          };
          if (matchManager.isOpenWorld()) {
            ensureMonsters();
          } else {
            matchManager.onPlayerJoin(client);
          }
          const count = getInWorldCount();
          wsSend(socket, {
            type: "welcome",
            id,
            serverVersion: GAME_MODES.SERVER_VERSION,
            online: count,
            mode: matchManager.getWelcomeModeState(),
            vote: voteManager.getVoteSnapshot(),
            voteCooldownMs: voteManager.getCooldownRemainingMs(),
            buildings: getDamagedBuildingsSnapshot(),
            lifeSeq: client.player.lifeSeq || 1,
            rbcSeq: client.player.rbcControlSeq || 0
          });
          if (mergedProf) {
            wsSend(socket, { type: "profile_sync", account: accKey, profile: mergedProf });
          }
          broadcast({ type: "online_count", count });
          if (matchManager.isOpenWorld()) {
            broadcast({ type: "system", text: `[입장] ${nick}님이 위례솔중학교에 도착했습니다.` });
          }
          voteManager.onPlayerJoined(id);
        } else if (msg.type === "profile_save" && client.player) {
          const accKey = (typeof msg.account === "string" && msg.account.trim())
            ? msg.account.trim().slice(0, 24)
            : (client.account || "");
          if (accKey) {
            client.account = accKey;
            const merged = sanitizeAccountProfile(msg.profile, accountProfiles.get(accKey));
            accountProfiles.set(accKey, merged);
            scheduleSaveProfiles();
          }
        } else if (msg.type === "activity_log") {
          recordPlayerActivity({
            account: client.account || (client.player && client.player.nick) || "guest",
            charId: (client.player && client.player.charId) || msg.charId || "unknown",
            event: msg.event || "action",
            detail: msg.detail || {}
          });
        } else if (msg.type === "leave") {
          releaseMonstersControlledBy(id);
          if (client.player) {
            const prevPlayer = client.player;
            const nick = prevPlayer.nick;
            client.player = null;
            voteManager.onPlayerLeft(id);
            matchManager.onPlayerLeave(id, prevPlayer);
            broadcast({ type: "online_count", count: getInWorldCount() });
            broadcast({ type: "system", text: `${nick}님이 캐릭터 선택으로 이동했습니다.` }, id);
          }
        } else if (msg.type === "state" && client.player) {
          matchManager.onPlayerState(client, msg);
        } else if (msg.type === "skill" && client.player) {
          if (client.player.rbcControlledUntil > Date.now()) return;
          broadcast({
            type: "skill", from: id, fromTeam: client.player.team || null,
            charId: msg.charId, isUlt: !!msg.isUlt,
            x: msg.x, y: msg.y, dx: msg.dx, dy: msg.dy, mag: msg.mag,
            meta: (msg.meta && typeof msg.meta === "object") ? msg.meta : null
          }, id);
        } else if (msg.type === "trail_spawn" && client.player) {
          if (client.player.rbcControlledUntil > Date.now()) return;
          broadcast({
            type: "trail_spawn",
            from: id,
            fromTeam: client.player.team || null,
            nick: client.player.nick,
            kind: msg.kind === "obstacle" ? "obstacle" : "clone",
            charId: String(msg.charId || client.player.charId),
            dir: msg.dir || "down",
            lastFlipX: typeof msg.lastFlipX === "boolean" ? msg.lastFlipX : msg.dir === "left",
            x: Math.round(Number(msg.x) || client.player.x),
            y: Math.round(Number(msg.y) || client.player.y),
            seed: Number(msg.seed) || 1,
            aiAng: Number(msg.aiAng) || 0,
            hp: Math.round(Number(msg.hp) || client.player.hp),
            maxHp: Math.round(Number(msg.maxHp) || client.player.maxHp),
            lvl: Math.max(1, Number(msg.lvl) || client.player.lvl || 1)
          }, id);
        } else if (msg.type === "hit_building" && client.player) {
          if (client.player.rbcControlledUntil > Date.now()) return;
          const bid = Number(msg.bid);
          const b = WIRYE_MAP.getBuildingById(bid);
          if (!b || b.destroyed || b.indestructible) return;
          const dmg = Math.max(1, Math.min(900, Number(msg.dmg) || 0));
          const res = WIRYE_MAP.damageBuilding(bid, dmg);
          if (!res) return;
          const now = Date.now();
          damagedBuildings.set(bid, {
            bid,
            hp: b.hp,
            maxHp: b.maxHp,
            destroyed: !!b.destroyed,
            respawnAt: b.destroyed ? now + 60000 : 0
          });
          broadcast({
            type: "building_update",
            bid,
            hp: b.hp,
            maxHp: b.maxHp,
            destroyed: !!b.destroyed,
            hx: Math.round(Number(msg.hx) || (b.x + b.w / 2)),
            hy: Math.round(Number(msg.hy) || (b.y + b.h / 2)),
            kx: Number(msg.kx) || 0,
            ky: Number(msg.ky) || 0,
            by: id,
            byNick: client.player.nick
          });
        } else if (msg.type === "interact_object" && client.player) {
          const targetKind = String(msg.targetKind || "");
          const targetId = String(msg.targetId || "");
          const action = String(msg.action || "");
          const ix = Number(msg.x) || client.player.x;
          const iy = Number(msg.y) || client.player.y;
          const cdMs = Math.max(1000, Math.min(30000, Number(msg.cdMs) || 10000));
          const text = String(msg.text || "").slice(0, 64);
          const color = String(msg.color || "#38BDF8").slice(0, 24);
          const aoeRadius = Math.max(0, Math.min(360, Number(msg.aoeRadius) || 0));
          const aoeDmg = Math.max(0, Math.min(480, Number(msg.aoeDmg) || 0));
          const pushForce = Math.max(0, Math.min(18, Number(msg.pushForce) || 0));

          if (targetKind === "prop" && targetId && WIRYE_MAP.setPropCooldown && !msg.noCd) {
            WIRYE_MAP.setPropCooldown(targetId, cdMs);
          }

          if (aoeRadius > 0 && (aoeDmg > 0 || pushForce > 0)) {
            for (const m of Array.from(monsters.values())) {
              if (m.stationary) continue;
              const d = Math.hypot(m.x - ix, m.y - iy);
              if (d <= aoeRadius) {
                const ang = Math.atan2(m.y - iy, m.x - ix);
                if (pushForce > 0) {
                  m.vx = Math.cos(ang) * pushForce;
                  m.vy = Math.sin(ang) * pushForce;
                  m.stun = Math.max(m.stun || 0, 16);
                }
                if (aoeDmg > 0) {
                  m.hp -= aoeDmg;
                  if (m.hp <= 0) {
                    monsters.delete(m.id);
                    broadcast({
                      type: "monster_killed", mid: m.id, kind: m.kind, name: m.name,
                      xp: m.xp, killerId: id, killerNick: client.player.nick, x: m.x, y: m.y
                    });
                    matchManager.onMonsterKilled(m, client);
                  } else {
                    broadcast({ type: "monster_fx", mid: m.id, dmg: aoeDmg, x: m.x, y: m.y, color, by: id });
                  }
                }
              }
            }
          }

          broadcast({
            type: "interact_fx",
            cid: id, nick: client.player.nick,
            targetKind, targetId, action,
            x: ix, y: iy, text, color, cdMs,
            extra: msg.extra || null
          });
        } else if (msg.type === "hit_monster" && client.player) {
          if (client.player.rbcControlledUntil > Date.now()) return;
          const m = monsters.get(msg.mid);
          if (!m) return;
          if (!matchManager.canHitMonster(client.player, m)) return;
          const isSiwooSD = (msg.via === "self_destruct" && client.player.charId === "jeong_siwoo");
          const dmg = isSiwooSD
            ? Math.max(1, Math.floor(m.hp * 0.5))
            : Math.max(1, Math.min(900, Number(msg.dmg) || 0));
          m.hp -= dmg;
          if (!m.attackers) m.attackers = new Map();
          const now = Date.now();
          m.attackers.set(id, now);
          if (!m.stationary) {
            if (msg.stun) m.stun = Math.max(m.stun, Math.round(Number(msg.stun) / 3));
            if (msg.slow) m.slow = Math.max(m.slow, Math.round(Number(msg.slow) / 3));
            if (msg.kx) m.vx += Number(msg.kx) * 1.4;
            if (msg.ky) m.vy += Number(msg.ky) * 1.4;
          }
          matchManager.onMonsterDamaged(m, client, dmg);
          if (m.hp <= 0) {
            const rewardedIds = new Set([id]);
            for (const [aid, ts] of m.attackers) {
              if (now - ts <= 12000) rewardedIds.add(aid);
            }
            if (m.kind === "boss" && matchManager.isOpenWorld()) {
              for (const [cid, c] of clients) {
                if (c.player && !c.player.dead && Math.hypot(c.player.x - m.x, c.player.y - m.y) <= 700) {
                  rewardedIds.add(cid);
                }
              }
              bossRespawnAt = now + 20000;
              broadcast({ type: "system", text: `[보스 처치] ${client.player.nick}님이 위례 중앙광장 [거대 랍스터 괴수]를 처치했습니다!` });
            }
            monsters.delete(m.id);
            const killedPayload = {
              type: "monster_killed",
              mid: m.id,
              kind: m.kind,
              modeTag: m.modeTag || null,
              name: m.name,
              x: Math.round(m.x),
              y: Math.round(m.y),
              xp: m.xp,
              killerId: id,
              killerNick: client.player.nick
            };
            const fxPayload = {
              type: "monster_fx",
              mid: m.id,
              kind: m.kind,
              modeTag: m.modeTag || null,
              x: Math.round(m.x),
              y: Math.round(m.y)
            };
            for (const [cid, c] of clients) {
              if (rewardedIds.has(cid)) wsSend(c.socket, killedPayload);
              else if (c.player) wsSend(c.socket, fxPayload);
            }
            matchManager.onMonsterKilled(m, client);
          }
        } else if (msg.type === "drag_monster" && client.player) {
          if (client.player.charId === "lee_hyena" || client.player.charId === "choi_yul") {
            const m = monsters.get(msg.mid);
            if (m && !m.stationary && matchManager.canHitMonster(client.player, m)) {
              const nx = Number(msg.x);
              const ny = Number(msg.y);
              if (Number.isFinite(nx) && Number.isFinite(ny) && Math.hypot(nx - client.player.x, ny - client.player.y) <= 2400) {
                const cl = (!matchManager.isOpenWorld() && matchManager.match.arena)
                  ? GAME_MODES.clampToArena(matchManager.match.arena, nx, ny, m.r || 16)
                  : { x: Math.max(40, Math.min(WIRYE_MAP.WORLD_W - 40, nx)), y: Math.max(40, Math.min(WIRYE_MAP.WORLD_H - 40, ny)) };
                const mRad = Math.min(10, (m.r || 14) * 0.45);
                if (!WIRYE_MAP.isSolid(cl.x, cl.y, mRad)) {
                  m.x = cl.x;
                  m.y = cl.y;
                } else if (!WIRYE_MAP.isSolid(cl.x, m.y, mRad)) {
                  m.x = cl.x;
                } else if (!WIRYE_MAP.isSolid(m.x, cl.y, mRad)) {
                  m.y = cl.y;
                }
                m.vx = 0;
                m.vy = 0;
                const lockMs = Math.max(0, Math.min(1500, Number(msg.lockMs) || 1100));
                m.rbcLockUntil = Date.now() + lockMs;
                m.rbcControlledBy = id;
                m.stun = Math.max(m.stun || 0, 12);
              }
            }
          }
        } else if (msg.type === "drag_player" && client.player) {
          matchManager.handlePlayerDrag(client, msg);
        } else if (msg.type === "drag_release" && client.player) {
          if (msg.mid) {
            const m = monsters.get(msg.mid);
            if (m) {
              if (!m.stationary && matchManager.canHitMonster(client.player, m)) {
                const rx = Number(msg.x);
                const ry = Number(msg.y);
                if (Number.isFinite(rx) && Number.isFinite(ry) && Math.hypot(rx - client.player.x, ry - client.player.y) <= 2400) {
                  const cl = (!matchManager.isOpenWorld() && matchManager.match.arena)
                    ? GAME_MODES.clampToArena(matchManager.match.arena, rx, ry, m.r || 16)
                    : { x: Math.max(40, Math.min(WIRYE_MAP.WORLD_W - 40, rx)), y: Math.max(40, Math.min(WIRYE_MAP.WORLD_H - 40, ry)) };
                  const mRad = Math.min(10, (m.r || 14) * 0.45);
                  if (!WIRYE_MAP.isSolid(cl.x, cl.y, mRad)) {
                    m.x = cl.x;
                    m.y = cl.y;
                  } else if (!WIRYE_MAP.isSolid(cl.x, m.y, mRad)) {
                    m.x = cl.x;
                  } else if (!WIRYE_MAP.isSolid(m.x, cl.y, mRad)) {
                    m.y = cl.y;
                  }
                }
              }
              m.vx = 0;
              m.vy = 0;
              m.rbcControlledBy = null;
              m.rbcLockUntil = Date.now() + 250;
              m.stun = Math.max(m.stun || 0, 6);
            }
          }
          if (msg.targetId) {
            matchManager.handlePlayerDragRelease(client, msg);
          }
        } else if (msg.type === "hit_player" && client.player) {
          matchManager.handlePlayerHit(client, msg);
        } else if (msg.type === "player_died" && client.player) {
          matchManager.handlePlayerDeath(client, String(msg.cause || "pvp"), typeof msg.lifeSeq === "number" ? msg.lifeSeq : undefined);
        } else if (msg.type === "heal_ally" && client.player) {
          matchManager.handleHealAlly(client, msg);
        } else if (msg.type === "mode_request" && client.player) {
          voteManager.handleRequest(id, String(msg.modeId || ""));
        } else if (msg.type === "mode_vote" && client.player) {
          voteManager.handleVote(id, String(msg.voteId || ""), String(msg.choice || ""));
        } else if (msg.type === "mode_vote_cancel" && client.player) {
          voteManager.handleCancel(id, String(msg.voteId || ""));
        } else if (msg.type === "chat" && client.player) {
          const text = String(msg.text || "").trim().slice(0, 80);
          if (text) broadcast({ type: "chat", nick: client.player.nick, text });
        }
      },
      (pingData) => {
        client.lastAlive = Date.now();
        wsSendPong(socket, pingData);
      },
      () => {
        client.lastAlive = Date.now();
      },
      cleanup
    );
  });

  socket.on("close", cleanup);
  socket.on("error", cleanup);
});

function gracefulShutdown() {
  clearInterval(worldInterval);
  clearInterval(heartbeatInterval);
  if (voteManager) voteManager.destroy();
  if (matchManager) matchManager.destroy();
  for (const c of clients.values()) {
    try { c.socket.destroy(); } catch (_) {}
  }
  clients.clear();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
}
process.on("SIGTERM", gracefulShutdown);
process.on("SIGINT", gracefulShutdown);

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[소설게임] 실시간 오픈월드 서버 실행 중 (port=${PORT}, home=${DEFAULT_HOME_IS_WIKI ? "wiki" : "game"})`);
});
