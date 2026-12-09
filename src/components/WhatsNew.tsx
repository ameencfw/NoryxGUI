import { useEffect } from "react";
import { create } from "zustand";
import {
  Brush,
  ExternalLink,
  Gauge,
  Languages,
  Download,
  ShieldCheck,
  Sparkles,
  WifiOff,
  type Icon,
} from "@/components/icons";
import { useT } from "@/i18n";
import { BRAND } from "@/config/brand";
import { native } from "@/lib/native";
import { useSettings } from "@/store/settings";
import { useUi } from "@/store/ui";
import { RELEASE_NOTES, notesKey, shouldShowNotes, type NoteIcon } from "@/lib/releaseNotes";
import { Button, Dialog } from "./ui";

const ICONS: Record<NoteIcon, Icon> = {
  offline: WifiOff,
  shield: ShieldCheck,
  puzzle: Sparkles,
  export: Download,
  brush: Brush,
  language: Languages,
  gauge: Gauge,
};

const useWhatsNew = create<{ open: boolean }>(() => ({ open: false }));

/** Opens the notes for the running version (Settings → About). */
export function openWhatsNew() {
  useWhatsNew.setState({ open: true });
}

/** Shows "What's new" once after an update, and whenever it's opened from About. */
export function WhatsNewHost() {
  const t = useT();
  const open = useWhatsNew((s) => s.open);
  const lastSeen = useSettings((s) => s.lastSeenVersion);
  const onboarded = useSettings((s) => s.onboarded);
  const version = BRAND.version;
  const release = RELEASE_NOTES[version];
  const key = notesKey(version);

  useEffect(() => {
    if (shouldShowNotes(version, lastSeen, onboarded)) useWhatsNew.setState({ open: true });
  }, [version, lastSeen, onboarded]);

  if (!open || !release) return null;

  const close = () => {
    useWhatsNew.setState({ open: false });
    if (useSettings.getState().lastSeenVersion !== version) useSettings.getState().set({ lastSeenVersion: version });
  };

  return (
    <Dialog
      open
      onClose={close}
      size="md"
      footer={
        <>
          <Button variant="ghost" className="me-auto" onClick={() => void native.openUrl(`${BRAND.repository}/releases`)}>
            <ExternalLink className="size-4" />
            {t("whatsNew.changelog")}
          </Button>
          <Button variant="primary" onClick={close} data-autofocus>
            {t("whatsNew.done")}
          </Button>
        </>
      }
    >
      <div className="px-6 pt-6 pb-2">
        <div className="flex items-center gap-2 text-[12px] font-medium text-muted">
          <span className="rounded-md bg-subtle px-1.5 py-0.5 tabular-nums">{version}</span>
          {release.lts && (
            <span className="rounded-md bg-success-soft px-1.5 py-0.5 text-success" title={t("whatsNew.ltsHint")}>
              {t("whatsNew.lts")}
            </span>
          )}
        </div>
        <h2 className="mt-2 text-[19px] font-semibold tracking-tight">{t("whatsNew.title", { version })}</h2>
        {release.lts && <p className="mt-1 text-[13px] text-muted">{t("whatsNew.ltsHint")}</p>}
      </div>

      <ul className="px-3 pb-3">
        {release.items.map((item) => {
          const ItemIcon = ICONS[item.icon];
          return (
            <li key={item.id} className="flex items-start gap-3.5 rounded-xl px-3 py-3">
              <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                <ItemIcon className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] font-medium">{t(`${key}.${item.id}.title`)}</div>
                <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">{t(`${key}.${item.id}.body`)}</p>
              </div>
              {item.tab && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="shrink-0"
                  onClick={() => {
                    close();
                    useUi.getState().openSettings(item.tab);
                  }}
                >
                  {t("whatsNew.open")}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
