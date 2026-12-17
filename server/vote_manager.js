"use strict";

/**
 * Server-Wide In-World Game Mode Voting State Machine
 * Handles requests, per-player tallying, quorum/majority rules, timeouts, and cooldowns.
 */
function createVoteManager(deps) {
  const {
    GAME_MODES,
    getEligibleIds,
    getClientNick,
    getActiveModeState,
    broadcast,
    sendTo,
    onModeApproved,
    nowFn = Date.now,
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout
  } = deps;

  let activeVote = null;
  let voteSeq = 0;
  let voteTimer = null;
  let voteCooldownUntil = 0;
  const requesterCooldowns = new Map();

  function clearVoteTimer() {
    if (voteTimer !== null) {
      clearTimeoutFn(voteTimer);
      voteTimer = null;
    }
  }

  function sendError(clientId, code, message, retryAfterMs) {
    if (!sendTo) return;
    const payload = { type: "mode_vote_error", code, message };
    if (typeof retryAfterMs === "number" && retryAfterMs > 0) {
      payload.retryAfterMs = retryAfterMs;
    }
    sendTo(clientId, payload);
  }

  function pruneAndTally() {
    if (!activeVote) return null;
    const eligibleIds = getEligibleIds();
    const eligibleSet = new Set(eligibleIds);
    for (const voterId of activeVote.votes.keys()) {
      if (!eligibleSet.has(voterId)) {
        activeVote.votes.delete(voterId);
      }
    }
    let yesCount = 0;
    let noCount = 0;
    for (const cid of eligibleIds) {
      const ch = activeVote.votes.get(cid);
      if (ch === "yes") yesCount++;
      else if (ch === "no") noCount++;
    }
    const tally = GAME_MODES.evaluateVoteTally(
      eligibleIds.length,
      yesCount,
      noCount,
      activeVote.minPlayers
    );
    return { eligibleIds, yesCount, noCount, tally };
  }

  function buildSnapshot(info) {
    if (!activeVote) return null;
    const data = info || pruneAndTally();
    const now = nowFn();
    const votesObj = Object.create(null);
    for (const [cid, choice] of activeVote.votes.entries()) {
      votesObj[cid] = choice;
    }
    return {
      voteId: activeVote.voteId,
      modeId: activeVote.modeId,
      modeName: activeVote.modeName,
      modeIcon: activeVote.modeIcon,
      requesterId: activeVote.requesterId,
      requesterNick: activeVote.requesterNick,
      durationMs: activeVote.durationMs,
      remainingMs: Math.max(0, activeVote.expiresAt - now),
      eligibleCount: data.tally.eligibleCount,
      neededYes: data.tally.neededYes,
      yesCount: data.yesCount,
      noCount: data.noCount,
      votes: votesObj
    };
  }

  function finishVote(outcome, reason, cooldownMs, info) {
    if (!activeVote) return;
    clearVoteTimer();
    const data = info || pruneAndTally();
    const finished = activeVote;
    activeVote = null;

    const now = nowFn();
    const cdMs = Math.max(0, Number(cooldownMs) || 0);
    if (cdMs > 0) {
      voteCooldownUntil = Math.max(voteCooldownUntil, now + cdMs);
    }

    broadcast({
      type: "mode_vote_result",
      voteId: finished.voteId,
      modeId: finished.modeId,
      modeName: finished.modeName,
      modeIcon: finished.modeIcon,
      outcome,
      reason,
      yesCount: data.yesCount,
      noCount: data.noCount,
      eligibleCount: data.tally.eligibleCount,
      cooldownMs: cdMs
    });

    if (outcome === "passed" && onModeApproved) {
      onModeApproved(finished.modeId);
    }
  }

  function reevaluateVote() {
    if (!activeVote) return;
    const data = pruneAndTally();
    const { yesCount, tally } = data;

    if (tally.decision === "cancel_empty") {
      finishVote("cancelled", "server_empty", 0, data);
      return;
    }
    if (tally.decision === "cancel_min_players") {
      finishVote("cancelled", "insufficient_players", 0, data);
      return;
    }
    if (yesCount === 0) {
      finishVote("cancelled", "requester_left", 0, data);
      return;
    }
    if (tally.decision === "pass") {
      const reason = tally.eligibleCount === 1 ? "solo_instant" : "majority_reached";
      finishVote("passed", reason, 0, data);
      return;
    }
    if (tally.decision === "reject") {
      finishVote("rejected", "impossible_to_pass", GAME_MODES.REJECT_COOLDOWN_MS, data);
      return;
    }

    broadcast({
      type: "mode_vote_update",
      vote: buildSnapshot(data)
    });
  }

  function handleTimeout(expectedVoteId) {
    if (!activeVote || activeVote.voteId !== expectedVoteId) return;
    const data = pruneAndTally();
    const { yesCount, tally } = data;

    if (tally.decision === "cancel_empty") {
      finishVote("cancelled", "server_empty", 0, data);
    } else if (tally.decision === "cancel_min_players") {
      finishVote("cancelled", "insufficient_players", 0, data);
    } else if (yesCount === 0) {
      finishVote("cancelled", "requester_left", 0, data);
    } else if (tally.decision === "pass") {
      finishVote("passed", "majority_reached", 0, data);
    } else {
      finishVote("expired", "timeout", GAME_MODES.REJECT_COOLDOWN_MS, data);
    }
  }

  function handleRequest(clientId, rawModeId) {
    const eligibleIds = getEligibleIds();
    if (!eligibleIds.includes(clientId)) {
      sendError(clientId, "NOT_IN_WORLD", "게임 월드에 입장한 상태에서만 모드를 요청할 수 있습니다.");
      return false;
    }

    const modeId = String(rawModeId || "").trim();
    const isReturn = modeId === GAME_MODES.OPEN_WORLD_ID;
    const modeSpec = isReturn ? null : GAME_MODES.byId[modeId];
    if (!isReturn && !modeSpec) {
      sendError(clientId, "UNKNOWN_MODE", "존재하지 않는 게임 모드입니다.");
      return false;
    }

    const activeMode = getActiveModeState ? getActiveModeState() : { phase: "open_world", startedAt: 0 };
    const now = nowFn();

    if (isReturn) {
      if (activeMode.phase === "open_world") {
        sendError(clientId, "ALREADY_IN_MODE", "이미 위례동 오픈월드 상태입니다.");
        return false;
      }
      if (activeMode.phase === "ended") {
        sendError(clientId, "MATCH_IN_PROGRESS", "경기가 곧 종료되어 오픈월드로 복귀합니다.");
        return false;
      }
      const elapsed = now - (activeMode.startedAt || 0);
      if (elapsed < GAME_MODES.RETURN_GRACE_MS) {
        const rem = GAME_MODES.RETURN_GRACE_MS - elapsed;
        sendError(
          clientId,
          "RETURN_GRACE_PERIOD",
          `경기 시작 후 ${Math.ceil(rem / 1000)}초 뒤에 오픈월드 복귀 투표가 가능합니다.`,
          rem
        );
        return false;
      }
    } else {
      if (activeMode.phase !== "open_world") {
        sendError(clientId, "MATCH_IN_PROGRESS", "이미 게임 모드가 진행 중입니다. (모드창에서 복귀 투표 가능)");
        return false;
      }
    }

    if (activeVote) {
      sendError(clientId, "VOTE_IN_PROGRESS", "이미 다른 모드 투표가 진행 중입니다.");
      return false;
    }

    const globalRem = Math.max(0, voteCooldownUntil - now);
    const reqRem = Math.max(0, (requesterCooldowns.get(clientId) || 0) - now);
    const cdRem = Math.max(globalRem, reqRem);
    if (cdRem > 0) {
      sendError(
        clientId,
        "COOLDOWN",
        `투표 재요청 대기 중입니다 (${Math.ceil(cdRem / 1000)}초 남음)`,
        cdRem
      );
      return false;
    }

    const minPlayers = isReturn ? 1 : (modeSpec.minPlayers || 1);
    if (eligibleIds.length < minPlayers) {
      sendError(
        clientId,
        "MIN_PLAYERS",
        `이 모드는 최소 ${minPlayers}명 이상 접속 시 시작할 수 있습니다.`
      );
      return false;
    }

    const voteId = "v_" + (++voteSeq);
    const durationMs = GAME_MODES.VOTE_DURATION_MS;
    const modeName = isReturn ? "위례동 오픈월드 복귀" : modeSpec.name;
    const modeIcon = isReturn ? "🏠" : modeSpec.icon;
    const requesterNick = (getClientNick && getClientNick(clientId)) || "플레이어";

    activeVote = {
      voteId,
      modeId,
      modeName,
      modeIcon,
      minPlayers,
      requesterId: clientId,
      requesterNick,
      startedAt: now,
      expiresAt: now + durationMs,
      durationMs,
      votes: new Map([[clientId, "yes"]])
    };

    const data = pruneAndTally();
    if (data.tally.decision === "pass") {
      finishVote("passed", "solo_instant", 0, data);
      return true;
    }

    voteTimer = setTimeoutFn(() => handleTimeout(voteId), durationMs);
    if (voteTimer && typeof voteTimer.unref === "function") voteTimer.unref();

    broadcast({
      type: "mode_vote_start",
      vote: buildSnapshot(data)
    });
    return true;
  }

  function handleVote(clientId, voteId, choice) {
    if (!activeVote) {
      sendError(clientId, "NO_ACTIVE_VOTE", "현재 진행 중인 투표가 없습니다.");
      return false;
    }
    if (String(voteId || "") !== activeVote.voteId) {
      sendError(clientId, "STALE_VOTE", "만료되었거나 이전 투표입니다.");
      return false;
    }
    const eligibleIds = getEligibleIds();
    if (!eligibleIds.includes(clientId)) {
      sendError(clientId, "NOT_IN_WORLD", "게임 월드에 입장한 상태에서만 투표할 수 있습니다.");
      return false;
    }
    if (choice !== "yes" && choice !== "no") return false;

    const prev = activeVote.votes.get(clientId);
    if (prev === choice) return true; // no-op duplicate click

    activeVote.votes.set(clientId, choice);
    reevaluateVote();
    return true;
  }

  function handleCancel(clientId, voteId) {
    if (!activeVote) {
      sendError(clientId, "NO_ACTIVE_VOTE", "현재 진행 중인 투표가 없습니다.");
      return false;
    }
    if (String(voteId || "") !== activeVote.voteId) {
      sendError(clientId, "STALE_VOTE", "만료되었거나 이전 투표입니다.");
      return false;
    }
    if (clientId !== activeVote.requesterId) {
      sendError(clientId, "NOT_REQUESTER", "투표 요청자만 취소할 수 있습니다.");
      return false;
    }
    requesterCooldowns.set(clientId, nowFn() + GAME_MODES.REQUESTER_CANCEL_COOLDOWN_MS);
    const data = pruneAndTally();
    finishVote("cancelled", "requester_cancelled", GAME_MODES.CANCEL_COOLDOWN_MS, data);
    return true;
  }

  function onPlayerJoined() {
    if (!activeVote) return;
    reevaluateVote();
  }

  function onPlayerLeft(clientId) {
    if (!activeVote) return;
    activeVote.votes.delete(clientId);
    reevaluateVote();
  }

  function onMatchEnded() {
    const now = nowFn();
    voteCooldownUntil = Math.max(voteCooldownUntil, now + GAME_MODES.POST_MATCH_GRACE_MS);
  }

  function cancelActiveVoteForServerReset() {
    if (!activeVote) return;
    const data = pruneAndTally();
    finishVote("cancelled", "server_empty", 0, data);
  }

  function getVoteSnapshot() {
    return activeVote ? buildSnapshot() : null;
  }

  function getCooldownRemainingMs() {
    return Math.max(0, voteCooldownUntil - nowFn());
  }

  function getHealthSummary() {
    return {
      active: !!activeVote,
      voteId: activeVote ? activeVote.voteId : null,
      modeId: activeVote ? activeVote.modeId : null,
      cooldownMs: getCooldownRemainingMs()
    };
  }

  function destroy() {
    clearVoteTimer();
    activeVote = null;
    requesterCooldowns.clear();
  }

  return {
    handleRequest,
    handleVote,
    handleCancel,
    onPlayerJoined,
    onPlayerLeft,
    onMatchEnded,
    cancelActiveVoteForServerReset,
    getVoteSnapshot,
    getCooldownRemainingMs,
    getHealthSummary,
    destroy
  };
}

module.exports = { createVoteManager };
