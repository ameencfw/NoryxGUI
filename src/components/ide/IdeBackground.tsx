// The IDE's background image (Settings → Editor → Background): none, the chat's image, or
// one of its own. With an image, the IDE's areas turn clear and a single layer in the
// editor's color sits over the image, so "how much it covers" means the same everywhere.

import type { CSSProperties } from "react";
import { useSettings } from "@/store/settings";
import { useBackgroundUrl } from "../AppBackground";

/** The image to show (an object URL), or null. */
export function useIdeBackground(): string | null {
  const mode = useSettings((s) => s.editorBgMode);
  const chat = useSettings((s) => s.bgImage);
  const own = useSettings((s) => s.editorBgImage);
  const file = mode === "chat" ? chat : mode === "custom" ? own : "";
  return useBackgroundUrl(file);
}

export function IdeBackground({ url }: { url: string }) {
  const mode = useSettings((s) => s.editorBgMode);
  const chatFit = useSettings((s) => s.bgFit);
  const opacity = useSettings((s) => s.editorBgOpacity);
  const blur = useSettings((s) => s.editorBgBlur);
  return (
    <div
      className="app-bg"
      aria-hidden="true"
      style={
        {
          "--app-bg-image": `url("${url}")`,
          "--app-bg-blur": `${blur}px`,
          "--app-overlay-color": "var(--ide-base)",
          "--app-overlay-opacity": opacity / 100,
        } as CSSProperties
      }
    >
      <div className="app-bg-image" data-fit={mode === "chat" ? chatFit : "cover"} />
      <div className="app-bg-overlay" />
    </div>
  );
}
