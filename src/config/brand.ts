// Branding lives in one place so forks can rename the app without touching components.
// Forks can override the Discord invite with VITE_DISCORD_URL at build time;
// users cannot change it in the app.

export const BRAND = {
  name: "NoryxGUI",
  version: "0.1.0",
  author: "ameencfw",
  website: "https://amtixdev.xyz",
  github: "https://github.com/ameencfw",
  repository: "https://github.com/ameencfw/NoryxGUI",
  discord: (import.meta.env.VITE_DISCORD_URL as string | undefined) || "https://discord.gg/ru53rm6GyW",
  license: "MIT",
  opencode: {
    website: "https://opencode.ai",
    docs: "https://opencode.ai/docs/",
    repository: "https://github.com/anomalyco/opencode",
  },
} as const;
