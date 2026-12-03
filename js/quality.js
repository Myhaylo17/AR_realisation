/* Адаптивне керування якістю WebGL та рухом:
   авто-детекція стартового профілю (high / balanced / lite) за параметрами пристрою
   та ковзне вікно FPS (2 с) із гістерезисом без «мигання» ефектів. */
window.Quality = (() => {
  "use strict";
  const TIERS = ["lite", "balanced", "high"];
  const STORE_MODE = "karpaty_quality_mode";
  const STORE_RM = "karpaty_reduced_motion";

  const q = new URLSearchParams(location.search);
  const mediaRM = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };

  function readStore(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }
  function writeStore(key, val) {
    try { localStorage.setItem(key, val); } catch (_) {}
  }

  function detectHardwareTier() {
    if (q.get("lite") === "1") return "lite";
    const qp = q.get("quality");
    if (TIERS.includes(qp)) return qp;

    const cores = navigator.hardwareConcurrency || 4;
    const mem = navigator.deviceMemory || 4;
    const ua = navigator.userAgent || "";
    const isMobile = /Android|iPhone|iPad|iPod/i.test(ua);

    if (cores <= 4 && mem <= 3) return "lite";
    if (mem <= 2) return "lite";
    if (isMobile) {
      if (cores >= 8 && mem >= 6) return "high";
      return "balanced";
    }
    return cores >= 6 ? "high" : "balanced";
  }

  const hwTier = detectHardwareTier();
  let mode = (() => {
    if (q.get("lite") === "1") return "lite";
    if (q.get("lite") === "0") return "high";
    const qp = q.get("quality");
    if (TIERS.includes(qp) || qp === "auto") return qp;
    const saved = readStore(STORE_MODE);
    if (saved === "auto" || TIERS.includes(saved)) return saved;
    return "auto";
  })();

  let tier = mode === "auto" ? hwTier : mode;

  let rmPref = readStore(STORE_RM);
  let reducedMotion = rmPref === "1" ? true : rmPref === "0" ? false : !!mediaRM.matches;

  const listeners = new Set();
  const rmListeners = new Set();

  // Ковзне вікно FPS (перевірка кожні 2 с з гістерезисом і кулдауном)
  let winMs = 0, winFrames = 0, currentFps = 60;
  let lowStreak = 0, highStreak = 0, lastSwitchAt = 0, warmupMs = 0;

  function dprForTier(t) {
    const raw = window.devicePixelRatio || 1;
    const cap = t === "lite" ? 1.25 : 1.5;
    return Math.min(raw, cap);
  }

  function applyBodyMotionClass() {
    if (document.body) document.body.classList.toggle("reduced-motion", reducedMotion);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", applyBodyMotionClass, { once: true });
  } else {
    applyBodyMotionClass();
  }

  if (mediaRM.addEventListener) {
    mediaRM.addEventListener("change", e => {
      if (readStore(STORE_RM) === null) setReducedMotion(e.matches, false);
    });
  }

  function notifyTier() {
    listeners.forEach(fn => { try { fn(tier, mode); } catch (_) {} });
  }

  function setTierInternal(next) {
    if (!TIERS.includes(next) || next === tier) return;
    tier = next;
    lowStreak = 0;
    highStreak = 0;
    lastSwitchAt = performance.now();
    notifyTier();
  }

  function setMode(nextMode) {
    if (nextMode !== "auto" && !TIERS.includes(nextMode)) return;
    mode = nextMode;
    writeStore(STORE_MODE, mode);
    const target = mode === "auto" ? hwTier : mode;
    if (target !== tier) {
      tier = target;
      lowStreak = 0;
      highStreak = 0;
      lastSwitchAt = performance.now();
    }
    notifyTier();
  }

  function setReducedMotion(on, persist = true) {
    reducedMotion = !!on;
    if (persist) writeStore(STORE_RM, reducedMotion ? "1" : "0");
    applyBodyMotionClass();
    rmListeners.forEach(fn => { try { fn(reducedMotion); } catch (_) {} });
  }

  function sampleFrame(dtMs, active) {
    if (dtMs <= 0 || dtMs > 250) return currentFps;
    winMs += dtMs;
    winFrames++;
    if (active) warmupMs += dtMs;

    if (winMs >= 2000) {
      currentFps = Math.round((winFrames * 1000) / winMs);
      winMs = 0;
      winFrames = 0;

      if (mode === "auto" && active && !document.hidden && warmupMs > 2500) {
        const now = performance.now();
        if (now - lastSwitchAt > 10000) {
          if (tier === "high") {
            if (currentFps < 28) { setTierInternal("balanced"); }
            else if (currentFps < 42) { if (++lowStreak >= 2) setTierInternal("balanced"); }
            else lowStreak = 0;
          } else if (tier === "balanced") {
            if (currentFps < 25) {
              if (++lowStreak >= 2) setTierInternal("lite");
            } else {
              lowStreak = 0;
              if (hwTier === "high" && currentFps >= 56) {
                if (++highStreak >= 4) setTierInternal("high");
              } else highStreak = 0;
            }
          } else if (tier === "lite") {
            if (hwTier !== "lite" && currentFps >= 55) {
              if (++highStreak >= 4) setTierInternal("balanced");
            } else highStreak = 0;
          }
        }
      }
    }
    return currentFps;
  }

  return {
    get tier() { return tier; },
    get mode() { return mode; },
    get hwTier() { return hwTier; },
    get fps() { return currentFps; },
    get reducedMotion() { return reducedMotion; },
    get dpr() { return dprForTier(tier); },
    get antialias() { return (window.devicePixelRatio || 1) < 2; },
    setMode,
    setReducedMotion,
    sampleFrame,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    onMotionChange(fn) { rmListeners.add(fn); return () => rmListeners.delete(fn); }
  };
})();
