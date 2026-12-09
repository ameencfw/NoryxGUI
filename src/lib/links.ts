// Link safety for links inside chats. AI replies can contain links that look like one
// site but go to another; before opening, the user sees the real address.

import { confirmDialog } from "@/components/feedback";
import { t } from "@/i18n";
import { useSettings } from "@/store/settings";
import { native } from "./native";

export interface LinkCheck {
  /** Lower-case host the link really opens, or null if it isn't an http(s) link. */
  host: string | null;
  /** The visible text names a different site than the one the link opens. */
  mismatch: boolean;
  /** Plain http (not https). */
  insecure: boolean;
  /** The host is written with look-alike characters (punycode). */
  lookalike: boolean;
}

/** Host a piece of link text seems to point at ("github.com", "https://github.com/x"), if any. */
function hostInText(text: string): string | null {
  const m = text.trim().match(/^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/:?#]\S*)?$/i);
  return m ? m[1].toLowerCase() : null;
}

/** Same site, ignoring "www." and subdomains of the shown host. */
function sameSite(shown: string, real: string): boolean {
  const a = shown.replace(/^www\./, "");
  const b = real.replace(/^www\./, "");
  return a === b || b.endsWith(`.${a}`);
}

export function checkLink(href: string, text = ""): LinkCheck {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { host: null, mismatch: false, insecure: false, lookalike: false };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { host: null, mismatch: false, insecure: false, lookalike: false };
  }
  const host = url.hostname.toLowerCase();
  const shown = hostInText(text);
  return {
    host,
    mismatch: !!shown && !sameSite(shown, host),
    insecure: url.protocol === "http:" && host !== "127.0.0.1" && host !== "localhost",
    lookalike: host.split(".").some((part) => part.startsWith("xn--")),
  };
}

/** Opens a link from a chat, asking first unless the site is trusted and nothing looks off. */
export async function openChatLink(href: string, text = "") {
  const check = checkLink(href, text);
  if (!check.host) return;
  const s = useSettings.getState();
  const suspicious = check.mismatch || check.lookalike;
  if (!s.linkCheck && !suspicious) return native.openUrl(href);
  if (!suspicious && s.trustedHosts.includes(check.host)) return native.openUrl(href);

  const warnings = [
    check.mismatch && t("links.mismatch", { shown: text.trim().slice(0, 80), host: check.host }),
    check.lookalike && t("links.lookalike"),
    check.insecure && t("links.insecure"),
  ].filter(Boolean);
  const { ok, checked } = await confirmDialog({
    title: t("links.title", { host: check.host }),
    body: [href.length > 300 ? `${href.slice(0, 300)}…` : href, ...warnings].join("\n\n"),
    confirmLabel: t("links.open"),
    danger: suspicious,
    // Never offer "always" for a link that looks deceptive.
    checkbox: suspicious ? undefined : t("links.trust", { host: check.host }),
  });
  if (!ok) return;
  if (checked && !suspicious) s.set({ trustedHosts: [...new Set([...s.trustedHosts, check.host])] });
  await native.openUrl(href);
}
