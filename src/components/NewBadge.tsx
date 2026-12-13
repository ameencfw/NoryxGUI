import { useT } from "@/i18n";
import { currentSince, isNew, type NewFeature } from "@/lib/newFeatures";
import { cx } from "./ui";

/**
 * A "New" label for something added in this release, shown for 7 days after the update.
 * `corner` pins it to the top corner of an icon button (the parent needs `position: relative`).
 */
export function NewBadge({ id, corner, className }: { id: NewFeature; corner?: boolean; className?: string }) {
  const t = useT();
  if (!isNew(id, currentSince(), Date.now())) return null;
  return (
    <span className={cx("new-badge", corner && "new-badge-corner", className)} aria-label={t("whatsNew.newBadge")}>
      {t("whatsNew.newBadge")}
    </span>
  );
}
