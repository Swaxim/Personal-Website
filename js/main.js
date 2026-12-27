import { SITE_CONFIG } from "./config.js";
import { initBackgroundAudio } from "./audio.js";
import { initGitHubRepos } from "./github.js";
import { initAlpineScene } from "./scene.js";

const CRT_STORAGE_KEY = "swaxim_crt_enabled_v1";
const UI_STORAGE_KEY = "swaxim_ui_visible_v1";

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Populate HTML content cleanly from js/config.js so personal text stays easy to edit.
 */
function hydrateContent(config) {
  const setText = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text ?? "";
  };

  setText("skills-lead", config.skillsLead);
  setText("contact-lead", config.contactLead);
  setText("footer-copy", config.footerText);

  const bioEl = document.getElementById("about-bio");
  if (bioEl) {
    bioEl.innerHTML = "";
    (config.aboutParagraphs || []).forEach((para) => {
      const p = document.createElement("p");
      p.textContent = para;
      bioEl.appendChild(p);
    });
  }

  const hlEl = document.getElementById("about-highlights");
  if (hlEl) {
    hlEl.innerHTML = "";
    (config.highlights || []).forEach((item) => {
      const li = document.createElement("li");
      li.textContent = item;
      hlEl.appendChild(li);
    });
  }

  const skillsEl = document.getElementById("skills-groups");
  if (skillsEl) {
    skillsEl.innerHTML = "";
    (config.skillGroups || []).forEach((group) => {
      const wrap = document.createElement("div");
      const title = document.createElement("p");
      title.className = "skill-group-title";
      title.textContent = group.title;
      const chips = document.createElement("div");
      chips.className = "skill-chips";
      (group.items || []).forEach((skill) => {
        const span = document.createElement("span");
        span.className = "skill-chip";
        span.textContent = skill;
        chips.appendChild(span);
      });
      wrap.append(title, chips);
      skillsEl.appendChild(wrap);
    });
  }

  const contactEl = document.getElementById("contact-links");
  if (contactEl) {
    contactEl.innerHTML = "";
    (config.contacts || []).forEach((c) => {
      const el = document.createElement(c.href ? "a" : "div");
      el.className = "contact-item";
      if (c.href) {
        el.href = c.href;
        if (c.external) {
          el.target = "_blank";
          el.rel = "noopener noreferrer";
        }
      }

      const left = document.createElement("div");
      left.className = "contact-item-left";
      const label = document.createElement("span");
      label.className = "contact-label";
      label.textContent = c.label;
      const value = document.createElement("span");
      value.className = "contact-value";
      value.textContent = c.value;
      left.append(label, value);

      if (c.note) {
        const note = document.createElement("span");
        note.className = "contact-note";
        note.textContent = c.note;
        left.appendChild(note);
      }

      const arrow = document.createElement("span");
      arrow.className = "contact-arrow";
      arrow.textContent = c.href ? "↗" : "✎";

      el.append(left, arrow);
      contactEl.appendChild(el);
    });
  }
}

/**
 * Smooth trapezoidal visibility curve for scroll-driven HUD chapters.
 */
function chapterVisibility(p, ch) {
  if (!ch.sectionId) return 0;
  const fadeIn = smoothstep(ch.fadeInStart, ch.holdStart, p);
  const fadeOut = ch.holdEnd >= 1.0 ? 1.0 : 1.0 - smoothstep(ch.holdEnd, ch.fadeOutEnd, p);
  return fadeIn * fadeOut;
}

function getMaxScroll() {
  return Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
}

function scrollToProgress(targetP) {
  const top = clamp01(targetP) * getMaxScroll();
  window.scrollTo({ top, behavior: "smooth" });
}

function bootstrap() {
  hydrateContent(SITE_CONFIG);
  initGitHubRepos(SITE_CONFIG);
  const audioHandle = initBackgroundAudio(SITE_CONFIG.music);

  const stageEl = document.getElementById("scene-stage");
  const loadingScreen = document.getElementById("loading-screen");
  const loadingStatus = document.getElementById("loading-status");
  const canvas = document.getElementById("webgl-canvas");
  const scrollCue = document.getElementById("scroll-cue");
  const uiToggleBtn = document.getElementById("ui-toggle");
  const uiToggleLabel = document.getElementById("ui-toggle-label");
  const crtToggleBtn = document.getElementById("crt-toggle");
  const crtToggleLabel = document.getElementById("crt-toggle-label");
  const railList = document.getElementById("chapter-rail-list");

  // Build clickable vertical chapter rail (includes "View" at 0% to jump back to pure vista)
  const railButtons = [];
  if (railList) {
    SITE_CONFIG.chapters.forEach((ch) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rail-btn";
      btn.dataset.chapter = ch.id;
      btn.setAttribute("aria-label", `Jump to ${ch.label}`);
      btn.innerHTML = `<span class="rail-label">${ch.label}</span><span class="rail-dot" aria-hidden="true"></span>`;
      btn.addEventListener("click", () => scrollToProgress(ch.target));
      li.appendChild(btn);
      railList.appendChild(li);
      railButtons.push({ ch, btn });
    });
  }

  // Shortcut buttons
  document.getElementById("back-to-shore-btn")?.addEventListener("click", () => scrollToProgress(0));

  // UI visibility toggle state (lets users enjoy the full 3D scene without pop-up HUD cards!)
  let uiVisible = true;
  try {
    const storedUi = localStorage.getItem(UI_STORAGE_KEY);
    if (storedUi === "0") uiVisible = false;
  } catch {
    // Ignore storage issues
  }

  const applyUiState = () => {
    document.body.classList.toggle("ui-hidden", !uiVisible);
    uiToggleBtn?.setAttribute("aria-pressed", String(uiVisible));
    if (uiToggleLabel) uiToggleLabel.textContent = uiVisible ? "UI: ON" : "UI: OFF";
  };
  applyUiState();

  const toggleUi = () => {
    uiVisible = !uiVisible;
    try {
      localStorage.setItem(UI_STORAGE_KEY, uiVisible ? "1" : "0");
    } catch {
      // Ignore storage issues
    }
    applyUiState();
  };

  uiToggleBtn?.addEventListener("click", toggleUi);

  window.addEventListener("keydown", (e) => {
    const tag = e.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "h" || e.key === "H") toggleUi();
  });

  // CRT toggle state persisted locally
  let crtEnabled = true;
  try {
    const stored = localStorage.getItem(CRT_STORAGE_KEY);
    if (stored === "0") crtEnabled = false;
  } catch {
    // Ignore storage issues
  }

  let sceneHandle = null;

  const applyCrtState = () => {
    document.body.classList.toggle("crt-on", crtEnabled);
    document.body.classList.toggle("crt-off", !crtEnabled);
    crtToggleBtn?.setAttribute("aria-pressed", String(crtEnabled));
    if (crtToggleLabel) crtToggleLabel.textContent = crtEnabled ? "CRT: ON" : "CRT: OFF";
    sceneHandle?.setCrtEnabled(crtEnabled);
  };
  applyCrtState();

  crtToggleBtn?.addEventListener("click", () => {
    crtEnabled = !crtEnabled;
    try {
      localStorage.setItem(CRT_STORAGE_KEY, crtEnabled ? "1" : "0");
    } catch {
      // Ignore storage issues
    }
    applyCrtState();
  });

  // Cache section DOM references
  const sectionNodes = SITE_CONFIG.chapters
    .filter((c) => c.sectionId)
    .map((ch) => ({ ch, el: document.getElementById(ch.sectionId) }))
    .filter((entry) => Boolean(entry.el));

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Damped scroll timeline loop
  let targetProgress = clamp01(window.scrollY / getMaxScroll());
  let smoothProgress = targetProgress;
  let lastFrame = performance.now();

  const updateHud = (p) => {
    const isPureVista = p < SITE_CONFIG.timeline.pureViewEnd;
    document.body.classList.toggle("vista-pure", isPureVista);
    scrollCue?.classList.toggle("hidden", !isPureVista);

    // Animate each HUD section card smoothly in and out
    for (let i = 0; i < sectionNodes.length; i++) {
      const { ch, el } = sectionNodes[i];
      const vis = chapterVisibility(p, ch);
      const beforeHold = p < ch.holdStart;
      const offsetDir = beforeHold ? 22 : -18;
      const yShift = (1 - vis) * offsetDir;

      el.style.opacity = vis.toFixed(3);
      el.style.transform = `translate3d(0, ${yShift.toFixed(1)}px, 0)`;
      el.style.visibility = vis > 0.01 ? "visible" : "hidden";
      el.classList.toggle("is-interactive", vis > 0.35);
    }

    // Highlight closest active dot on the vertical chapter rail
    let activeIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < railButtons.length; i++) {
      const d = Math.abs(p - railButtons[i].ch.target);
      if (d < bestDist) {
        bestDist = d;
        activeIdx = i;
      }
    }
    for (let i = 0; i < railButtons.length; i++) {
      railButtons[i].btn.classList.toggle("active", i === activeIdx);
    }
  };

  window.addEventListener(
    "scroll",
    () => {
      targetProgress = clamp01(window.scrollY / getMaxScroll());
    },
    { passive: true }
  );

  const tick = (now) => {
    const dt = Math.min((now - lastFrame) / 1000, 0.05);
    lastFrame = now;

    // Brisk responsive exponential damping so scrolling feels quick, smooth, and natural
    const ease = reducedMotion ? 1.0 : 1 - Math.exp(-dt * 11.0);
    smoothProgress += (targetProgress - smoothProgress) * ease;
    if (Math.abs(targetProgress - smoothProgress) < 0.0002) smoothProgress = targetProgress;

    sceneHandle?.setProgress(smoothProgress);
    audioHandle?.setProgress(smoothProgress);
    updateHud(smoothProgress);
    requestAnimationFrame(tick);
  };

  updateHud(smoothProgress);
  requestAnimationFrame(tick);

  const rootStyle = document.documentElement.style;
  let lastHudTintBucket = -1;

  const syncHudAtmosphereTint = (atm) => {
    // Quantize to ~60 smooth steps so DOM CSS variables update lightly without style thrash
    const bucket = Math.round((atm.progress ?? 0) * 60);
    if (bucket === lastHudTintBucket) return;
    lastHudTintBucket = bucket;
    const t = bucket / 60;

    // Cool frosted lavender-ice at twilight dusk -> warm frosted pearl-peach at vibrant sunrise
    const r = Math.round(241 + (254 - 241) * t);
    const g = Math.round(240 + (247 - 240) * t);
    const b = Math.round(251 + (241 - 251) * t);
    const br = Math.round(252 + (255 - 252) * t);
    const bg = Math.round(250 + (246 - 250) * t);
    const bb = Math.round(255 + (238 - 255) * t);
    rootStyle.setProperty("--glass-bg", `rgba(${r}, ${g}, ${b}, 0.78)`);
    rootStyle.setProperty("--glass-bg-strong", `rgba(${Math.min(255, r + 4)}, ${Math.min(255, g + 4)}, ${Math.min(255, b + 3)}, 0.92)`);
    rootStyle.setProperty("--glass-border", `rgba(${br}, ${bg}, ${bb}, 0.86)`);
  };

  // Initialize Three.js WebGL world (minimalistic loading screen fades out once first frame renders)
  if (canvas) {
    initAlpineScene(canvas, SITE_CONFIG.timeline, {
      onReady: () => {
        stageEl?.classList.add("webgl-ready");
        loadingScreen?.classList.add("is-ready");
        loadingScreen?.classList.remove("is-error");
      },
      onAtmosphere: syncHudAtmosphereTint,
      onError: (err) => {
        stageEl?.classList.remove("webgl-ready");
        loadingScreen?.classList.remove("is-ready");
        loadingScreen?.classList.add("is-error");
        if (loadingStatus) loadingStatus.textContent = "3D SCENE UNAVAILABLE";
        console.warn("3D scene unavailable:", err);
      }
    }).then((handle) => {
      sceneHandle = handle;
      if (sceneHandle) {
        sceneHandle.setCrtEnabled(crtEnabled);
        sceneHandle.setProgress(smoothProgress);
      }
    });
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
} else {
  bootstrap();
}
