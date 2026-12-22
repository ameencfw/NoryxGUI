// The pin button's dialog: files and a note for the project, sent with the first message of
// every new conversation there.

import { useEffect, useState } from "react";
import { useT } from "@/i18n";
import { folderName, useSettings } from "@/store/settings";
import { cleanPinnedFiles, EMPTY_PIN } from "@/lib/pinned";
import { Button, Dialog, Switch } from "../ui";

export function PinnedDialog({ project, open, onClose }: { project: string; open: boolean; onClose: () => void }) {
  const t = useT();
  const saved = useSettings((s) => s.pinned[project]) ?? EMPTY_PIN;
  const [on, setOn] = useState(saved.on);
  const [files, setFiles] = useState(saved.files.join("\n"));
  const [note, setNote] = useState(saved.note);

  useEffect(() => {
    if (!open) return;
    setOn(saved.on);
    setFiles(saved.files.join("\n"));
    setNote(saved.note);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => {
    const s = useSettings.getState();
    const list = cleanPinnedFiles(files);
    const next = { ...s.pinned };
    if (!list.length && !note.trim()) delete next[project];
    else next[project] = { on, files: list, note: note.slice(0, 20_000) };
    s.set({ pinned: next });
    onClose();
  };

  const box = "w-full rounded-lg border border-border bg-elevated px-3 py-2 text-[13px] outline-none focus:border-accent";
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("pinned.title", { name: folderName(project) })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" onClick={save}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4 p-5">
        <p className="text-[12.5px] text-muted">{t("pinned.hint")}</p>
        <label className="flex items-center gap-3 text-[13px]">
          <span className="flex-1">{t("pinned.on")}</span>
          <Switch checked={on} onChange={setOn} label={t("pinned.on")} />
        </label>
        <div>
          <div className="mb-1 text-[13px] font-medium">{t("pinned.files")}</div>
          <textarea
            value={files}
            onChange={(e) => setFiles(e.target.value)}
            rows={4}
            spellCheck={false}
            placeholder={"README.md\ndocs/style-guide.md"}
            className={`${box} font-mono text-[12px]`}
          />
          <p className="mt-1 text-[12px] text-faint">{t("pinned.filesHint")}</p>
        </div>
        <div>
          <div className="mb-1 text-[13px] font-medium">{t("pinned.note")}</div>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={5}
            placeholder={t("pinned.notePlaceholder")}
            className={box}
          />
        </div>
      </div>
    </Dialog>
  );
}
