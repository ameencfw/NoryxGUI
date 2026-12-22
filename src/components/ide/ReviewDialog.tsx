// The AI's review of the changes about to be committed (Source control → shield button).

import { useMemo } from "react";
import { useT } from "@/i18n";
import { renderMarkdown } from "@/lib/markdown";
import { Button, Dialog } from "../ui";
import { toast } from "../feedback";

export function ReviewDialog({ text, onClose }: { text: string | null; onClose: () => void }) {
  const t = useT();
  const html = useMemo(() => (text ? renderMarkdown(text, t("common.copy")) : ""), [text, t]);
  return (
    <Dialog
      open={text !== null}
      onClose={onClose}
      size="lg"
      title={t("review.title")}
      footer={
        <>
          <Button
            variant="ghost"
            onClick={() => void navigator.clipboard.writeText(text ?? "").then(() => toast(t("common.copied"), "success"))}
          >
            {t("common.copy")}
          </Button>
          <Button variant="primary" onClick={onClose}>
            {t("common.close")}
          </Button>
        </>
      }
    >
      <div className="markdown selectable max-h-[60vh] overflow-y-auto p-5 text-[13px]" dangerouslySetInnerHTML={{ __html: html }} />
    </Dialog>
  );
}
