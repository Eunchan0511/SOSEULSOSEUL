/**
 * 소설게임 — Web Audio API 프로시저럴 사운드 엔진 (SFX_ENGINE)
 * 외부 오디오 파일 없이 즉각적인 타격감·무기음·UI·궁극기 컷인 사운드를 생성합니다.
 */
(function (global) {
  "use strict";

  let ctx = null;
  let masterGain = null;
  let muted = false;
  let noiseBuf = null;
  const lastPlayedAt = Object.create(null);

  function ensureCtx() {
    if (muted) return null;
    if (!ctx) {
      const AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      try {
        ctx = new AC();
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 18;
        comp.ratio.value = 6;
        comp.attack.value = 0.004;
        comp.release.value = 0.14;
        masterGain = ctx.createGain();
        masterGain.gain.value = 0.36;
        comp.connect(masterGain);
        masterGain.connect(ctx.destination);
        ctx._comp = comp;
      } catch (_) {
        return null;
      }
    }
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function unlock() {
    ensureCtx();
  }

  function setMuted(v) {
    muted = !!v;
    if (masterGain && ctx) {
      masterGain.gain.setTargetAtTime(muted ? 0 : 0.36, ctx.currentTime, 0.02);
    }
  }

  function isMuted() {
    return muted;
  }

  function toggleMute() {
    setMuted(!muted);
    return muted;
  }

  function canPlay(tag, minGapMs = 38) {
    const now = performance.now();
    if (lastPlayedAt[tag] && now - lastPlayedAt[tag] < minGapMs) return false;
    lastPlayedAt[tag] = now;
    return true;
  }

  function getNoiseBuffer(ac) {
    if (noiseBuf && noiseBuf.sampleRate === ac.sampleRate) return noiseBuf;
    const len = Math.floor(ac.sampleRate * 0.6);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    noiseBuf = buf;
    return buf;
  }

  function tone(type, f0, f1, dur, vol = 0.25, delay = 0) {
    const ac = ensureCtx();
    if (!ac || muted) return;
    const t0 = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(25, f0), t0);
    if (f1 !== f0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(25, f1), t0 + dur);
    }
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + Math.min(0.012, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(ac._comp);
    osc.start(t0);
    osc.stop(t0 + dur + 0.015);
  }

  function noise(dur, filterType, f0, f1, q = 2.0, vol = 0.22, delay = 0) {
    const ac = ensureCtx();
    if (!ac || muted) return;
    const t0 = ac.currentTime + delay;
    const src = ac.createBufferSource();
    src.buffer = getNoiseBuffer(ac);
    const flt = ac.createBiquadFilter();
    flt.type = filterType;
    flt.frequency.setValueAtTime(Math.max(40, f0), t0);
    if (f1 !== f0) {
      flt.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t0 + dur);
    }
    flt.Q.value = q;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(ac._comp);
    src.start(t0);
    src.stop(t0 + dur + 0.015);
  }

  function playUiHover() {
    if (!canPlay("hover", 55)) return;
    tone("sine", 620, 740, 0.045, 0.08);
  }

  function playUiSelect() {
    if (!canPlay("select", 60)) return;
    tone("triangle", 520, 780, 0.075, 0.16);
    tone("sine", 1040, 1320, 0.06, 0.09, 0.025);
  }

  function playUiEnter() {
    if (!canPlay("enter", 200)) return;
    tone("triangle", 392, 523.25, 0.14, 0.22, 0);
    tone("triangle", 523.25, 783.99, 0.20, 0.24, 0.07);
    tone("sine", 1046.5, 1046.5, 0.28, 0.16, 0.13);
    noise(0.16, "bandpass", 900, 2600, 2.5, 0.12, 0.04);
  }

  function playDash() {
    if (!canPlay("dash", 80)) return;
    noise(0.14, "bandpass", 1800, 520, 2.2, 0.24);
    tone("sine", 420, 170, 0.11, 0.18);
  }

  function playUltCutIn() {
    if (!canPlay("cutin", 220)) return;
    tone("sawtooth", 220, 880, 0.18, 0.16, 0);
    tone("triangle", 587.3, 1174.6, 0.26, 0.22, 0.05);
    tone("sine", 1567.9, 1567.9, 0.34, 0.14, 0.10);
    noise(0.24, "highpass", 1400, 3200, 1.4, 0.16, 0.02);
  }

  function playSkill(charId, isUlt) {
    const tag = `${charId}_${isUlt ? "u" : "b"}`;
    if (!canPlay(tag, 45)) return;

    if (!isUlt) {
      switch (charId) {
        case "choi_yul":
          tone("triangle", 660, 1180, 0.10, 0.16);
          tone("sine", 990, 1480, 0.09, 0.12, 0.03);
          break;
        case "kim_hyunseung":
          tone("sawtooth", 860, 240, 0.15, 0.20);
          noise(0.13, "bandpass", 2400, 700, 2.0, 0.22);
          break;
        case "kim_gyua":
          tone("triangle", 480, 190, 0.09, 0.16);
          noise(0.11, "bandpass", 3000, 1400, 3.2, 0.18, 0.015);
          break;
        case "kim_eunchan":
          tone("sine", 160, 52, 0.17, 0.30);
          noise(0.14, "lowpass", 950, 220, 1.4, 0.26);
          break;
        case "seo_yeonwoo":
          noise(0.10, "bandpass", 4200, 1600, 3.5, 0.22);
          tone("sine", 1450, 620, 0.08, 0.12);
          break;
        case "shin_dongbin":
          noise(0.11, "bandpass", 3600, 1200, 3.0, 0.22);
          tone("sawtooth", 1120, 480, 0.09, 0.12);
          break;
        case "kwon_dokyung":
          noise(0.14, "bandpass", 1100, 420, 2.2, 0.22);
          tone("triangle", 260, 110, 0.14, 0.20);
          tone("sine", 980, 1420, 0.07, 0.10, 0.03);
          break;
        case "jang_kijun":
          noise(0.13, "bandpass", 1600, 640, 2.5, 0.22);
          tone("sine", 540, 920, 0.10, 0.16);
          break;
        case "kim_junhyuk":
          tone("triangle", 240, 75, 0.08, 0.26);
          noise(0.06, "bandpass", 1200, 400, 1.5, 0.18);
          break;
        case "kim_hajin":
          tone("triangle", 320, 95, 0.13, 0.26);
          tone("sine", 980, 620, 0.08, 0.14);
          noise(0.11, "bandpass", 1800, 580, 2.0, 0.20);
          break;
        default:
          tone("triangle", 520, 280, 0.10, 0.16);
      }
      return;
    }

    switch (charId) {
      case "kim_hyunseung":
        tone("sawtooth", 640, 140, 0.34, 0.24);
        tone("sine", 150, 48, 0.36, 0.32);
        noise(0.32, "bandpass", 2200, 420, 1.5, 0.28);
        break;
      case "kim_gyua":
        for (let i = 0; i < 5; i++) {
          tone("triangle", 620 + i * 95, 320 + i * 60, 0.08, 0.14, i * 0.055);
          noise(0.07, "bandpass", 3200, 1800, 3.0, 0.12, i * 0.055);
        }
        break;
      case "kim_eunchan":
        tone("sine", 130, 36, 0.42, 0.38);
        tone("triangle", 95, 40, 0.36, 0.28, 0.04);
        noise(0.38, "lowpass", 650, 120, 1.2, 0.32);
        break;
      case "seo_yeonwoo":
        noise(0.22, "bandpass", 3200, 900, 2.6, 0.22);
        tone("sine", 880, 1520, 0.18, 0.16, 0.02);
        tone("triangle", 1180, 740, 0.20, 0.14, 0.08);
        break;
      case "kwon_dokyung":
        tone("sawtooth", 190, 65, 0.30, 0.24);
        noise(0.32, "bandpass", 1400, 480, 1.8, 0.28);
        tone("sine", 820, 1280, 0.16, 0.14, 0.06);
        break;
      case "jang_kijun":
        tone("sawtooth", 293.66, 587.33, 0.24, 0.18, 0);
        tone("triangle", 440, 880, 0.28, 0.20, 0.06);
        tone("sine", 130, 46, 0.26, 0.28, 0.08);
        break;
      case "kim_junhyuk":
        tone("sine", 523.25, 523.25, 0.28, 0.18, 0);
        tone("sine", 659.25, 659.25, 0.30, 0.18, 0.06);
        tone("sine", 783.99, 783.99, 0.34, 0.18, 0.12);
        tone("sine", 987.77, 1046.5, 0.40, 0.18, 0.18);
        break;
      case "shin_dongbin":
        noise(0.28, "bandpass", 3600, 850, 2.5, 0.26);
        tone("sawtooth", 960, 210, 0.22, 0.18);
        tone("square", 1420, 340, 0.14, 0.10, 0.06);
        break;
      case "kim_hajin":
        tone("sawtooth", 180, 380, 0.28, 0.22);
        tone("sine", 140, 58, 0.30, 0.30);
        noise(0.26, "lowpass", 1400, 400, 1.6, 0.24);
        break;
      default:
        tone("triangle", 440, 880, 0.22, 0.18);
    }
  }

  function playHit(heavy = false) {
    if (!canPlay("hit", 36)) return;
    if (heavy) {
      tone("sine", 180, 62, 0.12, 0.26);
      noise(0.08, "bandpass", 1500, 450, 1.8, 0.20);
    } else {
      tone("triangle", 260, 90, 0.075, 0.18);
      noise(0.05, "highpass", 1800, 900, 1.4, 0.12);
    }
  }

  function playHurt() {
    if (!canPlay("hurt", 120)) return;
    tone("sawtooth", 210, 95, 0.14, 0.22);
    tone("sine", 130, 55, 0.16, 0.26);
  }

  function playKill(isBoss = false) {
    if (!canPlay(isBoss ? "bosskill" : "kill", 50)) return;
    if (isBoss) {
      tone("sine", 160, 40, 0.50, 0.36);
      noise(0.42, "lowpass", 1200, 180, 1.2, 0.30);
      [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
        tone("triangle", f, f * 1.02, 0.28, 0.18, 0.08 + idx * 0.07);
      });
    } else {
      tone("triangle", 480, 760, 0.10, 0.15);
      tone("sine", 760, 1020, 0.12, 0.14, 0.04);
    }
  }

  function playPickup(kind) {
    if (!canPlay("pick", 40)) return;
    if (kind === "heal") {
      tone("sine", 587.3, 880, 0.14, 0.16);
    } else {
      tone("sine", 740, 1108.7, 0.08, 0.12);
    }
  }

  function playLevelUp() {
    if (!canPlay("lvl", 250)) return;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      tone("triangle", f, f, 0.22, 0.20, i * 0.065);
    });
  }

  global.SFX_ENGINE = {
    unlock,
    setMuted,
    isMuted,
    toggleMute,
    playUiHover,
    playUiSelect,
    playUiEnter,
    playDash,
    playUltCutIn,
    playSkill,
    playHit,
    playHurt,
    playKill,
    playPickup,
    playLevelUp
  };
})(typeof window !== "undefined" ? window : globalThis);
