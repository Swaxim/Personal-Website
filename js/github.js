const CACHE_KEY_PREFIX = "portfolio_repos_cache_v1_";
const PROFILE_KEY_PREFIX = "portfolio_profile_cache_v1_";

const LANG_COLORS = {
  JavaScript: "#d4b234",
  TypeScript: "#3178c6",
  HTML: "#d45a35",
  CSS: "#5d4da8",
  Python: "#3572a5",
  Java: "#b07219",
  C: "#555555",
  "C++": "#d94f78",
  "C#": "#178600",
  Go: "#00add8",
  Rust: "#c4714c",
  Vue: "#41b883",
  Shell: "#5c9e47",
  GLSL: "#3c8fa8",
  Other: "#58808f"
};

function formatRelativeDate(isoDate) {
  if (!isoDate) return "";
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "";
  const diffDays = Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return "Updated today";
  if (diffDays === 1) return "Updated yesterday";
  if (diffDays < 30) return `Updated ${diffDays}d ago`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return `Updated ${diffMonths}mo ago`;
  const diffYears = Math.floor(diffMonths / 12);
  return `Updated ${diffYears}y ago`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function normalizeRepo(raw) {
  return {
    name: raw.name || "untitled",
    description: raw.description || "",
    html_url: raw.html_url || "",
    homepage: raw.homepage || "",
    language: raw.language || "Other",
    stargazers_count: Number(raw.stargazers_count || 0),
    forks_count: Number(raw.forks_count || 0),
    fork: Boolean(raw.fork),
    archived: Boolean(raw.archived),
    updated_at: raw.updated_at || raw.pushed_at || "",
    pushed_at: raw.pushed_at || raw.updated_at || "",
    topics: Array.isArray(raw.topics) ? raw.topics : []
  };
}

function readCache(key, maxAgeMs) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.savedAt || Date.now() - parsed.savedAt > maxAgeMs) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCache(key, data) {
  try {
    localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data }));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

async function fetchJson(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/vnd.github+json" }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Load repositories & profile with hybrid strategy:
 * 1. Fresh localStorage cache (instant reloads, protects API rate limit)
 * 2. Live GitHub REST API (immediately picks up brand-new public repos)
 * 3. Static fallback snapshot (data/repos.json updated by GitHub Actions)
 */
export function initGitHubRepos(config) {
  const username = config.githubUsername;
  const repoOpts = config.repos || {};
  const cacheMs = (repoOpts.cacheMinutes ?? 10) * 60 * 1000;
  const repoCacheKey = CACHE_KEY_PREFIX + username;
  const profileCacheKey = PROFILE_KEY_PREFIX + username;

  const listEl = document.getElementById("repos-list");
  const filtersEl = document.getElementById("repos-filters");
  const searchEl = document.getElementById("repos-search");
  const syncBadgeEl = document.getElementById("repos-sync-badge");
  const refreshBtn = document.getElementById("repos-refresh-btn");
  const countLabelEl = document.getElementById("repos-count-label");
  const profileLinkEl = document.getElementById("repos-profile-link");
  const sortButtons = Array.from(document.querySelectorAll(".sort-btn"));

  const statReposEl = document.getElementById("stat-repos");
  const statStarsEl = document.getElementById("stat-stars");
  const statFollowersEl = document.getElementById("stat-followers");

  if (profileLinkEl) {
    profileLinkEl.href = `https://github.com/${encodeURIComponent(username)}`;
  }

  let allRepos = [];
  let selectedLanguage = "All";
  let sortMode = "updated";
  let searchQuery = "";

  const filterVisibleRepos = (repos) =>
    repos
      .map(normalizeRepo)
      .filter((r) => (repoOpts.excludeForks ? !r.fork : true))
      .filter((r) => (repoOpts.excludeArchived ? !r.archived : true));

  const setSyncBadge = (text, variant = "") => {
    if (!syncBadgeEl) return;
    syncBadgeEl.textContent = text;
    syncBadgeEl.className = "sync-badge" + (variant ? ` ${variant}` : "");
  };

  const updateStats = (repos, profile) => {
    const totalStars = repos.reduce((sum, r) => sum + r.stargazers_count, 0);
    if (statReposEl) statReposEl.textContent = String(repos.length);
    if (statStarsEl) statStarsEl.textContent = String(totalStars);
    if (statFollowersEl && profile && typeof profile.followers === "number") {
      statFollowersEl.textContent = String(profile.followers);
    } else if (statFollowersEl && statFollowersEl.textContent === "—") {
      statFollowersEl.textContent = "—";
    }
  };

  const renderFilters = () => {
    if (!filtersEl) return;
    const langs = Array.from(new Set(allRepos.map((r) => r.language).filter(Boolean))).sort();
    const pills = ["All", ...langs];
    if (!pills.includes(selectedLanguage)) selectedLanguage = "All";

    filtersEl.innerHTML = pills
      .map((lang) => {
        const active = lang === selectedLanguage ? " active" : "";
        return `<button type="button" class="filter-pill${active}" data-lang="${escapeHtml(lang)}">${escapeHtml(lang)}</button>`;
      })
      .join("");

    filtersEl.querySelectorAll(".filter-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedLanguage = btn.dataset.lang || "All";
        renderFilters();
        renderRepos();
      });
    });
  };

  const renderRepos = () => {
    if (!listEl) return;
    const q = searchQuery.trim().toLowerCase();
    const featured = new Set((repoOpts.featuredNames || []).map((n) => n.toLowerCase()));

    let filtered = allRepos.filter((r) => {
      if (selectedLanguage !== "All" && r.language !== selectedLanguage) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.language.toLowerCase().includes(q) ||
        r.topics.some((t) => String(t).toLowerCase().includes(q))
      );
    });

    filtered.sort((a, b) => {
      const aFeat = featured.has(a.name.toLowerCase()) ? 1 : 0;
      const bFeat = featured.has(b.name.toLowerCase()) ? 1 : 0;
      if (aFeat !== bFeat) return bFeat - aFeat;

      if (sortMode === "stars") {
        if (b.stargazers_count !== a.stargazers_count) return b.stargazers_count - a.stargazers_count;
      }
      return new Date(b.pushed_at || b.updated_at || 0).getTime() - new Date(a.pushed_at || a.updated_at || 0).getTime();
    });

    if (countLabelEl) {
      countLabelEl.textContent = `Showing ${filtered.length} of ${allRepos.length} repositories`;
    }

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="repos-empty">No matching repositories found. Try clearing your filter or search.</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((r) => {
        const dotColor = LANG_COLORS[r.language] || LANG_COLORS.Other;
        const desc = r.description
          ? escapeHtml(r.description)
          : "No description added yet — check the repository for code and updates.";
        const updatedLabel = formatRelativeDate(r.pushed_at || r.updated_at);
        const demoLink =
          r.homepage && /^https?:\/\//i.test(r.homepage)
            ? `<a class="repo-link" href="${escapeHtml(r.homepage)}" target="_blank" rel="noopener noreferrer">Live Demo ↗</a>`
            : "";

        return `
          <article class="repo-item">
            <div class="repo-top">
              <a class="repo-name" href="${escapeHtml(r.html_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(r.name)}</a>
              <span class="repo-stars" title="Stars">★ ${r.stargazers_count}</span>
            </div>
            <p class="repo-desc">${desc}</p>
            <div class="repo-meta">
              <div class="repo-badges">
                <span class="lang-badge">
                  <span class="lang-dot" style="background:${dotColor}" aria-hidden="true"></span>
                  ${escapeHtml(r.language)}
                </span>
                ${updatedLabel ? `<span>${escapeHtml(updatedLabel)}</span>` : ""}
              </div>
              <div class="repo-links">
                ${demoLink}
                <a class="repo-link" href="${escapeHtml(r.html_url)}" target="_blank" rel="noopener noreferrer">GitHub →</a>
              </div>
            </div>
          </article>
        `;
      })
      .join("");
  };

  // Prevent scroll wheel inside the repo list from accidentally flying the boat away when scrolling repos
  if (listEl) {
    listEl.addEventListener(
      "wheel",
      (e) => {
        const canScroll = listEl.scrollHeight > listEl.clientHeight + 2;
        if (!canScroll) return;
        const atTop = listEl.scrollTop <= 0 && e.deltaY < 0;
        const atBottom = listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 1 && e.deltaY > 0;
        if (!atTop && !atBottom) {
          e.stopPropagation();
        }
      },
      { passive: true }
    );
  }

  // Wire controls
  searchEl?.addEventListener("input", () => {
    searchQuery = searchEl.value;
    renderRepos();
  });

  sortButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      sortMode = btn.dataset.sort || "updated";
      sortButtons.forEach((b) => b.classList.toggle("active", b === btn));
      renderRepos();
    });
  });

  async function load({ forceRefresh = false } = {}) {
    refreshBtn?.classList.add("is-spinning");

    // 1. Check fresh cache unless user hit Refresh manually
    if (!forceRefresh) {
      const cachedRepos = readCache(repoCacheKey, cacheMs);
      const cachedProfile = readCache(profileCacheKey, cacheMs);
      if (Array.isArray(cachedRepos)) {
        allRepos = filterVisibleRepos(cachedRepos);
        updateStats(allRepos, cachedProfile);
        renderFilters();
        renderRepos();
        setSyncBadge("Synced · cached", "is-live");
        refreshBtn?.classList.remove("is-spinning");
        return;
      }
    }

    // 2. Live GitHub REST API fetch
    try {
      const [rawRepos, profile] = await Promise.all([
        fetchJson(`https://api.github.com/users/${encodeURIComponent(username)}/repos?sort=updated&per_page=100`),
        fetchJson(`https://api.github.com/users/${encodeURIComponent(username)}`).catch(() => null)
      ]);
      if (Array.isArray(rawRepos)) {
        writeCache(repoCacheKey, rawRepos);
        if (profile) writeCache(profileCacheKey, profile);
        allRepos = filterVisibleRepos(rawRepos);
        updateStats(allRepos, profile);
        renderFilters();
        renderRepos();
        setSyncBadge("Live · GitHub API", "is-live");
        refreshBtn?.classList.remove("is-spinning");
        return;
      }
    } catch {
      // Fall through cleanly to static snapshot fallback
    }

    // 3. Fallback to GitHub Actions-maintained static data/repos.json
    try {
      const snapshot = await fetchJson(repoOpts.fallbackJsonPath || "./data/repos.json", 5000);
      const snapRepos = Array.isArray(snapshot) ? snapshot : snapshot?.repos;
      if (Array.isArray(snapRepos)) {
        allRepos = filterVisibleRepos(snapRepos);
        updateStats(allRepos, snapshot?.profile || null);
        renderFilters();
        renderRepos();
        setSyncBadge("Snapshot fallback", "is-fallback");
        refreshBtn?.classList.remove("is-spinning");
        return;
      }
    } catch {
      // Final graceful empty state
    }

    if (listEl) {
      listEl.innerHTML = `<div class="repos-empty">Could not reach GitHub right now. You can browse all repositories directly on <a class="repo-link" href="https://github.com/${encodeURIComponent(username)}" target="_blank" rel="noopener noreferrer">GitHub →</a></div>`;
    }
    setSyncBadge("Offline", "is-fallback");
    refreshBtn?.classList.remove("is-spinning");
  }

  refreshBtn?.addEventListener("click", () => load({ forceRefresh: true }));
  load();
}
