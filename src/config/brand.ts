import pkg from "../../package.json";

// Branding lives in one place so forks can rename the app without touching components.
// Forks can override the Discord invite with VITE_DISCORD_URL at build time;
// users cannot change it in the app.

export const BRAND = {
  name: "NoryxGUI",
  version: pkg.version,
  author: "ameencfw",
  website: "https://amtixdev.xyz",
  github: "https://github.com/ameencfw",
  repository: "https://github.com/ameencfw/NoryxGUI",
  discord: (import.meta.env.VITE_DISCORD_URL as string | undefined) || "https://discord.gg/ru53rm6GyW",
  /**
   * Discord Rich Presence: the Application ID from https://discord.com/developers/applications.
   * Rich Presence stays off until this is set (or VITE_DISCORD_APP_ID at build time).
   */
  discordAppId: (import.meta.env.VITE_DISCORD_APP_ID as string | undefined) || "1579356123213860906",
  /** Shown as the large image on Discord profiles. Must be a public https URL. */
  presenceImage: "https://amtixdev.xyz/assets/img/noryxgui.png",
  productPage: "https://amtixdev.xyz/NoryxGUI",
  license: "MIT",
  opencode: {
    website: "https://opencode.ai",
    docs: "https://opencode.ai/docs/",
    repository: "https://github.com/anomalyco/opencode",
  },
} as const;
