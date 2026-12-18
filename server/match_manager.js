"use strict";

/**
 * Authoritative Server Random Team Assignment & 4 Novel Game Mode Match Engine
 */
function createMatchManager(deps) {
  const {
    crypto,
    WIRYE_MAP,
    MOVEMENT_CONFIG,
    GAME_MODES,
    MONSTER_TYPES,
    clients,
    monsters,
    nextMonsterIdFn,
    ensureOpenWorldMonsters,
    resetBossRespawn,
    broadcast,
    sendTo,
    onMatchEndedCallback,
    onResetBuildings,
    nowFn = Date.now
  } = deps;

  const match = {
    phase: "open_world", // "open_world" | "countdown" | "active" | "ended"
    modeId: null,
    modeSpec: null,
    teamLayout: null,
    initialCount: 0,
    startedAt: 0,
    activeStartedAt: 0,
    phaseEndsAt: 0,
    durationMs: 0,
    arena: null,
    spawns: {},
    scores: {},
    useOpenWorldSafeZone: true,
    convertOnKill: false,
    assignedTeams: new Map(), // clientId -> team
    lastAsymmetricIds: new Set(),
    // Mode-specific dynamic state
    fever: false,
    suddenDeath: false,
    bossSpawnedCount: 0,
    nextBossSpawnAt: 0,
    bossTeamDmg: { blue: 0, red: 0 },
    virtualRivalAcc: 0,
    // mana_siege
    manaStoneId: null,
    manaStoneMaxHp: 0,
    turretCooldownAt: 0,
    turretDisabledUntil: 0,
    relays: [],
    nextWaveAt: 0,
    siegeBossSpawned: false,
    // relic_heist
    relics: [],
    nextRelicSeq: 1,
    relicObjAcc: 0,
    golden60Spawned: false,
    golden110Spawned: false,
    // night_festival
    corns: [],
    nextCornSeq: 1,
    nextCornAt: 0,
    nextPulseAt: 0,
    pulseUntil: 0,
    nextSoloHunterAt: 0,
    soloMaskWaves: 0,
    hunterDeaths1v1: 0,
    awakeningTriggered: false,
    lastTickBroadcastAt: 0
  };

  function getActiveClients() {
    const list = [];
    for (const c of clients.values()) {
      if (c.player) list.push(c);
    }
    return list;
  }

  function shuffleArray(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = crypto.randomInt(0, i + 1);
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  function getTeamBaseMaxHp(charId, team, modeRole, countN) {
    const base = GAME_MODES.CHARACTER_BASE_HP[charId] || 1020;
    if (match.modeId === "night_festival" && team === "hunter") {
      if (modeRole === "alpha_hunter") {
        return Math.round(base * (countN === 2 ? 1.6 : 2.2));
      }
      return Math.round(base * 1.3);
    }
    return base;
  }

  function resetPlayerMatchStats(p) {
    p.matchKills = 0;
    p.matchDeaths = 0;
    p.matchAssists = 0;
    p.matchObjScore = 0;
    p.matchHealDone = 0;
    p.matchDmg = 0;
    p.respawnAt = 0;
    p.spawnShieldUntil = 0;
    p.lastHitBy = null;
    p.assistHits = new Map();
    p.relicId = null;
    p.blessedUntil = 0;
    p.awakened = false;
    p.cornBoostUntil = 0;
    p.survivalAcc = 0;
    p.lifeSeq = p.lifeSeq || 1;
    p.respawnGraceUntil = 0;
  }

  function pickNonSolidSpawn(anchor, idx, total) {
    if (!anchor) return { x: WIRYE_MAP.SPAWN_X, y: WIRYE_MAP.SPAWN_Y };
    const radius = total <= 1 ? 0 : 62;
    const baseAng = (idx / Math.max(1, total)) * Math.PI * 2;
    for (let attempt = 0; attempt < 8; attempt++) {
      const ang = baseAng + (attempt * Math.PI) / 4;
      const r = attempt === 0 ? radius : 78;
      const cx = Math.round(anchor.x + Math.cos(ang) * r);
      const cy = Math.round(anchor.y + Math.sin(ang) * r);
      if (
        !WIRYE_MAP.isSolid(cx, cy, 16) &&
        (!match.arena || !GAME_MODES.isOutsideArena(match.arena, cx, cy, 20))
      ) {
        return { x: cx, y: cy };
      }
    }
    return { x: anchor.x, y: anchor.y };
  }

  function assignTeams(activeClients, spec) {
    const shuffled = shuffleArray(activeClients);
    const n = shuffled.length;
    match.assignedTeams.clear();

    if (spec.teamLayout === "asymmetric") {
      if (n <= 1) {
        for (const c of shuffled) {
          c.player.team = "survivor";
          c.player.modeRole = "survivor";
          match.assignedTeams.set(c.id, "survivor");
        }
        return;
      }

      const hunterCount = Math.max(1, Math.floor(n / 4));
      if (n > hunterCount && match.lastAsymmetricIds.has(shuffled[0].id)) {
        const swapIdx = shuffled.findIndex(c => !match.lastAsymmetricIds.has(c.id));
        if (swapIdx > 0) {
          const tmp = shuffled[0];
          shuffled[0] = shuffled[swapIdx];
          shuffled[swapIdx] = tmp;
        }
      }
      const nextHunters = new Set();
      shuffled.forEach((c, idx) => {
        if (idx < hunterCount) {
          c.player.team = "hunter";
          c.player.modeRole = "alpha_hunter";
          nextHunters.add(c.id);
        } else {
          c.player.team = "survivor";
          c.player.modeRole = "survivor";
        }
        match.assignedTeams.set(c.id, c.player.team);
      });
      match.lastAsymmetricIds = nextHunters;
      return;
    }

    // Balanced 2-team random split ("blue" vs "red")
    if (n <= 1) {
      for (const c of shuffled) {
        c.player.team = "blue";
        c.player.modeRole = null;
        match.assignedTeams.set(c.id, "blue");
      }
      return;
    }

    const firstTeam = crypto.randomInt(0, 2) === 0 ? "blue" : "red";
    const secondTeam = firstTeam === "blue" ? "red" : "blue";
    const split = Math.ceil(n / 2);
    shuffled.forEach((c, idx) => {
      const t = idx < split ? firstTeam : secondTeam;
      c.player.team = t;
      c.player.modeRole = null;
      match.assignedTeams.set(c.id, t);
    });
  }

  function placePlayersAtTeamSpawns(activeClients, now) {
    const byTeam = new Map();
    for (const c of activeClients) {
      const t = c.player.team || "blue";
      if (!byTeam.has(t)) byTeam.set(t, []);
      byTeam.get(t).push(c);
    }

    for (const [team, members] of byTeam.entries()) {
      const anchors = (match.spawns && match.spawns[team]) || [{ x: WIRYE_MAP.SPAWN_X, y: WIRYE_MAP.SPAWN_Y }];
      members.forEach((c, idx) => {
        const anchor = anchors[idx % anchors.length];
        const pt = pickNonSolidSpawn(anchor, idx, members.length);
        const p = c.player;
        const maxHp = getTeamBaseMaxHp(p.charId, p.team, p.modeRole, match.initialCount);
        p.maxHp = maxHp;
        p.hp = maxHp;
        p.lvl = 1;
        p.x = pt.x;
        p.y = pt.y;
        p.dead = false;
        p.respawnAt = 0;
        p.lifeSeq = (p.lifeSeq || 1) + 1;
        p.respawnGraceUntil = now + 1800;
        p.spawnShieldUntil = now + GAME_MODES.COUNTDOWN_MS + 1500;
        p.serverTeleportUntil = now + 800;
        sendTo(c.id, {
          type: "force_pos",
          x: p.x,
          y: p.y,
          hp: p.hp,
          maxHp: p.maxHp,
          lvl: 1,
          team: p.team,
          modeRole: p.modeRole,
          lifeSeq: p.lifeSeq
        });
      });
    }
  }

  function buildRosterSnapshot() {
    const list = [];
    for (const c of clients.values()) {
      if (!c.player) continue;
      list.push({
        id: c.id,
        nick: c.player.nick,
        charId: c.player.charId,
        team: c.player.team,
        modeRole: c.player.modeRole
      });
    }
    return list;
  }

  function buildMatchSnapshot(now) {
    const tNow = now || nowFn();
    const spec = match.modeSpec;
    return {
      phase: match.phase,
      modeId: match.modeId || GAME_MODES.OPEN_WORLD_ID,
      modeName: spec ? spec.name : "위례동 오픈월드",
      modeIcon: spec ? spec.icon : "🏙",
      teamLayout: match.teamLayout,
      teamNames: spec ? spec.teamNames : null,
      objectiveHint: spec ? spec.objectiveHint : "",
      arena: match.arena,
      bases: spec && spec.bases ? spec.bases : null,
      manaStone: spec && spec.manaStone ? spec.manaStone : null,
      useOpenWorldSafeZone: !!match.useOpenWorldSafeZone,
      remainingMs: Math.max(0, match.phaseEndsAt - tNow),
      durationMs: match.durationMs,
      scores: { ...match.scores },
      fever: !!match.fever,
      suddenDeath: !!match.suddenDeath,
      pulseActive: match.modeId === "night_festival" && match.pulseUntil > tNow,
      manaStoneHp: match.manaStoneId && monsters.has(match.manaStoneId) ? Math.max(0, Math.round(monsters.get(match.manaStoneId).hp)) : 0,
      manaStoneMaxHp: match.manaStoneMaxHp || 0,
      turretDisabledMs: Math.max(0, match.turretDisabledUntil - tNow),
      relays: match.relays.map(r => ({
        id: r.id,
        name: r.name,
        x: r.x,
        y: r.y,
        r: r.r,
        progress: Math.round(r.progress * 100),
        cooldownMs: Math.max(0, r.cooldownUntil - tNow)
      })),
      relics: match.relics.map(r => ({
        id: r.id,
        relicId: r.relicId,
        x: Math.round(r.x),
        y: Math.round(r.y),
        holderId: r.holderId || null,
        isGolden: !!r.isGolden,
        respawnMs: r.holderId ? 0 : Math.max(0, r.respawnsAt - tNow)
      })),
      corns: match.corns.map(c => ({
        id: c.id,
        x: c.x,
        y: c.y,
        active: !c.respawnsAt || c.respawnsAt <= tNow
      })),
      awakeningTriggered: !!match.awakeningTriggered,
      targetScore: spec && spec.targetScore ? (match.initialCount <= 1 ? spec.soloTargetScore : spec.targetScore) : 0,
      roster: buildRosterSnapshot()
    };
  }

  function startMode(modeId) {
    if (modeId === GAME_MODES.OPEN_WORLD_ID) {
      restoreOpenWorld("vote_return");
      return true;
    }
    const spec = GAME_MODES.byId[modeId];
    if (!spec) return false;

    const now = nowFn();
    const activeClients = getActiveClients();
    if (activeClients.length === 0) return false;

    monsters.clear();
    if (onResetBuildings) onResetBuildings();

    for (const c of activeClients) {
      const p = c.player;
      if (!p.savedOpenWorld) {
        p.savedOpenWorld = { x: p.x, y: p.y, hp: p.hp, maxHp: p.maxHp, lvl: p.lvl };
      }
      resetPlayerMatchStats(p);
    }

    match.phase = "countdown";
    match.modeId = spec.id;
    match.modeSpec = spec;
    match.teamLayout = spec.teamLayout;
    match.initialCount = activeClients.length;
    match.startedAt = now;
    match.activeStartedAt = 0;
    match.phaseEndsAt = now + GAME_MODES.COUNTDOWN_MS;
    match.durationMs = (spec.id === "night_festival" && activeClients.length === 2 ? spec.duelDurationSec : spec.durationSec) * 1000;
    match.arena = { ...spec.arena };
    match.spawns = spec.spawns;
    match.useOpenWorldSafeZone = !!spec.useOpenWorldSafeZone;
    match.convertOnKill = !!spec.convertOnKill;
    match.fever = false;
    match.suddenDeath = false;
    match.bossSpawnedCount = 0;
    match.nextBossSpawnAt = 0;
    match.bossTeamDmg = { blue: 0, red: 0 };
    match.virtualRivalAcc = 0;
    match.manaStoneId = null;
    match.manaStoneMaxHp = 0;
    match.turretCooldownAt = 0;
    match.turretDisabledUntil = 0;
    match.relays = [];
    match.nextWaveAt = 0;
    match.siegeBossSpawned = false;
    match.relics = [];
    match.nextRelicSeq = 1;
    match.relicObjAcc = 0;
    match.golden60Spawned = false;
    match.golden110Spawned = false;
    match.corns = [];
    match.nextCornSeq = 1;
    match.nextCornAt = 0;
    match.nextPulseAt = 0;
    match.pulseUntil = 0;
    match.nextSoloHunterAt = 0;
    match.soloMaskWaves = 0;
    match.hunterDeaths1v1 = 0;
    match.awakeningTriggered = false;
    match.lastTickBroadcastAt = now;

    if (spec.teamLayout === "asymmetric") {
      match.scores = { hunter: 0, survivor: 0 };
    } else {
      match.scores = { blue: 0, red: 0 };
    }

    assignTeams(activeClients, spec);
    placePlayersAtTeamSpawns(activeClients, now);

    broadcast({
      type: "match_start",
      countdownMs: GAME_MODES.COUNTDOWN_MS,
      match: buildMatchSnapshot(now)
    });
    return true;
  }

  function spawnModeMonster(kind, mx, my, opts = {}) {
    const base = MONSTER_TYPES.find(t => t.kind === kind) || MONSTER_TYPES[0];
    const id = "mm_" + nextMonsterIdFn();
    const hp = opts.hp || base.hp;
    const m = {
      id,
      kind,
      name: opts.name || base.name,
      hp,
      maxHp: hp,
      dmg: typeof opts.dmg === "number" ? opts.dmg : base.dmg,
      spd: typeof opts.spd === "number" ? opts.spd : base.spd,
      xp: typeof opts.xp === "number" ? opts.xp : base.xp,
      r: opts.r || base.r,
      x: Math.round(mx),
      y: Math.round(my),
      stun: 0,
      slow: 0,
      vx: 0,
      vy: 0,
      phase: Math.random() * 6,
      slamCd: 70,
      attackers: new Map(),
      team: opts.team || null,
      modeTag: opts.modeTag || null,
      stationary: !!opts.stationary,
      points: opts.points || 0,
      stoneAtkCd: 0
    };
    monsters.set(id, m);
    return m;
  }

  function spawnRelicOnSpot(relicId, spotIdx, isGolden = false) {
    const spots = match.modeSpec.relicSpots || [];
    const centerPt = { x: match.arena.cx, y: match.arena.cy };
    const spot = isGolden ? centerPt : (spots[spotIdx % Math.max(1, spots.length)] || centerPt);
    match.relics.push({
      id: "rel_" + (match.nextRelicSeq++),
      relicId,
      x: Math.round(spot.x),
      y: Math.round(spot.y),
      homeSpotIdx: spotIdx,
      holderId: null,
      respawnsAt: 0,
      isGolden: !!isGolden
    });
  }

  function transitionToActive(now) {
    const spec = match.modeSpec;
    if (!spec) return;
    match.phase = "active";
    match.activeStartedAt = now;
    match.phaseEndsAt = now + match.durationMs;

    const activeClients = getActiveClients();
    for (const c of activeClients) {
      c.player.spawnShieldUntil = now + 1500;
    }

    if (spec.id === "raid_clash") {
      const targetCap = Math.min(8, 4 + Math.floor(activeClients.length / 2));
      const spots = spec.monsterSpots || [];
      for (let i = 0; i < targetCap && i < spots.length; i++) {
        const roll = Math.random();
        const kind = roll < 0.45 ? "slime" : roll < 0.85 ? "wolf" : "golem";
        const pts = kind === "slime" ? 2 : kind === "wolf" ? 4 : 8;
        spawnModeMonster(kind, spots[i].x, spots[i].y, { points: pts, modeTag: "raid_mob" });
      }
      match.nextBossSpawnAt = now + 50000;
      broadcast({ type: "system", text: "🦞 [중앙광장 레이드전] 시작! 50초 후 중앙 분수대에 거대 랍스터 괴수가 출현합니다!" });
    } else if (spec.id === "mana_siege") {
      const n = Math.max(1, activeClients.length);
      const stoneHp = n === 1 ? 2500 : n === 2 ? 2400 : 3000 + n * 500;
      const ms = spawnModeMonster("mana_stone", spec.manaStone.x, spec.manaStone.y, {
        name: "위례솔 마정석",
        hp: stoneHp,
        dmg: 0,
        spd: 0,
        xp: 0,
        r: 34,
        team: "blue",
        stationary: true,
        modeTag: "mana_stone"
      });
      match.manaStoneId = ms.id;
      match.manaStoneMaxHp = stoneHp;
      match.turretCooldownAt = now + 2200;
      match.turretDisabledUntil = 0;
      match.relays = (spec.relays || []).map(r => ({
        ...r,
        progress: 0,
        cooldownUntil: 0
      }));
      match.nextWaveAt = now + 2500;
      broadcast({ type: "system", text: "💎 [위례솔 마정석 공성전] 시작! 아르키메데스 요격 시스템 가동 중!" });
    } else if (spec.id === "relic_heist") {
      const relicIds = ["honguipo", "iseo_sword", "honggildong_robe", "eye_of_horus"];
      const numRelics = activeClients.length <= 2 ? 2 : 3;
      const shuffledRelics = shuffleArray(relicIds);
      for (let i = 0; i < numRelics; i++) {
        spawnRelicOnSpot(shuffledRelics[i % shuffledRelics.length], i, false);
      }
      if (activeClients.length === 1) {
        const spots = spec.relicSpots || [];
        for (let i = 0; i < 4 && i < spots.length; i++) {
          spawnModeMonster(i % 2 === 0 ? "wolf" : "golem", spots[i].x, spots[i].y, {
            modeTag: "relic_guard",
            points: 3
          });
        }
      }
      broadcast({ type: "system", text: "🏺 [성좌 유물 밀수전] 시작! 유물을 획득해 본진으로 밀수하세요!" });
    } else if (spec.id === "night_festival") {
      const cornSpots = spec.cornSpots || [];
      for (let i = 0; i < 3 && i < cornSpots.length; i++) {
        match.corns.push({
          id: "corn_" + (match.nextCornSeq++),
          x: cornSpots[i].x,
          y: cornSpots[i].y,
          respawnsAt: 0
        });
      }
      match.nextPulseAt = now + 10000;
      if (activeClients.length <= 1) {
        // Solo mode: spawn fast AI Mask Hunter at parking lot
        const sp = spec.spawns.hunter[0];
        spawnModeMonster("wolf", sp.x, sp.y, {
          name: "밤의 가면 추격자",
          hp: 950,
          dmg: 145,
          spd: 4.35,
          xp: 120,
          r: 22,
          team: "hunter",
          modeTag: "solo_hunter"
        });
        match.nextSoloHunterAt = now + 30000;
      }
      if (activeClients.length === 2) {
        for (const c of activeClients) {
          if (c.player.team === "survivor") c.player.awakened = true;
        }
      }
      broadcast({ type: "system", text: "🎭 ... 밤이 되었습니다. 스타필드 가면 추격전이 시작됩니다!" });
    }

    broadcast({
      type: "match_active",
      match: buildMatchSnapshot(now)
    });
  }

  function computeWinnerAndMvp(winnerOverride, reason, bannerText) {
    const active = getActiveClients();
    const spec = match.modeSpec;
    let winner = winnerOverride || null;
    if (!winner) {
      if (match.teamLayout === "asymmetric") {
        let aliveSurvivors = 0;
        for (const c of active) {
          if (c.player.team === "survivor") aliveSurvivors++;
        }
        winner = aliveSurvivors > 0 ? "survivor" : "hunter";
      } else {
        const b = match.scores.blue || 0;
        const r = match.scores.red || 0;
        winner = b > r ? "blue" : r > b ? "red" : "draw";
      }
    }

    let mvp = null;
    let bestPts = -1;
    const rows = active.map(c => {
      const p = c.player;
      const contrib =
        (p.matchKills || 0) * 10 +
        (p.matchObjScore || 0) +
        Math.round((p.matchHealDone || 0) / 100) +
        Math.round((p.matchDmg || 0) / 150);
      if (contrib > bestPts) {
        bestPts = contrib;
        mvp = {
          id: c.id,
          nick: p.nick,
          charId: p.charId,
          team: p.team,
          score: contrib,
          kills: p.matchKills || 0,
          objScore: p.matchObjScore || 0
        };
      }
      return {
        id: c.id,
        nick: p.nick,
        charId: p.charId,
        team: p.team,
        kills: p.matchKills || 0,
        deaths: p.matchDeaths || 0,
        objScore: p.matchObjScore || 0
      };
    });

    const winnerLabel =
      winner === "draw"
        ? "무승부"
        : spec && spec.teamNames && spec.teamNames[winner]
          ? spec.teamNames[winner]
          : winner;

    return {
      modeId: match.modeId,
      modeName: spec ? spec.name : "",
      modeIcon: spec ? spec.icon : "🏆",
      winner,
      winnerLabel,
      reason: reason || "completed",
      bannerText:
        bannerText ||
        (winner === "draw" ? "치열한 접전 끝에 무승부로 종료되었습니다!" : `${winnerLabel} 승리!`),
      scores: { ...match.scores },
      mvp,
      players: rows,
      endedMs: GAME_MODES.ENDED_MS
    };
  }

  function endMatch({ winner, reason, bannerText } = {}) {
    if (match.phase !== "countdown" && match.phase !== "active") return;
    const now = nowFn();
    const summary = computeWinnerAndMvp(winner, reason, bannerText);
    monsters.clear();
    match.phase = "ended";
    match.phaseEndsAt = now + GAME_MODES.ENDED_MS;
    broadcast({ type: "match_end", summary });
    broadcast({ type: "system", text: `🏆 [경기 종료] ${summary.bannerText}` });
  }

  function restoreOpenWorld(reason = "finished") {
    const wasInMode = match.phase !== "open_world";
    const now = nowFn();
    monsters.clear();

    match.phase = "open_world";
    match.modeId = null;
    match.modeSpec = null;
    match.teamLayout = null;
    match.initialCount = 0;
    match.arena = null;
    match.spawns = {};
    match.scores = {};
    match.useOpenWorldSafeZone = true;
    match.convertOnKill = false;
    match.assignedTeams.clear();
    match.relays = [];
    match.relics = [];
    match.corns = [];
    match.manaStoneId = null;
    match.phaseEndsAt = 0;

    for (const c of clients.values()) {
      if (!c.player) continue;
      const p = c.player;
      const saved = p.savedOpenWorld;
      p.savedOpenWorld = null;
      p.team = null;
      p.modeRole = null;
      resetPlayerMatchStats(p);
      const baseHp = GAME_MODES.CHARACTER_BASE_HP[p.charId] || 1020;
      if (saved) {
        p.x = saved.x;
        p.y = saved.y;
        p.lvl = saved.lvl || 1;
        p.maxHp = saved.maxHp || baseHp;
      } else {
        p.x = WIRYE_MAP.SPAWN_X;
        p.y = WIRYE_MAP.SPAWN_Y;
        p.lvl = 1;
        p.maxHp = baseHp;
      }
      p.hp = p.maxHp;
      p.dead = false;
      p.lifeSeq = (p.lifeSeq || 1) + 1;
      p.respawnGraceUntil = now + 1000;
      p.serverTeleportUntil = now + 800;
      sendTo(c.id, {
        type: "force_pos",
        x: p.x,
        y: p.y,
        hp: p.hp,
        maxHp: p.maxHp,
        lvl: p.lvl,
        team: null,
        modeRole: null,
        lifeSeq: p.lifeSeq
      });
    }

    if (resetBossRespawn) resetBossRespawn();
    if (onResetBuildings) onResetBuildings();
    if (ensureOpenWorldMonsters) ensureOpenWorldMonsters();

    if (wasInMode) {
      broadcast({ type: "match_cleanup", reason });
      broadcast({ type: "system", text: "🏙 위례동 오픈월드로 복귀했습니다!" });
    }
    if (onMatchEndedCallback) onMatchEndedCallback();
  }

  function isSameTeam(a, b) {
    if (match.phase === "open_world" || !a || !b) return false;
    return !!(a.team && b.team && a.team === b.team);
  }

  function isPvpProtected(x, y, targetPlayer, nowMs) {
    if (match.phase === "countdown" || match.phase === "ended") return true;
    const now = nowMs || nowFn();
    if (match.phase === "active") {
      if (targetPlayer && targetPlayer.spawnShieldUntil > now) return true;
      if (!match.useOpenWorldSafeZone) return false;
    }
    return WIRYE_MAP.isSafeZone(x, y);
  }

  function canHitMonster(player, monster) {
    if (!monster) return false;
    if (match.phase === "countdown" || match.phase === "ended") return false;
    if (match.phase === "active" && player && player.team && monster.team && player.team === monster.team) {
      return false;
    }
    return true;
  }

  function handlePlayerHit(attackerClient, msg) {
    const attacker = attackerClient && attackerClient.player;
    if (!attacker || attacker.dead) return;
    if (match.phase === "countdown" || match.phase === "ended") return;
    if (msg.tid === attackerClient.id) return;

    const now = nowFn();
    if (attacker.rbcControlledUntil > now) return;

    const targetClient = clients.get(msg.tid);
    const target = targetClient && targetClient.player;
    if (!target || target.dead) return;
    if (isSameTeam(attacker, target)) return;

    if (isPvpProtected(target.x, target.y, target, now)) return;

    const allowGlobal = msg.via === "global_beam" && (attacker.charId === "kim_hyunseung" || attacker.charId === "choi_yul");
    const allowWave = msg.via === "ki_wave" && (attacker.charId === "jeon_hyunjun" || attacker.charId === "choi_yul");
    const maxRange = allowGlobal ? 50000 : allowWave ? 2600 : msg.via === "homing" ? 2200 : 650;
    if (Math.hypot(target.x - attacker.x, target.y - attacker.y) > maxRange) return;

    const maxDmgCap = (msg.via === "self_destruct" && attacker.charId === "jeong_siwoo") ? 2600 : 720;
    const dmg = Math.max(1, Math.min(maxDmgCap, Number(msg.dmg) || 0));

    target.lastHitBy = { id: attackerClient.id, nick: attacker.nick, team: attacker.team, at: now };
    if (!target.assistHits) target.assistHits = new Map();
    target.assistHits.set(attackerClient.id, now);
    attacker.matchDmg = (attacker.matchDmg || 0) + dmg;

    sendTo(targetClient.id, {
      type: "pvp_hit",
      fromId: attackerClient.id,
      fromNick: attacker.nick,
      fromTeam: attacker.team || null,
      dmg,
      stun: Number(msg.stun) || 0,
      slow: Number(msg.slow) || 0,
      kx: Number(msg.kx) || 0,
      ky: Number(msg.ky) || 0
    });
  }

  function moveTargetWithSlide(target, cx, cy) {
    if (!target) return false;
    if (!WIRYE_MAP.isSolid(cx, cy, 8)) {
      target.x = cx;
      target.y = cy;
      return true;
    }
    if (!WIRYE_MAP.isSolid(cx, target.y, 8)) {
      target.x = cx;
      return true;
    }
    if (!WIRYE_MAP.isSolid(target.x, cy, 8)) {
      target.y = cy;
      return true;
    }
    return false;
  }

  function releaseTargetRbc(targetClient, fromId, nowMs) {
    const target = targetClient && targetClient.player;
    if (!target) return;
    const now = nowMs || nowFn();
    target.rbcControlSeq = (target.rbcControlSeq || 0) + 1;
    target.rbcControlledUntil = 0;
    target.rbcControlledBy = null;
    target.rbcControlledMode = "";
    target.rbcReleaseHoldUntil = now + 1600;
    target.rbcAckSeqRequired = target.rbcControlSeq;
    target.serverTeleportUntil = now + 1600;
    target.lastReleaseResendAt = now;
    sendTo(targetClient.id, {
      type: "forced_move",
      fromId: fromId || null,
      release: true,
      seq: target.rbcControlSeq,
      x: Math.round(target.x),
      y: Math.round(target.y)
    });
  }

  function tickRbcExpiry(nowMs) {
    const now = nowMs || nowFn();
    for (const c of clients.values()) {
      const p = c && c.player;
      if (p && p.rbcControlledUntil > 0 && p.rbcControlledUntil <= now) {
        releaseTargetRbc(c, p.rbcControlledBy, now);
      }
    }
  }

  function handlePlayerDrag(attackerClient, msg) {
    const attacker = attackerClient && attackerClient.player;
    if (!attacker || attacker.dead) return;
    if (match.phase === "countdown" || match.phase === "ended") return;
    if (attacker.charId !== "lee_hyena" && attacker.charId !== "choi_yul") return;
    const targetClient = clients.get(msg.targetId);
    const target = targetClient && targetClient.player;
    if (!target || target.dead) return;
    if (isSameTeam(attacker, target)) return;
    const now = nowFn();
    const alreadyHeldByAttacker = target.rbcControlledBy === attackerClient.id && target.rbcControlledUntil > now;
    if (!alreadyHeldByAttacker && isPvpProtected(target.x, target.y, target, now)) return;

    const tx = Number(msg.x);
    const ty = Number(msg.y);
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) return;
    if (Math.hypot(tx - attacker.x, ty - attacker.y) > 2400) return;

    const clamped = (match.phase === "active" && match.arena)
      ? GAME_MODES.clampToArena(match.arena, tx, ty, 12)
      : {
          x: Math.max(20, Math.min(WIRYE_MAP.WORLD_W - 20, tx)),
          y: Math.max(20, Math.min(WIRYE_MAP.WORLD_H - 20, ty))
        };
    const lockMs = Math.max(250, Math.min(1800, Number(msg.lockMs) || 1100));
    if (!(match.phase === "open_world" && WIRYE_MAP.isSafeZone(clamped.x, clamped.y))) {
      moveTargetWithSlide(target, clamped.x, clamped.y);
    }
    if (typeof msg.dir === "string") target.dir = msg.dir;
    if (typeof msg.lastFlipX === "boolean") target.lastFlipX = msg.lastFlipX;
    if (typeof msg.moving === "boolean") target.moving = msg.moving;
    target.rbcControlledMode = msg.mode === "ult" ? "ult" : "basic";
    target.rbcControlSeq = (target.rbcControlSeq || 0) + 1;
    target.serverTeleportUntil = now + Math.max(1600, lockMs + 700);
    target.rbcControlledUntil = now + lockMs;
    target.rbcControlledBy = attackerClient.id;
    target.rbcReleaseHoldUntil = 0;
    target.lastForceResendAt = now;
    target.lastHitBy = { id: attackerClient.id, nick: attacker.nick, team: attacker.team, at: now };
    sendTo(targetClient.id, {
      type: "forced_move",
      fromId: attackerClient.id,
      fromNick: attacker.nick,
      x: Math.round(target.x),
      y: Math.round(target.y),
      dir: target.dir,
      lastFlipX: target.lastFlipX,
      moving: target.moving,
      lockMs,
      mode: target.rbcControlledMode,
      seq: target.rbcControlSeq
    });
  }

  function handlePlayerDragRelease(attackerClient, msg) {
    const targetClient = msg && msg.targetId ? clients.get(msg.targetId) : null;
    const target = targetClient && targetClient.player;
    if (!target) return;
    if (attackerClient && target.rbcControlledBy === attackerClient.id) {
      const now = nowFn();
      const attacker = attackerClient.player;
      const rx = Number(msg.x);
      const ry = Number(msg.y);
      if (attacker && Number.isFinite(rx) && Number.isFinite(ry) && Math.hypot(rx - attacker.x, ry - attacker.y) <= 2400) {
        const clamped = (match.phase === "active" && match.arena)
          ? GAME_MODES.clampToArena(match.arena, rx, ry, 12)
          : { x: Math.max(20, Math.min(WIRYE_MAP.WORLD_W - 20, rx)), y: Math.max(20, Math.min(WIRYE_MAP.WORLD_H - 20, ry)) };
        if (!(match.phase === "open_world" && WIRYE_MAP.isSafeZone(clamped.x, clamped.y))) {
          moveTargetWithSlide(target, clamped.x, clamped.y);
        }
      }
      releaseTargetRbc(targetClient, attackerClient.id, now);
    }
  }

  function dropRelicOfPlayer(playerId, x, y) {
    for (const rel of match.relics) {
      if (rel.holderId === playerId) {
        rel.holderId = null;
        const clamped = match.arena ? GAME_MODES.clampToArena(match.arena, x, y, 28) : { x, y };
        rel.x = Math.round(clamped.x);
        rel.y = Math.round(clamped.y);
        rel.respawnsAt = 0;
      }
    }
    const c = clients.get(playerId);
    if (c && c.player) c.player.relicId = null;
  }

  function handlePlayerDeath(victimClient, cause, msgLifeSeq) {
    const victim = victimClient && victimClient.player;
    if (!victim) return;
    if (match.phase === "countdown" || match.phase === "ended") return;
    if (victim.dead) return;
    const now = nowFn();
    if (match.phase === "active") {
      if (typeof msgLifeSeq === "number" && msgLifeSeq !== (victim.lifeSeq || 1)) return;
      if (cause !== "self_destruct" && ((victim.respawnGraceUntil || 0) > now || (victim.spawnShieldUntil || 0) > now)) return;
    }

    victim.dead = true;
    victim.hp = 0;
    victim.rbcControlledUntil = 0;
    victim.rbcControlledBy = null;
    victim.rbcControlledMode = "";
    for (const c of clients.values()) {
      if (c.player && c.player.rbcControlledBy === victimClient.id) {
        releaseTargetRbc(c, victimClient.id, now);
      }
    }

    if (victim.relicId) {
      dropRelicOfPlayer(victimClient.id, victim.x, victim.y);
    }

    let killerClient = null;
    const hit = victim.lastHitBy;
    if (hit && hit.id !== victimClient.id && now - hit.at <= 5500) {
      const kc = clients.get(hit.id);
      if (kc && kc.player && !isSameTeam(kc.player, victim)) {
        killerClient = kc;
      }
    }

    victim.matchDeaths = (victim.matchDeaths || 0) + 1;

    if (killerClient && killerClient.player) {
      const kp = killerClient.player;
      kp.matchKills = (kp.matchKills || 0) + 1;

      if (match.phase === "active") {
        if (match.modeId === "raid_clash" || match.modeId === "relic_heist") {
          const pts = (match.modeId === "raid_clash" && match.fever) ? 6 : 3;
          match.scores[kp.team] = (match.scores[kp.team] || 0) + pts;
          kp.matchObjScore = (kp.matchObjScore || 0) + pts;
        } else if (match.modeId === "night_festival") {
          if (kp.team === "hunter" && victim.team === "survivor") {
            match.scores.hunter = (match.scores.hunter || 0) + 25;
            kp.matchObjScore = (kp.matchObjScore || 0) + 25;
          } else if (kp.team === "survivor" && victim.team === "hunter") {
            match.scores.survivor = (match.scores.survivor || 0) + 15;
            kp.matchObjScore = (kp.matchObjScore || 0) + 15;
          }
        }
      }
    }

    if (victim.assistHits) {
      for (const [aid, ts] of victim.assistHits.entries()) {
        if (now - ts <= 6000 && (!killerClient || aid !== killerClient.id)) {
          const ac = clients.get(aid);
          if (ac && ac.player && !isSameTeam(ac.player, victim)) {
            ac.player.matchAssists = (ac.player.matchAssists || 0) + 1;
          }
        }
      }
    }

    let convertedToTeam = null;
    if (match.phase === "active" && match.modeId === "night_festival") {
      if (victim.team === "survivor" && match.convertOnKill && match.initialCount >= 2) {
        victim.team = "hunter";
        victim.modeRole = "infected";
        convertedToTeam = "hunter";
        match.assignedTeams.set(victimClient.id, "hunter");
        broadcast({ type: "system", text: `🎭 ${victim.nick}님이 가면에 잠식되어 밤의 가면단에 합류했습니다!` });
      } else if (victim.team === "hunter" && match.initialCount === 2) {
        match.hunterDeaths1v1++;
      }
    }

    let respawnMs = 0;
    if (match.phase === "active" && match.modeSpec) {
      if (match.modeId === "mana_siege" && victim.team === "blue") {
        respawnMs = match.modeSpec.defenderRespawnMs || 5000;
      } else if (match.modeId === "night_festival" && victim.team === "hunter") {
        respawnMs = match.modeSpec.hunterRespawnMs || 6000;
      } else {
        respawnMs = match.modeSpec.respawnDelayMs || 4000;
      }
      victim.respawnAt = now + respawnMs;
    }

    broadcast({
      type: "player_killed",
      victimId: victimClient.id,
      victimNick: victim.nick,
      victimTeam: victim.team,
      victimLifeSeq: victim.lifeSeq || 1,
      convertedToTeam,
      killerId: killerClient ? killerClient.id : null,
      killerNick: killerClient ? killerClient.player.nick : null,
      killerTeam: killerClient ? killerClient.player.team : null,
      x: Math.round(victim.x),
      y: Math.round(victim.y),
      cause: cause || "pvp",
      scores: { ...match.scores },
      respawnMs
    });

    if (match.phase === "active" && match.modeId === "night_festival") {
      checkNightFestivalConditions(now);
    }
  }

  function handleHealAlly(healerClient, msg) {
    const healer = healerClient && healerClient.player;
    if (!healer || healer.dead) return;
    if (match.phase === "countdown" || match.phase === "ended") return;

    const r = Number(msg.r) || 280;
    const amt = Number(msg.amt) || 99999;

    if (match.phase === "open_world") {
      broadcast(
        {
          type: "ally_heal",
          fromId: healerClient.id,
          fromNick: healer.nick,
          fromTeam: null,
          x: msg.x,
          y: msg.y,
          r,
          amt
        },
        healerClient.id
      );
      return;
    }

    for (const [cid, c] of clients) {
      if (cid === healerClient.id || !c.player || c.player.dead) continue;
      if (c.player.team !== healer.team) continue;
      if (Math.hypot(c.player.x - msg.x, c.player.y - msg.y) <= r) {
        healer.matchHealDone = (healer.matchHealDone || 0) + 250;
      }
      sendTo(cid, {
        type: "ally_heal",
        fromId: healerClient.id,
        fromNick: healer.nick,
        fromTeam: healer.team,
        x: msg.x,
        y: msg.y,
        r,
        amt
      });
    }
  }

  function onMonsterDamaged(m, attackerClient, dmg) {
    if (match.phase !== "active" || !m || !attackerClient || !attackerClient.player) return;
    const p = attackerClient.player;
    p.matchDmg = (p.matchDmg || 0) + dmg;
    if (match.modeId === "raid_clash" && m.kind === "boss" && (p.team === "blue" || p.team === "red")) {
      match.bossTeamDmg[p.team] = (match.bossTeamDmg[p.team] || 0) + dmg;
    }
  }

  function onMonsterKilled(m, killerClient) {
    if (match.phase !== "active" || !m) return;
    const now = nowFn();

    if (match.modeId === "mana_siege" && m.kind === "mana_stone") {
      endMatch({
        winner: "red",
        reason: "stone_destroyed",
        bannerText: "균열 공성단이 위례솔중학교 마정석을 파괴했습니다!"
      });
      return;
    }

    const kp = killerClient && killerClient.player;
    if (match.modeId === "raid_clash") {
      const mult = match.fever ? 2 : 1;
      if (m.kind === "boss") {
        if (kp && (kp.team === "blue" || kp.team === "red")) {
          const pts = 25 * mult;
          match.scores[kp.team] = (match.scores[kp.team] || 0) + pts;
          kp.matchObjScore = (kp.matchObjScore || 0) + pts;
          for (const c of clients.values()) {
            if (c.player && c.player.team === kp.team) {
              c.player.blessedUntil = now + 10000;
            }
          }
          broadcast({ type: "system", text: `🦞 [${GAME_MODES.getTeamLabel("raid_clash", kp.team)}] ${kp.nick}님이 거대 랍스터 막타 성공! (+${pts}점 · 성좌의 축복!)` });
        }
        const bd = match.bossTeamDmg.blue || 0;
        const rd = match.bossTeamDmg.red || 0;
        if (bd !== rd) {
          const topTeam = bd > rd ? "blue" : "red";
          const topPts = 10 * mult;
          match.scores[topTeam] = (match.scores[topTeam] || 0) + topPts;
          broadcast({ type: "system", text: `⚔️ 최다 누적 피해 [${GAME_MODES.getTeamLabel("raid_clash", topTeam)}] 추가 +${topPts}점!` });
        }
        match.bossTeamDmg = { blue: 0, red: 0 };
        match.nextBossSpawnAt = now + 45000;
      } else if (kp && (kp.team === "blue" || kp.team === "red")) {
        const basePts = m.points || (m.kind === "slime" ? 2 : m.kind === "wolf" ? 4 : 8);
        const pts = basePts * mult;
        match.scores[kp.team] = (match.scores[kp.team] || 0) + pts;
        kp.matchObjScore = (kp.matchObjScore || 0) + pts;
      }
    } else if (match.modeId === "night_festival" && m.modeTag === "solo_hunter") {
      match.scores.survivor = (match.scores.survivor || 0) + 30;
      match.nextSoloHunterAt = now + 8000;
      broadcast({ type: "system", text: "🎭 가면 추격자를 쓰러트렸습니다! (+30점 · 8초 후 재출현)" });
    }
  }

  function checkNightFestivalConditions(now) {
    if (match.phase !== "active" || match.modeId !== "night_festival") return;
    const active = getActiveClients();
    const survivors = active.filter(c => c.player.team === "survivor");
    const hunters = active.filter(c => c.player.team === "hunter");

    if (match.initialCount >= 2 && survivors.length === 0 && hunters.length > 0) {
      endMatch({
        winner: "hunter",
        reason: "all_infected",
        bannerText: "모든 생존자가 가면에 잠식되었습니다! 밤의 가면단 승리!"
      });
      return;
    }

    if (match.initialCount === 2 && match.hunterDeaths1v1 >= 2) {
      endMatch({
        winner: "survivor",
        reason: "hunter_defeated",
        bannerText: "생존자가 가면 술래를 2회 격파해 밤을 돌파했습니다!"
      });
      return;
    }

    if (match.initialCount >= 3 && !match.awakeningTriggered && survivors.length === 1) {
      match.awakeningTriggered = true;
      const lastC = survivors[0];
      lastC.player.awakened = true;
      lastC.player.maxHp += 400;
      lastC.player.hp = lastC.player.maxHp;
      sendTo(lastC.id, {
        type: "force_pos",
        x: lastC.player.x,
        y: lastC.player.y,
        hp: lastC.player.hp,
        maxHp: lastC.player.maxHp,
        lvl: lastC.player.lvl,
        team: lastC.player.team,
        modeRole: lastC.player.modeRole
      });
      broadcast({ type: "system", text: `🌟 [결사의 각성] 최후의 생존자 ${lastC.player.nick}님이 각성했습니다! (HP +400 · 이속/쿨 강화)` });
    }
  }

  function onPlayerJoin(client) {
    if (match.phase !== "countdown" && match.phase !== "active") return;
    const p = client.player;
    if (!p) return;
    const now = nowFn();

    if (!p.savedOpenWorld) {
      p.savedOpenWorld = { x: p.x, y: p.y, hp: p.hp, maxHp: p.maxHp, lvl: p.lvl };
    }
    resetPlayerMatchStats(p);

    const others = getActiveClients().filter(c => c.id !== client.id);
    let assigned = match.assignedTeams.get(client.id) || null;

    if (match.teamLayout === "asymmetric") {
      if (assigned !== "hunter" && assigned !== "survivor") {
        if (match.phase === "active" && match.convertOnKill && now - match.activeStartedAt > match.durationMs * 0.5) {
          assigned = "hunter";
        } else {
          assigned = "survivor";
        }
      }
      p.team = assigned;
      p.modeRole = assigned === "hunter" ? "infected" : "survivor";
    } else {
      let blueCnt = 0;
      let redCnt = 0;
      for (const c of others) {
        if (c.player.team === "blue") blueCnt++;
        else if (c.player.team === "red") redCnt++;
      }
      if (assigned === "blue" && blueCnt > redCnt) assigned = null;
      if (assigned === "red" && redCnt > blueCnt) assigned = null;
      if (!assigned) {
        if (blueCnt < redCnt) assigned = "blue";
        else if (redCnt < blueCnt) assigned = "red";
        else assigned = crypto.randomInt(0, 2) === 0 ? "blue" : "red";
      }
      p.team = assigned;
      p.modeRole = null;
    }

    match.assignedTeams.set(client.id, p.team);
    if (match.initialCount < others.length + 1) match.initialCount = others.length + 1;

    const anchors = (match.spawns && match.spawns[p.team]) || [{ x: WIRYE_MAP.SPAWN_X, y: WIRYE_MAP.SPAWN_Y }];
    const anchor = anchors[crypto.randomInt(0, anchors.length)];
    const pt = pickNonSolidSpawn(anchor, 0, 1);

    p.maxHp = getTeamBaseMaxHp(p.charId, p.team, p.modeRole, match.initialCount);
    p.hp = p.maxHp;
    p.lvl = 1;
    p.x = pt.x;
    p.y = pt.y;
    p.dead = false;
    p.lifeSeq = (p.lifeSeq || 1) + 1;
    p.respawnGraceUntil = now + 1800;
    p.spawnShieldUntil = now + 2000;
    p.serverTeleportUntil = now + 800;

    sendTo(client.id, {
      type: "match_sync",
      match: buildMatchSnapshot(now)
    });
    sendTo(client.id, {
      type: "force_pos",
      x: p.x,
      y: p.y,
      hp: p.hp,
      maxHp: p.maxHp,
      lvl: 1,
      team: p.team,
      modeRole: p.modeRole,
      lifeSeq: p.lifeSeq
    });
    broadcast({
      type: "system",
      text: `[팀 합류] ${p.nick}님이 ${GAME_MODES.getTeamLabel(match.modeId, p.team)}에 합류했습니다.`
    });
  }

  function onPlayerLeave(clientId, prevPlayer) {
    const nowLeave = nowFn();
    for (const c of clients.values()) {
      if (c.player && c.player.rbcControlledBy === clientId) {
        releaseTargetRbc(c, clientId, nowLeave);
      }
    }
    if (match.phase === "open_world") return;
    if (prevPlayer && prevPlayer.relicId) {
      dropRelicOfPlayer(clientId, prevPlayer.x, prevPlayer.y);
    }

    const active = getActiveClients();
    if (active.length === 0) {
      restoreOpenWorld("server_empty");
      return;
    }

    const now = nowFn();
    if (match.teamLayout === "asymmetric") {
      const hunters = active.filter(c => c.player.team === "hunter");
      const survivors = active.filter(c => c.player.team === "survivor");
      if (match.phase === "countdown") {
        if (active.length === 1) {
          active[0].player.team = "survivor";
          active[0].player.modeRole = "survivor";
        } else if (hunters.length === 0) {
          const pick = active[crypto.randomInt(0, active.length)];
          pick.player.team = "hunter";
          pick.player.modeRole = "alpha_hunter";
          placePlayersAtTeamSpawns(active, now);
          broadcast({ type: "match_start", countdownMs: Math.max(500, match.phaseEndsAt - now), match: buildMatchSnapshot(now) });
        }
        return;
      }
      if (match.phase === "active" && match.initialCount >= 2) {
        if (survivors.length === 0) {
          endMatch({ winner: "hunter", reason: "forfeit", bannerText: "생존자가 모두 이탈하여 밤의 가면단 승리!" });
        } else if (hunters.length === 0) {
          endMatch({ winner: "survivor", reason: "hunter_left", bannerText: "가면 술래가 이탈하여 위례 생존자 승리!" });
        }
      }
      return;
    }

    // 2team layout
    const blue = active.filter(c => c.player.team === "blue");
    const red = active.filter(c => c.player.team === "red");
    if (match.phase === "countdown") {
      if (active.length === 1) {
        active[0].player.team = "blue";
        placePlayersAtTeamSpawns(active, now);
        broadcast({ type: "match_start", countdownMs: Math.max(500, match.phaseEndsAt - now), match: buildMatchSnapshot(now) });
      } else if (blue.length === 0 || red.length === 0) {
        assignTeams(active, match.modeSpec);
        placePlayersAtTeamSpawns(active, now);
        broadcast({ type: "match_start", countdownMs: Math.max(500, match.phaseEndsAt - now), match: buildMatchSnapshot(now) });
      }
      return;
    }

    if (match.phase === "active" && match.initialCount >= 2) {
      if (blue.length === 0 && red.length > 0) {
        endMatch({
          winner: "red",
          reason: "forfeit",
          bannerText: `상대 팀 이탈로 ${GAME_MODES.getTeamLabel(match.modeId, "red")} 승리!`
        });
      } else if (red.length === 0 && blue.length > 0) {
        endMatch({
          winner: "blue",
          reason: "forfeit",
          bannerText: `상대 팀 이탈로 ${GAME_MODES.getTeamLabel(match.modeId, "blue")} 승리!`
        });
      }
    }
  }

  function onPlayerState(client, msg) {
    const p = client && client.player;
    if (!p) return false;
    const now = nowFn();

    if (match.phase === "countdown" || match.phase === "ended") {
      // Freeze player positions during countdown & end summary
      return true;
    }

    if (p.rbcControlledUntil > 0 && p.rbcControlledUntil <= now) {
      releaseTargetRbc(client, p.rbcControlledBy, now);
    }

    const ackSeq = Number(msg.rbcAckSeq) || 0;
    if (p.rbcReleaseHoldUntil > now && ackSeq >= (p.rbcAckSeqRequired || 0)) {
      p.rbcReleaseHoldUntil = 0;
    }
    const isControlled = p.rbcControlledUntil > now;
    const awaitingReleaseAck = (p.rbcReleaseHoldUntil > now) && (ackSeq < (p.rbcAckSeqRequired || 0));

    if (isControlled) {
      const msgX = Number(msg.x) || 0;
      const msgY = Number(msg.y) || 0;
      if ((ackSeq < (p.rbcControlSeq || 0) || Math.hypot(msgX - p.x, msgY - p.y) > 36) && now - (p.lastForceResendAt || 0) >= 120) {
        p.lastForceResendAt = now;
        sendTo(client.id, {
          type: "forced_move",
          fromId: p.rbcControlledBy,
          x: Math.round(p.x),
          y: Math.round(p.y),
          dir: p.dir,
          lastFlipX: p.lastFlipX,
          moving: p.moving,
          lockMs: Math.max(250, p.rbcControlledUntil - now),
          mode: p.rbcControlledMode || "basic",
          seq: p.rbcControlSeq || 1
        });
      }
    } else if (awaitingReleaseAck) {
      if (now - (p.lastReleaseResendAt || 0) >= 160) {
        p.lastReleaseResendAt = now;
        sendTo(client.id, {
          type: "forced_move",
          release: true,
          seq: p.rbcAckSeqRequired || p.rbcControlSeq || 1,
          x: Math.round(p.x),
          y: Math.round(p.y)
        });
      }
    }

    const msgLifeSeq = typeof msg.lifeSeq === "number" ? msg.lifeSeq : null;
    const staleLife = msgLifeSeq !== null && msgLifeSeq !== (p.lifeSeq || 1);
    const inRespawnGrace = (p.respawnGraceUntil || 0) > now || (p.spawnShieldUntil || 0) > now;
    const allowPosUpdate = !isControlled && !awaitingReleaseAck && (!p.dead || (match.phase === "open_world" && !msg.dead));

    if (allowPosUpdate && !staleLife) {
      let nextX = Math.max(20, Math.min(WIRYE_MAP.WORLD_W - 20, Number(msg.x) || p.x));
      let nextY = Math.max(20, Math.min(WIRYE_MAP.WORLD_H - 20, Number(msg.y) || p.y));

      if (match.phase === "active") {
        if (!(p.serverTeleportUntil > now) && Math.hypot(nextX - p.x, nextY - p.y) > 280) {
          sendTo(client.id, { type: "force_pos", x: p.x, y: p.y, team: p.team, modeRole: p.modeRole, lifeSeq: p.lifeSeq || 1 });
          return true;
        }
        if (match.arena) {
          const cl = GAME_MODES.clampToArena(match.arena, nextX, nextY, 12);
          if (cl.clamped) {
            if (Math.hypot(nextX - cl.x, nextY - cl.y) > 80) {
              sendTo(client.id, { type: "force_pos", x: Math.round(cl.x), y: Math.round(cl.y), team: p.team, modeRole: p.modeRole, lifeSeq: p.lifeSeq || 1 });
            }
            nextX = cl.x;
            nextY = cl.y;
          }
        }
      }

      p.x = nextX;
      p.y = nextY;
      p.dir = msg.dir || p.dir;
      if (typeof msg.lastFlipX === "boolean") p.lastFlipX = msg.lastFlipX;
      p.moving = !!msg.moving;
    }

    if (!staleLife && !(match.phase === "active" && inRespawnGrace && (Number(msg.hp) || 0) <= 0)) {
      p.hp = Number(msg.hp) ?? p.hp;
      p.maxHp = Number(msg.maxHp) || p.maxHp;
    }
    p.lvl = match.phase === "active" ? 1 : (Number(msg.lvl) || 1);
    p.giraffe = !!msg.giraffe;
    p.berserk = !!msg.berserk;
    p.dodge = !!msg.dodge;
    p.dashing = !!msg.dashing;
    p.rbcCarry = !!msg.rbcCarry;

    if (!p.dead && !!msg.dead) {
      if (match.phase === "open_world" || (!staleLife && !inRespawnGrace)) {
        handlePlayerDeath(client, "state_sync", msgLifeSeq !== null ? msgLifeSeq : undefined);
      }
    } else if (match.phase === "open_world") {
      p.dead = !!msg.dead;
      if (p.dead) {
        p.rbcControlledUntil = 0;
        p.rbcControlledBy = null;
      }
    }
    return true;
  }

  function tickModeLogic(now, serverTick) {
    const spec = match.modeSpec;
    if (!spec) return;
    const active = getActiveClients();

    // Auto-respawn dead players
    for (const c of active) {
      const p = c.player;
      if (p.dead && !p.respawnAt) {
        p.respawnAt = now + (spec.respawnDelayMs || 4000);
      }
      if (p.dead && p.respawnAt > 0 && now >= p.respawnAt) {
        const anchors = (match.spawns && match.spawns[p.team]) || [{ x: WIRYE_MAP.SPAWN_X, y: WIRYE_MAP.SPAWN_Y }];
        const anchor = anchors[crypto.randomInt(0, anchors.length)];
        const pt = pickNonSolidSpawn(anchor, 0, 1);
        p.maxHp = getTeamBaseMaxHp(p.charId, p.team, p.modeRole, match.initialCount);
        p.hp = p.maxHp;
        p.x = pt.x;
        p.y = pt.y;
        p.dead = false;
        p.respawnAt = 0;
        p.lifeSeq = (p.lifeSeq || 1) + 1;
        p.respawnGraceUntil = now + 1800;
        p.spawnShieldUntil = now + 2000;
        p.serverTeleportUntil = now + 1000;
        p.lastHitBy = null;
        sendTo(c.id, {
          type: "match_respawn",
          x: p.x,
          y: p.y,
          hp: p.hp,
          maxHp: p.maxHp,
          team: p.team,
          modeRole: p.modeRole,
          lifeSeq: p.lifeSeq
        });
      }
    }

    const remMs = Math.max(0, match.phaseEndsAt - now);

    // 1) raid_clash
    if (match.modeId === "raid_clash") {
      if (!match.fever && remMs <= 30000) {
        match.fever = true;
        broadcast({ type: "system", text: "🔥 [레이드 종료 30초 전] 절대자 피버 발동! 모든 처치 점수 ×2배!" });
      }
      const mobCap = active.length <= 2 ? 6 : Math.min(16, 8 + active.length);
      let normalCount = 0;
      let hasBoss = false;
      for (const m of monsters.values()) {
        if (m.kind === "boss") hasBoss = true;
        else normalCount++;
      }
      const spawnCadence = match.fever ? 24 : 40;
      if (serverTick % spawnCadence === 0 && normalCount < mobCap) {
        const spots = spec.monsterSpots || [];
        const pt = spots[crypto.randomInt(0, spots.length)] || { x: match.arena.cx, y: match.arena.cy };
        const jx = pt.x + (Math.random() - 0.5) * 140;
        const jy = pt.y + (Math.random() - 0.5) * 140;
        if (!WIRYE_MAP.isSolid(jx, jy, 20)) {
          const roll = Math.random();
          const kind = match.fever ? (roll < 0.45 ? "wolf" : "golem") : (roll < 0.42 ? "slime" : roll < 0.82 ? "wolf" : "golem");
          const pts = kind === "slime" ? 2 : kind === "wolf" ? 4 : 8;
          spawnModeMonster(kind, jx, jy, { points: pts, modeTag: "raid_mob" });
        }
      }
      if (!hasBoss && match.nextBossSpawnAt > 0 && now >= match.nextBossSpawnAt) {
        match.nextBossSpawnAt = 0;
        match.bossSpawnedCount++;
        const bossHp = 700 + Math.max(1, active.length) * 200;
        spawnModeMonster("boss", match.arena.cx, match.arena.cy, {
          name: "거대 랍스터 괴수",
          hp: bossHp,
          modeTag: "raid_boss"
        });
        broadcast({ type: "system", text: "🦞 중앙 분수대에 [거대 랍스터 괴수]가 출현했습니다! 막타를 노리세요!" });
      }
      // Solo rival virtual score (~87-89 pts over 120s)
      if (active.length <= 1) {
        match.virtualRivalAcc += 0.05 * (87 / 120);
        if (match.virtualRivalAcc >= 1) {
          const add = Math.floor(match.virtualRivalAcc);
          match.virtualRivalAcc -= add;
          match.scores.red = (match.scores.red || 0) + add;
        }
      }
      if (match.suddenDeath && (match.scores.blue || 0) !== (match.scores.red || 0)) {
        endMatch({});
        return;
      }
      if (now >= match.phaseEndsAt) {
        if (!match.suddenDeath && (match.scores.blue || 0) === (match.scores.red || 0)) {
          match.suddenDeath = true;
          match.phaseEndsAt = now + 15000;
          broadcast({ type: "system", text: "⚡ 동점입니다! 15초 서든데스 (선취점 즉시 승리)!" });
        } else {
          endMatch({});
        }
        return;
      }
    }

    // 2) mana_siege
    if (match.modeId === "mana_siege") {
      const ms = match.manaStoneId ? monsters.get(match.manaStoneId) : null;
      if (!ms) {
        endMatch({
          winner: "red",
          reason: "stone_destroyed",
          bannerText: "균열 공성단이 위례솔중학교 마정석을 파괴했습니다!"
        });
        return;
      }
      // Power Relays sabotage by Red (110px radius, 3.5s)
      for (const rel of match.relays) {
        if (rel.cooldownUntil > now) {
          rel.progress = 0;
          continue;
        }
        const redInside = active.some(
          c => c.player.team === "red" && !c.player.dead && Math.hypot(c.player.x - rel.x, c.player.y - rel.y) <= rel.r
        );
        if (redInside) {
          rel.progress = Math.min(1, rel.progress + 0.05 / 3.5);
          if (rel.progress >= 1) {
            rel.progress = 0;
            rel.cooldownUntil = now + 30000;
            match.turretDisabledUntil = now + 15000;
            for (let g = 0; g < 2; g++) {
              const spt = (spec.siegeSpawns || [])[g % 2] || rel;
              spawnModeMonster("golem", spt.x, spt.y, {
                name: "균열 공성 골렘",
                team: "red",
                dmg: 68,
                spd: 1.9,
                modeTag: "siege_mob"
              });
            }
            broadcast({ type: "system", text: `⚡ [${rel.name}] 과부하! 15초간 아르키메데스 요격이 정지되고 골렘 2기가 증원됩니다!` });
          }
        } else {
          rel.progress = Math.max(0, rel.progress - 0.02);
        }
      }

      // Archimedes auto turret (2.2s interval, radius 280)
      if (now >= match.turretDisabledUntil && now >= match.turretCooldownAt) {
        let bestTarget = null;
        let bestIsPlayer = false;
        let bestD = spec.manaStone.turretRadius;
        for (const c of active) {
          if (c.player.team !== "red" || c.player.dead || c.player.spawnShieldUntil > now) continue;
          const d = Math.hypot(c.player.x - ms.x, c.player.y - ms.y);
          if (d <= bestD) { bestD = d; bestTarget = c; bestIsPlayer = true; }
        }
        if (!bestTarget) {
          for (const m of monsters.values()) {
            if (m.team !== "red") continue;
            const d = Math.hypot(m.x - ms.x, m.y - ms.y);
            if (d <= bestD) { bestD = d; bestTarget = m; bestIsPlayer = false; }
          }
        }
        if (bestTarget) {
          match.turretCooldownAt = now + 2200;
          const tx = bestIsPlayer ? bestTarget.player.x : bestTarget.x;
          const ty = bestIsPlayer ? bestTarget.player.y : bestTarget.y;
          broadcast({
            type: "archimedes_beam",
            sx: ms.x,
            sy: ms.y,
            tx: Math.round(tx),
            ty: Math.round(ty),
            dmg: 110
          });
          if (bestIsPlayer) {
            sendTo(bestTarget.id, {
              type: "pvp_hit",
              fromId: "archimedes",
              fromNick: "아르키메데스 요격",
              fromTeam: "blue",
              dmg: 110,
              stun: 0,
              slow: 50,
              kx: 0,
              ky: 0
            });
          } else {
            bestTarget.hp -= 110;
            bestTarget.slow = Math.max(bestTarget.slow, 25);
            if (bestTarget.hp <= 0) {
              monsters.delete(bestTarget.id);
              broadcast({ type: "monster_fx", mid: bestTarget.id, kind: bestTarget.kind, x: Math.round(bestTarget.x), y: Math.round(bestTarget.y) });
            }
          }
        }
      }

      // Siege waves every 18s (+ stronger waves for solo, Boss at 90s elapsed)
      if (now >= match.nextWaveAt) {
        match.nextWaveAt = now + 18000;
        const elapsedSec = (now - match.activeStartedAt) / 1000;
        const waveCount = active.length <= 1 ? (elapsedSec >= 60 ? 4 : 3) : Math.min(5, 2 + Math.floor(active.length / 2));
        const pts = spec.siegeSpawns || [{ x: 8100, y: 28550 }, { x: 6400, y: 28600 }];
        for (let i = 0; i < waveCount; i++) {
          const sp = pts[i % pts.length];
          const jx = sp.x + (Math.random() - 0.5) * 90;
          const jy = sp.y + (Math.random() - 0.5) * 90;
          const kind = (i === waveCount - 1 && elapsedSec >= 40) ? "golem" : (i % 2 === 0 ? "slime" : "wolf");
          spawnModeMonster(kind, jx, jy, {
            team: "red",
            modeTag: "siege_mob",
            hp: kind === "slime" ? 130 : kind === "wolf" ? 210 : 350
          });
        }
        if (!match.siegeBossSpawned && elapsedSec >= 85) {
          match.siegeBossSpawned = true;
          spawnModeMonster("boss", pts[0].x, pts[0].y, {
            name: "공성 거대 랍스터",
            hp: 1100 + active.length * 160,
            team: "red",
            modeTag: "siege_boss"
          });
          broadcast({ type: "system", text: "🦞 [공성 거대 랍스터]가 위례솔중학교 마정석을 향해 돌진합니다!" });
        }
      }

      if (now >= match.phaseEndsAt) {
        endMatch({
          winner: "blue",
          reason: "time_survived",
          bannerText: "위례솔 수비대가 제한시간 동안 마정석을 지켜냈습니다!"
        });
        return;
      }
    }

    // 3) relic_heist
    if (match.modeId === "relic_heist") {
      const elapsedSec = (now - match.activeStartedAt) / 1000;
      if (!match.golden60Spawned && elapsedSec >= 60) {
        match.golden60Spawned = true;
        spawnRelicOnSpot("golden_bag", 0, true);
        broadcast({ type: "system", text: "💼 중앙 트램 궤도에 『김은찬의 황금 밀수가방 (99,999,999원)』 등장! (+50점)" });
      }
      if (!match.golden110Spawned && elapsedSec >= 110) {
        match.golden110Spawned = true;
        spawnRelicOnSpot("golden_bag", 0, true);
        broadcast({ type: "system", text: "💼 『황금 밀수가방』 2차 투하! 마지막 대역전 찬스!" });
      }

      const relicIds = ["honguipo", "iseo_sword", "honggildong_robe", "eye_of_horus"];
      const targetWin = active.length <= 1 ? (spec.soloTargetScore || 100) : (spec.targetScore || 150);

      for (let i = match.relics.length - 1; i >= 0; i--) {
        const rel = match.relics[i];
        if (rel.holderId) {
          const hc = clients.get(rel.holderId);
          if (!hc || !hc.player || hc.player.dead) {
            dropRelicOfPlayer(rel.holderId, rel.x, rel.y);
            continue;
          }
          const hp = hc.player;
          rel.x = hp.x;
          rel.y = hp.y;
          // Eye of Horus HP regen (+35/s -> +1.75/tick at 20Hz -> apply every 20 ticks)
          if (rel.relicId === "eye_of_horus" && serverTick % 20 === 0) {
            hp.hp = Math.min(hp.maxHp, hp.hp + 35);
            sendTo(hc.id, { type: "corn_heal", amt: 35, speedMs: 0, label: "👁 호루스 재생" });
          }
          // Base deposit check
          const base = spec.bases && spec.bases[hp.team];
          if (base && Math.hypot(hp.x - base.x, hp.y - base.y) <= base.r) {
            const relDef = GAME_MODES.RELICS[rel.relicId] || { name: "유물", points: 25 };
            const pts = relDef.points || 25;
            match.scores[hp.team] = (match.scores[hp.team] || 0) + pts;
            hp.matchObjScore = (hp.matchObjScore || 0) + pts;
            hp.relicId = null;
            broadcast({
              type: "system",
              text: `${relDef.icon || "🏺"} ${hp.nick}님이 ${relDef.name} 밀수 성공! (${GAME_MODES.getTeamLabel("relic_heist", hp.team)} +${pts}점)`
            });
            if (rel.isGolden) {
              match.relics.splice(i, 1);
            } else {
              rel.holderId = null;
              const spots = spec.relicSpots || [];
              const spot = spots[rel.homeSpotIdx % Math.max(1, spots.length)] || { x: match.arena.cx, y: match.arena.cy };
              rel.x = spot.x;
              rel.y = spot.y;
              rel.relicId = relicIds[crypto.randomInt(0, relicIds.length)];
              rel.respawnsAt = now + 6000;
            }
            if ((match.scores[hp.team] || 0) >= targetWin) {
              endMatch({
                winner: hp.team,
                reason: "target_score",
                bannerText: `${GAME_MODES.getTeamLabel("relic_heist", hp.team)}이 목표 ${targetWin}점을 달성해 승리했습니다!`
              });
              return;
            }
          }
        } else if (!rel.respawnsAt || now >= rel.respawnsAt) {
          // Pickup check
          for (const c of active) {
            const p = c.player;
            if (p.dead || p.relicId) continue;
            if (Math.hypot(p.x - rel.x, p.y - rel.y) <= 58) {
              rel.holderId = c.id;
              p.relicId = rel.relicId;
              const relDef = GAME_MODES.RELICS[rel.relicId];
              broadcast({
                type: "system",
                text: `${relDef ? relDef.icon : "🏺"} ${p.nick}님이 ${relDef ? relDef.name : "성좌 유물"}을 획득했습니다!`
              });
              break;
            }
          }
        }
      }

      // Holding points: +1 pt/sec
      if (serverTick % 20 === 0) {
        for (const rel of match.relics) {
          if (rel.holderId) {
            const hc = clients.get(rel.holderId);
            if (hc && hc.player && !hc.player.dead) {
              const t = hc.player.team;
              match.scores[t] = (match.scores[t] || 0) + 1;
              hc.player.matchObjScore = (hc.player.matchObjScore || 0) + 1;
              if ((match.scores[t] || 0) >= targetWin) {
                endMatch({
                  winner: t,
                  reason: "target_score",
                  bannerText: `${GAME_MODES.getTeamLabel("relic_heist", t)}이 목표 ${targetWin}점을 달성해 승리했습니다!`
                });
                return;
              }
            }
          }
        }
      }

      if (now >= match.phaseEndsAt) {
        endMatch({});
        return;
      }
    }

    // 4) night_festival
    if (match.modeId === "night_festival") {
      if (now >= match.nextPulseAt) {
        match.pulseUntil = now + 2500;
        match.nextPulseAt = now + 10000;
        broadcast({ type: "system", text: "🎭 가면의 시선이 생존자 위치를 포착했습니다!" });
      }
      // Survival +1 pt/sec
      if (serverTick % 20 === 0) {
        for (const c of active) {
          if (c.player.team === "survivor" && !c.player.dead) {
            c.player.matchObjScore = (c.player.matchObjScore || 0) + 1;
            match.scores.survivor = (match.scores.survivor || 0) + 1;
          }
        }
      }
      // Life Corn healing spawns (every 20s respawn)
      for (const corn of match.corns) {
        if (corn.respawnsAt && now < corn.respawnsAt) continue;
        for (const c of active) {
          const p = c.player;
          if (p.dead || p.team !== "survivor") continue;
          if (Math.hypot(p.x - corn.x, p.y - corn.y) <= 55) {
            corn.respawnsAt = now + 20000;
            p.hp = Math.min(p.maxHp, p.hp + 350);
            p.cornBoostUntil = now + 4000;
            p.matchObjScore = (p.matchObjScore || 0) + 5;
            sendTo(c.id, { type: "corn_heal", amt: 350, speedMs: 4000, label: "🌽 생명의 옥수수!" });
            break;
          }
        }
      }
      // Solo AI Hunter & extra wave monsters
      if (active.length <= 1 && match.nextSoloHunterAt > 0 && now >= match.nextSoloHunterAt) {
        const hasHunter = Array.from(monsters.values()).some(m => m.modeTag === "solo_hunter");
        if (!hasHunter) {
          const sp = spec.spawns.hunter[0];
          spawnModeMonster("wolf", sp.x, sp.y, {
            name: "밤의 가면 추격자",
            hp: 950,
            dmg: 145,
            spd: 4.35,
            xp: 120,
            r: 22,
            team: "hunter",
            modeTag: "solo_hunter"
          });
          match.nextSoloHunterAt = now + 30000;
        } else if (match.soloMaskWaves < 2) {
          match.soloMaskWaves++;
          const sp = spec.spawns.hunter[0];
          spawnModeMonster("wolf", sp.x + 60, sp.y - 40, {
            name: "가면 그림자 마견",
            hp: 260,
            dmg: 65,
            spd: 3.85,
            xp: 50,
            r: 18,
            team: "hunter",
            modeTag: "solo_mask_add"
          });
          match.nextSoloHunterAt = now + 30000;
        }
      }

      if (now >= match.phaseEndsAt) {
        endMatch({
          winner: "survivor",
          reason: "morning_arrived",
          bannerText: "☀️ 아침이 밝았습니다! 위례 생존자 팀 승리!"
        });
        return;
      }
    }
  }

  function tick(now, serverTick) {
    if (match.phase === "open_world") return;
    if (match.phase === "countdown") {
      if (now >= match.phaseEndsAt) {
        transitionToActive(now);
      }
      return;
    }
    if (match.phase === "active") {
      tickModeLogic(now, serverTick);
      if (match.phase === "active" && now - match.lastTickBroadcastAt >= 200) {
        match.lastTickBroadcastAt = now;
        const snap = buildMatchSnapshot(now);
        delete snap.roster;
        broadcast({ type: "match_tick", match: snap });
      }
      return;
    }
    if (match.phase === "ended" && now >= match.phaseEndsAt) {
      restoreOpenWorld("match_ended");
    }
  }

  return {
    match,
    isOpenWorld: () => match.phase === "open_world",
    isSameTeam,
    isPvpProtected,
    canHitMonster,
    startMode,
    endMatch,
    restoreOpenWorld,
    onPlayerJoin,
    onPlayerLeave,
    onPlayerState,
    handlePlayerHit,
    handlePlayerDrag,
    handlePlayerDragRelease,
    tickRbcExpiry,
    handlePlayerDeath,
    handleHealAlly,
    onMonsterDamaged,
    onMonsterKilled,
    tick,
    getActiveModeState: () => ({ phase: match.phase, modeId: match.modeId, startedAt: match.startedAt }),
    getWelcomeModeState: () => buildMatchSnapshot(),
    getHealthSummary: () => ({
      phase: match.phase,
      modeId: match.modeId,
      remainingMs: match.phaseEndsAt ? Math.max(0, match.phaseEndsAt - nowFn()) : 0
    }),
    destroy: () => {
      monsters.clear();
      match.phase = "open_world";
    }
  };
}

module.exports = { createMatchManager };
