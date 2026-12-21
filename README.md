# Personal Website — Swaxim

A light-themed, scroll-driven personal portfolio featuring a real-time **Three.js** low-poly alpine landscape, a subtle eye-comfortable **GLSL CRT & halation shader**, light falling snow, and **automatically updating GitHub repositories**.

## Scroll Journey
1. **0% – 3% (Vista)** — Pure opening view matching the cabin, moored rowboat, lake, cliffs, pines, and glowing snow peaks.
2. **3% – 16% (Title / Hero)** — Camera & boat remain stationary while the Title card fades in and out.
3. **16% – 38% (About)** — Boat pushes off past the cabin with rowing oars & wake ripples.
4. **38% – 58% (Skills)** — Mid-lake vista flanked by cliffs and pine trees.
5. **58% – 82% (GitHub Repositories)** — Approaching the mountain valley with searchable, sortable, filterable live GitHub repos.
6. **82% – 100% (Contact — Sunrise Finale)** — Camera lifts upward toward the central snow peak as a warm sun rises slowly from behind it.

## Customization
- Edit your bio, skills, contact links, GitHub username, and scroll timing in [`js/config.js`](js/config.js).
- All styles live in the single external stylesheet [`css/styles.css`](css/styles.css).
- The subtle CRT shader (curvature, scanlines, corner aberration, warm bloom, vignette) is configured in [`js/crt-shader.js`](js/crt-shader.js) and can be toggled on/off from the top-right pill button.

## Auto-Updating GitHub Repositories
1. **Live API**: On load, [`js/github.js`](js/github.js) fetches `https://api.github.com/users/Swaxim/repos` and caches results in `localStorage` for 10 minutes.
2. **Snapshot Fallback**: If offline or rate-limited, it falls back seamlessly to [`data/repos.json`](data/repos.json), which is kept updated automatically every 6 hours by [`.github/workflows/update-repos.yml`](.github/workflows/update-repos.yml).

## Local Preview
Because native ES Modules are used, serve the folder over HTTP (for example with Python):

```powershell
python -m http.server 8000
```

Then open `http://localhost:8000` in your browser.
