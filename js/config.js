/**
 * Central editable configuration for your personal website.
 * Update your bio, skills, socials, or repository preferences right here.
 */
export const SITE_CONFIG = {
  githubUsername: "Swaxim",
  displayName: "Swaxim",
  eyebrow: "PERSONAL PORTFOLIO",
  tagline: "University student building thoughtful web projects, interactive experiences, and everyday tools.",
  location: "University Student",
  status: "Open to learn & collaborate",

  // About / Short Introduction (bio falls back to these paragraphs; live GitHub profile data also enriches stats)
  aboutParagraphs: [
    "Hey, I'm Swaxim — a typical university student who enjoys turning curious ideas into clean, interactive web experiences.",
    "This site is built as a quiet journey across an alpine lake: scroll slowly to drift past the cabin, inspect what I'm learning, browse repositories synced live from GitHub, and watch the sun rise behind the peak."
  ],
  highlights: [
    "Notes website — organizing study material cleanly",
    "Personal Website — low-poly 3D journey & CRT glass aesthetic",
    "Exploring front-end craft, shaders, and interactive UI"
  ],

  // Skills & Tech Stack
  skillsLead: "Tools and technologies I'm working with and steadily expanding as I build more projects.",
  skillGroups: [
    {
      title: "Frontend & Web",
      items: ["HTML5", "CSS3", "JavaScript (ES6+)", "Responsive Design"]
    },
    {
      title: "Creative & Visual",
      items: ["Three.js", "WebGL / GLSL Shaders", "Scroll Choreography", "UI Motion"]
    },
    {
      title: "Workflow & Hosting",
      items: ["Git & GitHub", "GitHub Pages", "GitHub Actions", "REST APIs"]
    }
  ],

  // GitHub Repository Feed Options
  repos: {
    excludeForks: true,
    excludeArchived: true,
    featuredNames: [], // e.g. ["Notes", "Personal-Website"] to always float favorites near the top
    cacheMinutes: 10,
    fallbackJsonPath: "./data/repos.json"
  },

  // Contact & Social Links
  contactLead: "Thanks for making it to the summit. Feel free to explore my code on GitHub or edit js/config.js to add your preferred email and socials.",
  contacts: [
    {
      label: "GitHub",
      value: "github.com/Swaxim",
      href: "https://github.com/Swaxim",
      external: true
    },
    {
      label: "Email",
      value: "Add your email in js/config.js",
      href: null,
      note: "Replace href with mailto:you@example.com when ready"
    }
  ],

  footerText: "Built by Swaxim · Synced with GitHub",

  // Background ambient music playlist (MP3 files inside ./assets/)
  music: {
    defaultVolume: 0.45,
    tracks: [
      {
        author: "Meydän",
        title: "Rain",
        file: "Meydän - 07 - Rain (Hävor album) [Creative Commons - CC BY].mp3"
      },
      {
        author: "Meydän",
        title: "Freezing but Warm",
        file: "Meydän - 03 - Freezing but Warm (Ambient) [Creative Commons - CC BY].mp3"
      }
    ]
  },

  /**
   * Scroll timeline (single source of truth for both 3D animation & HUD panels).
   * - 0.00 → 0.05 : calm unobstructed opening vista pause
   * - 0.05 → 0.80 : boat & camera smoothly sail from shore → middle of lake → mountain valley
   * - 0.74 → 1.00 : sunrise finale — camera lifts toward the peak while the sun rises behind it
   */
  timeline: {
    pureViewEnd: 0.045,
    movementStart: 0.055,
    movementEnd: 0.80,
    sunriseStart: 0.74,
    sunriseEnd: 1.0
  },

  // Rail markers and fade windows for every chapter (first Title card removed)
  chapters: [
    {
      id: "vista",
      label: "View",
      target: 0.0,
      sectionId: null
    },
    {
      id: "about",
      label: "About",
      target: 0.23,
      sectionId: "section-about",
      fadeInStart: 0.115,
      holdStart: 0.175,
      holdEnd: 0.285,
      fadeOutEnd: 0.345
    },
    {
      id: "skills",
      label: "Skills",
      target: 0.46,
      sectionId: "section-skills",
      fadeInStart: 0.36,
      holdStart: 0.415,
      holdEnd: 0.505,
      fadeOutEnd: 0.565
    },
    {
      id: "repos",
      label: "Repos",
      target: 0.68,
      sectionId: "section-repos",
      fadeInStart: 0.58,
      holdStart: 0.63,
      holdEnd: 0.73,
      fadeOutEnd: 0.785
    },
    {
      id: "contact",
      label: "Summit",
      target: 0.95,
      sectionId: "section-contact",
      fadeInStart: 0.80,
      holdStart: 0.865,
      holdEnd: 1.0,
      fadeOutEnd: 1.05
    }
  ]
};
