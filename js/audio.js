/**
 * Background ambient music player + live Web Audio FFT visualizer.
 * - Plays all configured MP3 tracks from ./assets/ sequentially in a continuous loop
 * - Attempts immediate autoplay on load and seamlessly unlocks on the first user gesture if blocked by browser policy
 * - Supports play/pause, next track, mute/unmute, and persistent volume slider (desktop + iOS Safari via GainNode)
 */

const VOLUME_STORAGE_KEY = "swaxim_audio_volume_v1";
const MUTED_STORAGE_KEY = "swaxim_audio_muted_v1";
const AUTOPLAY_STORAGE_KEY = "swaxim_audio_autoplay_v1";

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

export function initBackgroundAudio(musicConfig) {
  const tracks = musicConfig?.tracks || [];
  const root = document.getElementById("audio-player");
  if (!root || !tracks.length) return null;

  const playBtn = document.getElementById("audio-play-btn");
  const nextBtn = document.getElementById("audio-next-btn");
  const muteBtn = document.getElementById("audio-mute-btn");
  const authorEl = document.getElementById("audio-author");
  const titleEl = document.getElementById("audio-title");
  const volumeSlider = document.getElementById("audio-volume");
  const vizCanvas = document.getElementById("audio-visualizer");
  const vizCtx = vizCanvas?.getContext("2d") || null;

  // Restore saved volume & mute state
  let volume = typeof musicConfig.defaultVolume === "number" ? clamp01(musicConfig.defaultVolume) : 0.45;
  let muted = false;
  let lastNonZeroVolume = volume || 0.45;

  try {
    const savedVol = parseFloat(localStorage.getItem(VOLUME_STORAGE_KEY));
    if (Number.isFinite(savedVol)) {
      volume = clamp01(savedVol);
      if (volume > 0.01) lastNonZeroVolume = volume;
    }
    if (localStorage.getItem(MUTED_STORAGE_KEY) === "1") {
      muted = true;
    }
  } catch {
    // Ignore storage issues
  }

  let currentIndex = 0;
  let isPlaying = false;
  let userPaused = false;
  let pausedByBackground = false;
  let awaitingGesture = false;
  let browserAutoplayMuted = false;
  let playInFlight = false;
  const isTouchMobile = window.matchMedia("(pointer: coarse)").matches;

  try {
    if (localStorage.getItem(AUTOPLAY_STORAGE_KEY) === "0") {
      userPaused = true;
    }
  } catch {
    // Ignore storage issues
  }

  const persistAutoplayPref = (enabled) => {
    try {
      localStorage.setItem(AUTOPLAY_STORAGE_KEY, enabled ? "1" : "0");
    } catch {
      // Ignore storage issues
    }
  };

  // HTMLAudioElement driving the continuous playlist
  const audio = new Audio();
  audio.preload = isTouchMobile ? "metadata" : "auto";
  if (window.location.protocol !== "file:") {
    audio.crossOrigin = "anonymous";
  }
  audio.playsInline = true;

  // Web Audio API graph (lazily initialized so browsers never log AudioContext-before-gesture warnings)
  let audioCtx = null;
  let analyser = null;
  let gainNode = null;
  let sfxMasterGain = null;
  let freqBins = null;
  let graphConnected = false;

  let currentProgress = 0;
  let inBellZone = false;
  let lastBellAt = -999;

  const effectiveVolume = () => (muted || browserAutoplayMuted ? 0 : volume);

  const applyGain = () => {
    const eff = effectiveVolume();
    audio.muted = muted || browserAutoplayMuted;
    if (gainNode && audioCtx) {
      audio.volume = 1.0;
      try {
        gainNode.gain.setTargetAtTime(eff, audioCtx.currentTime, 0.025);
        if (sfxMasterGain) {
          sfxMasterGain.gain.setTargetAtTime(isPlaying ? eff : 0, audioCtx.currentTime, 0.08);
        }
      } catch {
        gainNode.gain.value = eff;
        if (sfxMasterGain) sfxMasterGain.gain.value = isPlaying ? eff : 0;
      }
    } else {
      audio.volume = eff;
    }
  };

  /**
   * Synthesize a single warm, distant bronze cathedral bell toll with a soft mountain-valley echo.
   */
  const playDistantBell = () => {
    if (!audioCtx || !sfxMasterGain || audioCtx.state !== "running") return;
    if (!isPlaying || effectiveVolume() <= 0.001) return;

    const triggerStrike = (delaySec, levelScale, filterHz) => {
      const t0 = audioCtx.currentTime + delaySec;
      const bellFilter = audioCtx.createBiquadFilter();
      bellFilter.type = "lowpass";
      bellFilter.frequency.setValueAtTime(filterHz, t0);
      bellFilter.connect(sfxMasterGain);

      // Authentic warm bronze bell harmonic partials (hum, prime, minor-3rd tierce, fifth, nominal)
      const partials = [
        { freq: 196.0, amp: 0.105, decay: 4.9 },
        { freq: 392.0, amp: 0.082, decay: 3.6 },
        { freq: 466.2, amp: 0.042, decay: 2.7 },
        { freq: 587.3, amp: 0.036, decay: 2.3 },
        { freq: 784.0, amp: 0.026, decay: 1.8 }
      ];

      partials.forEach((p) => {
        const osc = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(p.freq, t0);

        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(p.amp * levelScale, t0 + 0.038);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + p.decay);

        osc.connect(g);
        g.connect(bellFilter);
        osc.start(t0);
        osc.stop(t0 + p.decay + 0.06);
      });
    };

    // Main distant toll across the lake + faint delayed valley echo off the snow mountains
    triggerStrike(0.0, 1.0, 1450);
    triggerStrike(0.36, 0.28, 860);
  };

  const ensureAudioGraph = () => {
    if (graphConnected) return true;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return false;
    try {
      audioCtx = new Ctx();
      const source = audioCtx.createMediaElementSource(audio);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;
      gainNode = audioCtx.createGain();
      gainNode.gain.value = effectiveVolume();

      // Route source -> analyser -> gain -> speakers so visualizer stays lively even at low ambient volume
      source.connect(analyser);
      analyser.connect(gainNode);
      gainNode.connect(audioCtx.destination);

      // Subtle procedural bell SFX bus (scaled cleanly by the exact same volume bar & mute/pause controls)
      sfxMasterGain = audioCtx.createGain();
      sfxMasterGain.gain.value = isPlaying ? effectiveVolume() : 0;
      sfxMasterGain.connect(audioCtx.destination);

      freqBins = new Uint8Array(analyser.frequencyBinCount);
      graphConnected = true;
      audio.volume = 1.0;
      return true;
    } catch {
      return false;
    }
  };

  const syncVolumeUI = () => {
    const eff = effectiveVolume();
    const pct = Math.round(eff * 100);
    if (volumeSlider) {
      volumeSlider.value = String(pct);
      volumeSlider.style.setProperty("--vol-pct", `${pct}%`);
      volumeSlider.setAttribute("aria-valuetext", `${pct}%`);
    }
    root.classList.toggle("is-muted", eff <= 0.001);
    if (muteBtn) {
      muteBtn.setAttribute("aria-pressed", String(eff <= 0.001));
      muteBtn.setAttribute("aria-label", eff <= 0.001 ? "Unmute background music" : "Mute background music");
      muteBtn.title = eff <= 0.001 ? "Unmute" : "Mute";
    }
  };

  const syncPlayUI = () => {
    root.classList.toggle("is-playing", isPlaying);
    root.classList.toggle("is-awaiting-gesture", awaitingGesture && !isPlaying);
    if (playBtn) {
      playBtn.setAttribute("aria-pressed", String(isPlaying));
      playBtn.setAttribute("aria-label", isPlaying ? "Pause background music" : "Play background music");
      playBtn.title = isPlaying
        ? "Pause music"
        : awaitingGesture
          ? "Click anywhere or press play to start music"
          : "Play music";
    }
  };

  const loadTrack = (idx) => {
    currentIndex = ((idx % tracks.length) + tracks.length) % tracks.length;
    const track = tracks[currentIndex];
    audio.src = `assets/${encodeURIComponent(track.file)}`;
    if (authorEl) authorEl.textContent = track.author;
    if (titleEl) titleEl.textContent = track.title;
    root.setAttribute("aria-label", `Background music: ${track.author} — ${track.title}`);
  };

  const attemptPlay = async ({ fromUserGesture = false } = {}) => {
    if (playInFlight) return false;
    playInFlight = true;
    try {
      if (fromUserGesture) {
        browserAutoplayMuted = false;
        ensureAudioGraph();
      }
      if (audioCtx && audioCtx.state === "suspended") {
        try {
          await audioCtx.resume();
        } catch {
          // Ignore resume failure prior to gesture
        }
      }
      applyGain();
      await audio.play();
      isPlaying = true;
      awaitingGesture = browserAutoplayMuted;
      userPaused = false;
      syncPlayUI();
      syncVolumeUI();
      return true;
    } catch {
      // On desktop only, if unmuted autoplay is blocked, start muted so first click unmutes immediately.
      // On mobile/touch devices, wait cleanly for the first tap instead of muted-play (avoids iOS/Android spurious ended loops).
      if (!fromUserGesture && !userPaused && !isTouchMobile) {
        try {
          browserAutoplayMuted = true;
          audio.muted = true;
          await audio.play();
          isPlaying = true;
          awaitingGesture = true;
          syncPlayUI();
          syncVolumeUI();
          return false;
        } catch {
          browserAutoplayMuted = false;
        }
      }
      isPlaying = false;
      awaitingGesture = !userPaused;
      syncPlayUI();
      return false;
    } finally {
      playInFlight = false;
    }
  };

  // Unlock full unmuted audio & live FFT visualizer automatically on the very first user gesture
  const gestureEvents = ["pointerdown", "touchend", "keydown"];
  const handleFirstGesture = async (e) => {
    // Let play/next/mute buttons handle their own click cleanly without double-toggling
    if (e?.target && (playBtn?.contains(e.target) || nextBtn?.contains(e.target) || muteBtn?.contains(e.target))) {
      return;
    }
    if (userPaused) {
      detachGestureUnlock();
      return;
    }
    if (playInFlight) return;
    if (isPlaying && !browserAutoplayMuted) {
      if (!graphConnected) {
        ensureAudioGraph();
        if (audioCtx && audioCtx.state === "suspended") {
          try {
            await audioCtx.resume();
          } catch {
            // Keep playing natively
          }
        }
        applyGain();
      }
      detachGestureUnlock();
      return;
    }
    const ok = await attemptPlay({ fromUserGesture: true });
    if (ok) detachGestureUnlock();
  };

  const detachGestureUnlock = () => {
    gestureEvents.forEach((ev) => window.removeEventListener(ev, handleFirstGesture, true));
  };

  gestureEvents.forEach((ev) => window.addEventListener(ev, handleFirstGesture, { capture: true, passive: true }));

  // Retry immediate unmuted autoplay once metadata/audio buffer is ready on desktop
  if (!isTouchMobile) {
    audio.addEventListener("canplay", () => {
      if (!isPlaying && !userPaused) {
        attemptPlay({ fromUserGesture: false });
      }
    }, { once: true });
  }

  // Advance seamlessly to next track ONLY when the current song genuinely finished playing
  // (prevents mobile browsers from rapidly ping-ponging tracks on spurious 0-second ended events!)
  audio.addEventListener("ended", () => {
    const validEnd = Number.isFinite(audio.duration) && audio.duration > 2.0 && audio.currentTime >= audio.duration - 1.5;
    if (!validEnd) return;
    loadTrack(currentIndex + 1);
    if (!userPaused) {
      attemptPlay({ fromUserGesture: graphConnected });
    }
  });

  audio.addEventListener("play", () => {
    isPlaying = true;
    awaitingGesture = browserAutoplayMuted;
    applyGain();
    syncPlayUI();
  });

  audio.addEventListener("pause", () => {
    if (!audio.ended) {
      isPlaying = false;
      applyGain();
      syncPlayUI();
    }
  });

  playBtn?.addEventListener("click", async (e) => {
    e.stopPropagation();
    detachGestureUnlock();
    if (isPlaying && !browserAutoplayMuted) {
      userPaused = true;
      awaitingGesture = false;
      persistAutoplayPref(false);
      audio.pause();
      isPlaying = false;
      syncPlayUI();
    } else {
      userPaused = false;
      persistAutoplayPref(true);
      await attemptPlay({ fromUserGesture: true });
    }
  });

  nextBtn?.addEventListener("click", async (e) => {
    e.stopPropagation();
    detachGestureUnlock();
    loadTrack(currentIndex + 1);
    userPaused = false;
    persistAutoplayPref(true);
    await attemptPlay({ fromUserGesture: true });
  });

  muteBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (browserAutoplayMuted) {
      browserAutoplayMuted = false;
      muted = false;
      if (volume <= 0.01) volume = lastNonZeroVolume || 0.45;
      detachGestureUnlock();
      attemptPlay({ fromUserGesture: true });
      return;
    }
    if (effectiveVolume() <= 0.001) {
      muted = false;
      if (volume <= 0.01) volume = lastNonZeroVolume || 0.45;
    } else {
      lastNonZeroVolume = volume;
      muted = true;
    }
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(volume));
      localStorage.setItem(MUTED_STORAGE_KEY, muted ? "1" : "0");
    } catch {
      // Ignore
    }
    applyGain();
    syncVolumeUI();
  });

  volumeSlider?.addEventListener("input", (e) => {
    e.stopPropagation();
    const raw = parseFloat(volumeSlider.value);
    volume = clamp01(Number.isFinite(raw) ? raw / 100 : 0.45);
    if (volume > 0.01) {
      lastNonZeroVolume = volume;
      muted = false;
      if (browserAutoplayMuted) {
        browserAutoplayMuted = false;
        detachGestureUnlock();
        attemptPlay({ fromUserGesture: true });
      }
    } else {
      muted = true;
    }
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(volume));
      localStorage.setItem(MUTED_STORAGE_KEY, muted ? "1" : "0");
    } catch {
      // Ignore
    }
    applyGain();
    syncVolumeUI();
  });

  // ---- Real-Time Canvas Audio Visualizer (smooth rounded equalizer bars matching site teal/gold theme) ----
  const BAR_COUNT = 12;
  const smoothLevels = new Float32Array(BAR_COUNT);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const resizeVisualizer = () => {
    if (!vizCanvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = vizCanvas.getBoundingClientRect();
    const cssW = Math.max(44, Math.round(rect.width || 48));
    const cssH = Math.max(16, Math.round(rect.height || 18));
    if (vizCanvas.width !== Math.round(cssW * dpr) || vizCanvas.height !== Math.round(cssH * dpr)) {
      vizCanvas.width = Math.round(cssW * dpr);
      vizCanvas.height = Math.round(cssH * dpr);
    }
  };
  resizeVisualizer();
  window.addEventListener("resize", resizeVisualizer, { passive: true });

  let lastVizTime = performance.now();
  const drawVisualizer = (now) => {
    requestAnimationFrame(drawVisualizer);
    if (!vizCanvas || !vizCtx || document.hidden) return;

    const dt = Math.min((now - lastVizTime) / 1000, 0.05);
    lastVizTime = now;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = vizCanvas.width / dpr;
    const h = vizCanvas.height / dpr;
    vizCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    vizCtx.clearRect(0, 0, w, h);

    const effVol = effectiveVolume();
    const active = isPlaying && effVol > 0.001;
    let hasLiveFft = false;

    if (active && analyser && freqBins && audioCtx && audioCtx.state === "running") {
      analyser.getByteFrequencyData(freqBins);
      let energySum = 0;
      for (let k = 0; k < 28; k++) energySum += freqBins[k];
      hasLiveFft = energySum > 8;
    }

    const volScale = active ? (0.38 + 0.62 * Math.sqrt(effVol)) : 0;
    const gap = 2.0;
    const barW = Math.max(1.8, (w - gap * (BAR_COUNT - 1)) / BAR_COUNT);
    const tSec = now * 0.001;

    for (let i = 0; i < BAR_COUNT; i++) {
      let target = 0.14;
      if (active) {
        if (hasLiveFft) {
          // Spread across warm piano/ambient low-to-upper-mid frequency bins (bins 1..30)
          const binIdx = Math.min(freqBins.length - 1, 1 + Math.floor(Math.pow(i / (BAR_COUNT - 1), 1.35) * 26));
          const b0 = freqBins[binIdx] || 0;
          const b1 = freqBins[Math.min(freqBins.length - 1, binIdx + 1)] || b0;
          const norm = ((b0 * 0.65 + b1 * 0.35) / 255);
          target = Math.max(0.16, Math.min(1.0, Math.pow(norm, 0.85) * 1.18 * volScale));
        } else if (!reducedMotion) {
          // Gentle organic ambient motion while audio plays prior to Web Audio FFT attach
          const wave =
            0.5 +
            0.28 * Math.sin(tSec * 2.6 + i * 0.72) +
            0.22 * Math.cos(tSec * 4.1 - i * 1.15);
          target = Math.max(0.16, Math.min(0.95, wave * 0.78 * volScale));
        } else {
          target = 0.45 * volScale;
        }
      }

      const rate = target > smoothLevels[i] ? 16.0 : 8.5;
      smoothLevels[i] += (target - smoothLevels[i]) * (1 - Math.exp(-dt * rate));

      const barH = Math.max(2.5, smoothLevels[i] * (h - 2));
      const x = i * (barW + gap);
      const y = (h - barH) * 0.5;
      const r = barW * 0.5;

      // Blend smoothly from site accent-teal (#246f82) to warm sunrise accent-gold (#bc7b3b) on louder peaks
      const peak = clamp01((smoothLevels[i] - 0.35) / 0.65);
      const cr = Math.round(36 + (188 - 36) * peak);
      const cg = Math.round(111 + (123 - 111) * peak);
      const cb = Math.round(130 + (59 - 130) * peak);
      vizCtx.fillStyle = active ? `rgba(${cr}, ${cg}, ${cb}, 0.92)` : "rgba(58, 89, 102, 0.36)";

      vizCtx.beginPath();
      if (typeof vizCtx.roundRect === "function") {
        vizCtx.roundRect(x, y, barW, barH, r);
      } else {
        vizCtx.rect(x, y, barW, barH);
      }
      vizCtx.fill();
    }
  };
  requestAnimationFrame(drawVisualizer);

  // Stop music & Web Audio immediately when the tab/browser is backgrounded or closed on mobile (iOS Safari / Android)
  const suspendForBackground = ({ closing = false } = {}) => {
    if (isPlaying && !userPaused) {
      pausedByBackground = !closing;
    }
    try {
      audio.pause();
    } catch {
      // Ignore
    }
    if (audioCtx && audioCtx.state === "running") {
      audioCtx.suspend().catch(() => {});
    }
    if (closing) {
      isPlaying = false;
      applyGain();
    }
  };

  const resumeFromBackground = () => {
    if (!pausedByBackground || userPaused) return;
    pausedByBackground = false;
    attemptPlay({ fromUserGesture: graphConnected });
  };

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      suspendForBackground({ closing: false });
    } else {
      resumeFromBackground();
    }
  });

  window.addEventListener("pagehide", (e) => {
    suspendForBackground({ closing: !e.persisted });
  });

  document.addEventListener("freeze", () => {
    suspendForBackground({ closing: false });
  });

  window.addEventListener("beforeunload", () => {
    suspendForBackground({ closing: true });
  });

  // Load first track, sync UI, and start background music immediately on desktop (on mobile, wait cleanly for first tap)
  loadTrack(0);
  syncVolumeUI();
  syncPlayUI();
  if (!userPaused) {
    if (!isTouchMobile) {
      attemptPlay({ fromUserGesture: false });
    } else {
      awaitingGesture = true;
      syncPlayUI();
    }
  } else {
    detachGestureUnlock();
  }

  const setProgress = (p) => {
    currentProgress = clamp01(p);

    // Trigger one soft distant cathedral bell chime when gliding past the 4x Bell Tower Island (with hysteresis + 14s cooldown)
    if (currentProgress >= 0.49 && currentProgress <= 0.64) {
      if (!inBellZone) {
        inBellZone = true;
        const nowSec = performance.now() * 0.001;
        if (nowSec - lastBellAt > 14.0) {
          lastBellAt = nowSec;
          playDistantBell();
        }
      }
    } else if (currentProgress < 0.42 || currentProgress > 0.70) {
      inBellZone = false;
    }
  };

  return {
    setProgress,
    play: () => attemptPlay({ fromUserGesture: true }),
    pause: () => {
      userPaused = true;
      persistAutoplayPref(false);
      audio.pause();
    },
    next: () => {
      loadTrack(currentIndex + 1);
      return attemptPlay({ fromUserGesture: true });
    }
  };
}
