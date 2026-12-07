import { useT } from "@/i18n";
import { BRAND } from "@/config/brand";
import { Logo } from "./Logo";

/** Full-window startup screen shared by every "please wait" phase. */
export function LoadingScreen({ status, detail }: { status?: string; detail?: string }) {
  const t = useT();
  return (
    <div className="flex h-full flex-col items-center justify-center bg-bg px-6" role="status" aria-live="polite">
      <div className="relative mb-6">
        <div className="loading-glow absolute inset-0 rounded-[28%]" aria-hidden />
        <Logo className="relative size-20" />
      </div>
      <div className="text-lg font-semibold tracking-tight">{BRAND.name}</div>
      <div className="mt-1.5 h-5 text-sm text-muted">{status ?? t("loading.preparing")}</div>
      <div className="loading-bar mt-5 h-1 w-48 overflow-hidden rounded-full bg-subtle" aria-hidden>
        <div className="h-full w-1/3 rounded-full bg-accent" />
      </div>
      <div className="mt-4 h-4 max-w-xs truncate text-[12px] text-faint">{detail}</div>
    </div>
  );
}
