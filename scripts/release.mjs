// Builds a signed Windows installer and the update manifest for the auto updater.
//
//   npm run release                         build + latest.json
//   npm run release -- --notes "Fixed X"    with release notes shown in the app
//   npm run release -- --publish            also copy to ../My-Portfolio and update the download page
//
// Signing key: TAURI_SIGNING_PRIVATE_KEY (path or contents), defaulting to
// ~/.tauri/noryxgui.key. Keep that file private and backed up: without it you
// can't ship updates that existing installs will accept.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const SITE = "https://amtixdev.xyz/NoryxGUI/download";
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const keyPath = process.env.TAURI_SIGNING_PRIVATE_KEY || path.join(os.homedir(), ".tauri", "noryxgui.key");
if (!process.env.TAURI_SIGNING_PRIVATE_KEY && !fs.existsSync(keyPath)) {
  console.error(`No signing key found at ${keyPath}. Set TAURI_SIGNING_PRIVATE_KEY.`);
  process.exit(1);
}

console.log(`Building NoryxGUI ${version}…`);
const build = spawnSync("npx tauri build --bundles nsis", {
  cwd: root,
  stdio: "inherit",
  shell: true,
  env: {
    ...process.env,
    TAURI_SIGNING_PRIVATE_KEY: keyPath,
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "",
  },
});
if (build.status !== 0) process.exit(build.status ?? 1);

const bundleDir = path.join(root, "src-tauri", "target", "release", "bundle", "nsis");
const file = `NoryxGUI_${version}_x64-setup.exe`;
const exe = path.join(bundleDir, file);
const sig = `${exe}.sig`;
for (const f of [exe, sig]) {
  if (!fs.existsSync(f)) {
    console.error(`Missing ${f}. Is "createUpdaterArtifacts" enabled in tauri.conf.json?`);
    process.exit(1);
  }
}

const manifest = {
  version,
  notes: option("notes") ?? `NoryxGUI ${version}`,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": { signature: fs.readFileSync(sig, "utf8").trim(), url: `${SITE}/archive/${version}/${file}` },
  },
};
const manifestPath = path.join(bundleDir, "latest.json");
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

const bytes = fs.readFileSync(exe);
const sha256 = createHash("sha256").update(bytes).digest("hex");
const size = `${(bytes.length / 1024 / 1024).toFixed(1)} MB`;
console.log(`\nInstaller: ${exe}\nManifest:  ${manifestPath}\nSHA-256:   ${sha256}\nSize:      ${size}`);

if (flag("publish")) {
  const site = path.resolve(root, option("site") ?? "../My-Portfolio");
  const dest = path.join(site, "public", "NoryxGUI", "download");
  const releasesPath = path.join(site, "src", "pages", "noryx", "releases.json");
  if (!fs.existsSync(dest) || !fs.existsSync(releasesPath)) {
    console.error(`Website folder not found: ${dest}`);
    process.exit(1);
  }

  // Every version keeps a permanent home in archive/<version>/. The updater links there,
  // so an update download never breaks when a newer release comes out.
  const versionDir = path.join(dest, "archive", version);
  fs.mkdirSync(versionDir, { recursive: true });
  fs.copyFileSync(exe, path.join(versionDir, file));

  // The download page's main button uses the copy at the top of download/.
  for (const f of fs.readdirSync(dest)) {
    if (/^NoryxGUI_.*_x64-setup\.exe$/.test(f) && f !== file) fs.rmSync(path.join(dest, f));
  }
  fs.copyFileSync(exe, path.join(dest, file));
  fs.copyFileSync(manifestPath, path.join(dest, "latest.json"));

  const releases = JSON.parse(fs.readFileSync(releasesPath, "utf8"));
  const entry = { version, file, size, sha256, date: new Date().toISOString().slice(0, 10) };
  const prev = releases.current;
  if (prev && prev.version !== version && !releases.archive.some((r) => r.version === prev.version)) {
    releases.archive.unshift(prev);
  }
  releases.archive = releases.archive.filter((r) => r.version !== version);
  releases.current = entry;
  fs.writeFileSync(releasesPath, JSON.stringify(releases, null, 2) + "\n");

  console.log(`\nPublished ${version} to ${dest}`);
  console.log(`Older versions on the page: ${releases.archive.map((r) => r.version).join(", ") || "none"}`);
  console.log("Commit and push the website to release it.");
}
