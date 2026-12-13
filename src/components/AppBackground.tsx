// Applies Settings → Customize: background image, overlay and fonts.

import { useEffect, useState } from "react";
import { native } from "@/lib/native";
import { useSettings } from "@/store/settings";

/** Built-in font stacks, also used as the fallback after a custom font. Keep in sync with styles.css. */
export const SANS_STACK =
  '"Inter", "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", "Microsoft YaHei UI", "PingFang SC", "Noto Sans SC", "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", "Nirmala UI", "Noto Sans Devanagari", "Noto Sans Arabic", "Segoe UI Arabic", sans-serif';
export const MONO_STACK = '"JetBrains Mono", "Cascadia Code", "SF Mono", Consolas, ui-monospace, monospace';

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  bmp: "image/bmp",
};

/**
 * Stored asset settings look like "background.png#1733650000000": the file name plus an
 * import stamp, so picking a new file with the same extension still reloads it.
 */
export function assetFile(setting: string): string {
  return setting.split("#")[0];
}

/** Quotes a family name for CSS, dropping characters that could break out of the value. */
export function cssFamily(name: string): string {
  return `"${name.replace(/["\\;{}<>]/g, "").trim()}"`;
}

/** Object URL for a stored background image, or null. Revoked when the image changes. */
export function useBackgroundUrl(file: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) {
      setUrl(null);
      return;
    }
    let alive = true;
    let made: string | null = null;
    native
      .readAsset(assetFile(file))
      .then((buf) => {
        if (!alive) return;
        const ext = assetFile(file).split(".").pop()?.toLowerCase() ?? "";
        made = URL.createObjectURL(new Blob([buf], { type: MIME[ext] ?? "image/*" }));
        setUrl(made);
      })
      .catch((e) => {
        console.error("Could not load the background image", e);
        if (alive) setUrl(null);
      });
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [file]);
  return url;
}

/** Registers a stored font file under `family`. Resolves false if it can't be loaded. */
async function loadFontFile(family: string, file: string): Promise<boolean> {
  try {
    const buf = await native.readAsset(assetFile(file));
    // The family name includes the import stamp, so a replaced file never reuses the old face.
    const face = new FontFace(family, buf);
    await face.load();
    document.fonts.add(face);
    return true;
  } catch (e) {
    console.error("Could not load the font", file, e);
    return false;
  }
}

function useFont(cssVar: "--font-sans" | "--font-mono", name: string, file: string, stack: string, slot: string) {
  useEffect(() => {
    const root = document.documentElement;
    let alive = true;
    if (file) {
      const family = `Noryx ${slot} ${file}`;
      void loadFontFile(family, file).then((ok) => {
        if (!alive) return;
        if (ok) root.style.setProperty(cssVar, `${cssFamily(family)}, ${stack}`);
        else root.style.removeProperty(cssVar);
      });
    } else if (name.trim()) {
      root.style.setProperty(cssVar, `${cssFamily(name)}, ${stack}`);
    } else {
      root.style.removeProperty(cssVar);
    }
    return () => {
      alive = false;
    };
  }, [cssVar, name, file, stack, slot]);
}

export function useCustomFonts() {
  const s = useSettings();
  useFont("--font-sans", s.fontUi, s.fontUiFile, SANS_STACK, "UI");
  useFont("--font-mono", s.fontCode, s.fontCodeFile, MONO_STACK, "Code");
}

/** Background image and overlay behind the whole app. Renders nothing without an image. */
export function AppBackground() {
  const bgImage = useSettings((s) => s.bgImage);
  const fit = useSettings((s) => s.bgFit);
  const blur = useSettings((s) => s.bgBlur);
  const color = useSettings((s) => s.overlayColor);
  const opacity = useSettings((s) => s.overlayOpacity);
  const url = useBackgroundUrl(bgImage);

  useEffect(() => {
    document.documentElement.classList.toggle("has-bg", !!url);
    return () => document.documentElement.classList.remove("has-bg");
  }, [url]);

  if (!url) return null;
  return (
    <div
      className="app-bg"
      aria-hidden="true"
      style={
        {
          "--app-bg-image": `url("${url}")`,
          "--app-bg-blur": `${blur}px`,
          "--app-overlay-color": color || undefined,
          "--app-overlay-opacity": opacity / 100,
        } as React.CSSProperties
      }
    >
      <div className="app-bg-image" data-fit={fit} />
      <div className="app-bg-overlay" />
    </div>
  );
}
