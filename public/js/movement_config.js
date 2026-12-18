/**
 * 소설게임 — 이동속도 및 조작감 튜닝 모듈 (Movement & Feel Config)
 *
 * 기존 기본 이속 계수(3.1) 대비 약 1.8배 상향된 경쾌한 이동속도(5.6)와
 * 고속 이동·대시에 최적화된 서브스텝 + 코너 슬라이딩 충돌 보정,
 * 투사체·마물 추격 속도, 걷기 애니메이션 주기를 제공합니다.
 */
(function (global) {
  "use strict";

  const MOVEMENT_CONFIG = {
    // 1. 플레이어 이동속도 및 공용 대쉬 (px / frame @ 60fps)
    player: {
      baseSpeedFactor: 6.2,     // 기준 이동속도 계수 (조금 차분하게 튜닝)
      giraffeMult: 1.42,        // 장기준 기린 변신 배율 (궁 지속/속도 강화)
      berserkMult: 1.38,        // 김하진 광폭화 배율 (궁 지속/속도 강화)
      trailMult: 1.24,          // 서연우 궁극기(분신 & 장애물) 배율
      slowMult: 0.70,           // PvP 둔화 디버프 배율 (30% 둔화)
      rbcCarryMult: 1.15,       // 이혜나 적혈구 포획 이동 배율
      dashSpeed: 11.2,          // 장기준 회피(기본스킬) 초기 속도
      dashDecay: 0.86,          // 장기준 회피 감쇠 계수
      dashDuration: 15,         // 장기준 회피 지속 프레임 (0.25s)
      dashIframeMinTimer: 3,    // dodgeTimer > 3 구간(0.20s) 무적 판정
      universalDashSpeed: 13.4, // 공용 대쉬(Shift) 초기 속도
      universalDashDecay: 0.84, // 공용 대쉬 프레임 감쇠 계수
      universalDashDuration: 14,// 공용 대쉬 지속 프레임 (약 0.23초 순간 돌파)
      universalDashIframeMinTimer: 3, // uDashTimer > 3 구간 무적 판정
      universalDashCdSec: 0.5,  // 일반 캐릭터 공용 대쉬 쿨타임 (초)
      kijunUniversalDashCdSec: 0.5, // 장기준 공용 대쉬 쿨타임 (초)
      inputDeadzone: 0.08,      // 조이스틱 데드존
      collisionRadius: 12       // 기본 충돌 반경 (isSolid 기본값과 동일)
    },

    // 2. 코너 슬라이딩 및 서브스텝 보정 파라미터
    collision: {
      maxSubStepPx: 3.0,        // 고속 이동 시 벽 파고듦/걸림 방지를 위한 최대 서브스텝(px)
      cornerProbePx: 10,        // 모서리 우회 가능 여부를 탐색할 수직 오프셋 거리(px)
      cornerNudgeRatio: 0.65    // 모서리 슬라이딩 시 측면 밀어내기 비율
    },

    // 3. 투사체 속도 (김규아 추적 화살 밸런스 튜닝)
    projectiles: {
      homingSpeed: 8.6,         // 김규아 유도 화살 최고 속도
      homingLaunchSpeed: 8.2,   // 유도 화살 발사 초기 속도
      homingTurnRate: 0.62,     // 유도 화살 선회 가속력 (선회 완화)
      homingAcquireRange: 340,  // 유도 탐색 반경
      homingHitPadding: 10,     // 투사체 판정 여유 반경
      homingDurationFrames: 60  // 1초(60프레임) 추적 후 직선 이동
    },

    // 4. 마물 추격 및 공격 속도 (px / frame)
    monsters: {
      slime: 2.05,              // 변이 슬라임
      wolf: 2.75,               // 촉수 마견
      golem: 1.65,              // 균열 골렘
      boss: 2.3,                // 거대 랍스터 괴수
      slowMult: 0.5,            // 둔화 시 배율
      wanderMult: 0.45,         // 비전투 배회 배율
      atkCdFrames: {
        slime: 105,
        wolf: 90,
        golem: 125,
        boss: 105,
        default: 100
      },
      aggroRange: {
        normal: 340,            // 일반 마물 인식 반경
        boss: 460               // 보스 인식 반경
      },
      knockbackDecay: 0.82
    },

    // 5. 걷기 애니메이션 프레임 주기 (틱 단위, 낮을수록 빠른 발걸음)
    animation: {
      walkFramePeriod: 3,       // 기본 빠른 걷기 주기
      boostedFramePeriod: 2,    // 기린/광폭화/대시 등 가속 상태 걷기 주기
      frameCount: 3,            // 0(왼발), 1(기본), 2(오른발)
      idleFrame: 1
    },

    // 6. 드롭 아이템 자석 흡수 보정 (빠른 이속에서도 놓치지 않도록)
    drops: {
      magnetRadius: 135,        // 자석 흡수 반경
      magnetLerp: 0.28,         // 자석 보간 속도
      pickupRadius: 28          // 획득 반경
    }
  };

  /**
   * 플레이어 현재 상태(캐릭터 스탯 + 버프)에 따른 최종 이동속도(px/frame)를 계산합니다.
   * @param {object} player - game.player 객체
   * @returns {number}
   */
  function getPlayerMoveSpeed(player) {
    const cfg = MOVEMENT_CONFIG.player;
    const baseStat = (player && player.char && player.char.stats && player.char.stats.speed) || 100;
    let speed = (baseStat / 100) * cfg.baseSpeedFactor;
    if (player.giraffeTimer > 0) speed *= cfg.giraffeMult;
    if (player.berserkTimer > 0) speed *= cfg.berserkMult;
    if (player.trailTimer > 0) speed *= cfg.trailMult;
    if (player.slowTimer > 0) speed *= cfg.slowMult;
    if (player.rbcCarryTimer > 0) speed *= cfg.rbcCarryMult;
    return speed;
  }

  /**
   * 마물 kind별 튜닝된 추격 속도를 반환합니다.
   * @param {string} kind - "slime" | "wolf" | "golem" | "boss"
   * @param {number} [fallback=1.9]
   * @returns {number}
   */
  function getMonsterSpeed(kind, fallback = 1.9) {
    const val = MOVEMENT_CONFIG.monsters[kind];
    return typeof val === "number" ? val : fallback;
  }

  /**
   * 마물 kind별 공격 쿨타임(60fps 기준 프레임)을 반환합니다.
   * @param {string} kind
   * @returns {number}
   */
  function getMonsterAtkCd(kind) {
    const tbl = MOVEMENT_CONFIG.monsters.atkCdFrames || {};
    return typeof tbl[kind] === "number" ? tbl[kind] : (tbl.default || 100);
  }

  /**
   * 빠른 이동속도에 맞춘 경쾌한 걷기 애니메이션 스텝(0, 1, 2)을 반환합니다.
   * @param {number} tick - game.tick
   * @param {boolean} moving - 이동 중 여부
   * @param {boolean} [boosted=false] - 기린/광폭화/서연우궁/대시 등 가속 여부
   * @returns {number}
   */
  function getWalkAnimStep(tick, moving, boosted = false) {
    const anim = MOVEMENT_CONFIG.animation;
    if (!moving) return anim.idleFrame;
    const period = boosted ? anim.boostedFramePeriod : anim.walkFramePeriod;
    return Math.floor(tick / period) % anim.frameCount;
  }

  /**
   * 고속 이동 및 대시 시 벽에 부드럽게 미끄러지고 모서리 걸림을 해소하는 이동 함수.
   * - 서브스텝 분할로 고속 이동 시 벽 틈새 파고듦 및 조기 정지 방지
   * - X/Y 축 분리 충돌 처리로 벽면 슬라이딩
   * - 축 이동이 막혔을 때 수직 방향 모서리 여유 공간이 있으면 자연스럽게 우회 슬라이딩
   *
   * @param {{ x: number, y: number }} entity - 이동할 엔티티 (x, y 직접 갱신)
   * @param {number} vx - 이번 프레임 X 이동량
   * @param {number} vy - 이번 프레임 Y 이동량
   * @param {(wx: number, wy: number, rad?: number) => boolean} isSolidFn - 충돌 판정 함수
   * @param {number} [radius=12] - 엔티티 충돌 반경
   * @returns {{ movedX: number, movedY: number, blockedX: boolean, blockedY: boolean }}
   */
  function moveWithSlide(entity, vx, vy, isSolidFn, radius = MOVEMENT_CONFIG.player.collisionRadius) {
    const startX = entity.x;
    const startY = entity.y;
    const dist = Math.hypot(vx, vy);

    if (dist < 1e-6) {
      return { movedX: 0, movedY: 0, blockedX: false, blockedY: false };
    }

    const { maxSubStepPx, cornerProbePx, cornerNudgeRatio } = MOVEMENT_CONFIG.collision;
    const steps = Math.max(1, Math.ceil(dist / maxSubStepPx));
    const stepX = vx / steps;
    const stepY = vy / steps;

    let blockedX = false;
    let blockedY = false;

    for (let s = 0; s < steps; s++) {
      // 1) X축 이동 및 모서리 슬라이딩
      if (Math.abs(stepX) > 1e-6) {
        if (!isSolidFn(entity.x + stepX, entity.y, radius)) {
          entity.x += stepX;
        } else {
          blockedX = true;
          // 수직 이동 입력이 거의 없을 때만 모서리 자동 우회 보정 적용
          if (Math.abs(stepY) < Math.abs(stepX) * 0.5) {
            const nudge = Math.abs(stepX) * cornerNudgeRatio;
            const canUp = !isSolidFn(entity.x + stepX, entity.y - cornerProbePx, radius) &&
                          !isSolidFn(entity.x, entity.y - nudge, radius);
            const canDown = !isSolidFn(entity.x + stepX, entity.y + cornerProbePx, radius) &&
                            !isSolidFn(entity.x, entity.y + nudge, radius);
            if (canUp && !canDown) {
              entity.y -= nudge;
            } else if (canDown && !canUp) {
              entity.y += nudge;
            }
          }
        }
      }

      // 2) Y축 이동 및 모서리 슬라이딩
      if (Math.abs(stepY) > 1e-6) {
        if (!isSolidFn(entity.x, entity.y + stepY, radius)) {
          entity.y += stepY;
        } else {
          blockedY = true;
          if (Math.abs(stepX) < Math.abs(stepY) * 0.5) {
            const nudge = Math.abs(stepY) * cornerNudgeRatio;
            const canLeft = !isSolidFn(entity.x - cornerProbePx, entity.y + stepY, radius) &&
                            !isSolidFn(entity.x - nudge, entity.y, radius);
            const canRight = !isSolidFn(entity.x + cornerProbePx, entity.y + stepY, radius) &&
                             !isSolidFn(entity.x + nudge, entity.y, radius);
            if (canLeft && !canRight) {
              entity.x -= nudge;
            } else if (canRight && !canLeft) {
              entity.x += nudge;
            }
          }
        }
      }
    }

    return {
      movedX: entity.x - startX,
      movedY: entity.y - startY,
      blockedX,
      blockedY
    };
  }

  // 헬퍼 함수도 설정 객체에 바인딩하여 단일 네임스페이스로도 접근 가능
  MOVEMENT_CONFIG.getPlayerMoveSpeed = getPlayerMoveSpeed;
  MOVEMENT_CONFIG.getMonsterSpeed = getMonsterSpeed;
  MOVEMENT_CONFIG.getMonsterAtkCd = getMonsterAtkCd;
  MOVEMENT_CONFIG.getWalkAnimStep = getWalkAnimStep;
  MOVEMENT_CONFIG.moveWithSlide = moveWithSlide;

  global.MOVEMENT_CONFIG = MOVEMENT_CONFIG;
  global.moveWithSlide = moveWithSlide;
  global.getPlayerMoveSpeed = getPlayerMoveSpeed;
  global.getMonsterSpeed = getMonsterSpeed;
  global.getMonsterAtkCd = getMonsterAtkCd;
  global.getWalkAnimStep = getWalkAnimStep;
})(typeof window !== "undefined" ? window : globalThis);
