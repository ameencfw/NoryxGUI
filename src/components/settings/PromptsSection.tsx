// Settings → Chat → Saved prompts: reusable messages for the "/" menu in the chat and the
// command palette in the IDE. Placeholders like {{file}} are filled in when one is used.

import { useState } from "react";
import { useT } from "@/i18n";
import { MAX_PROMPTS, MAX_PROMPT_NAME, MAX_PROMPT_TEXT, useSettings, type SavedPrompt } from "@/store/settings";
import { NoteIcon, Pencil, Plus, Trash2 } from "../icons";
import { Button, IconButton } from "../ui";
import { confirmDialog } from "../feedback";

/** Placeholders the app fills by itself. Any other {{name}} is left for the user to type. */
export const PROMPT_VARS = ["input", "file", "selection", "language", "project", "date"] as const;

function newId() {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function Editor({ start, onDone }: { start: SavedPrompt; onDone: (p: SavedPrompt | null) => void }) {
  const t = useT();
  const [name, setName] = useState(start.name);
  const [text, setText] = useState(start.text);
  const ok = name.trim().length > 0 && text.trim().length > 0;
  return (
    <div className="space-y-2 rounded-xl border border-border bg-subtle p-3">
      <input
        autoFocus
        value={name}
        maxLength={MAX_PROMPT_NAME}
        onChange={(e) => setName(e.target.value)}
        placeholder={t("prompts.namePlaceholder")}
        aria-label={t("prompts.name")}
        dir="auto"
        className="h-9 w-full rounded-lg border border-border bg-elevated px-3 text-sm outline-none focus:border-accent"
      />
      <textarea
        value={text}
        maxLength={MAX_PROMPT_TEXT}
        onChange={(e) => setText(e.target.value)}
        placeholder={t("prompts.textPlaceholder")}
        aria-label={t("prompts.text")}
        rows={5}
        dir="auto"
        className="block w-full resize-y rounded-lg border border-border bg-elevated px-3 py-2 text-[13px] leading-relaxed outline-none focus:border-accent"
      />
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-faint">
        <span>{t("prompts.vars")}</span>
        {PROMPT_VARS.map((v) => (
          <button
            key={v}
            type="button"
            title={t(`prompts.var.${v}`)}
            onClick={() => setText((cur) => `${cur}{{${v}}}`)}
            className="rounded-md border border-border bg-elevated px-1.5 py-0.5 font-mono text-muted hover:border-accent hover:text-accent"
            dir="ltr"
          >
            {`{{${v}}}`}
          </button>
        ))}
      </div>
      <div className="flex justify-end gap-2 pt-1">
        <Button size="sm" variant="ghost" onClick={() => onDone(null)}>
          {t("common.cancel")}
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={!ok}
          onClick={() => onDone({ id: start.id, name: name.trim(), text })}
        >
          {t("common.save")}
        </Button>
      </div>
    </div>
  );
}

export function PromptsSection() {
  const t = useT();
  const prompts = useSettings((s) => s.prompts);
  const set = useSettings((s) => s.set);
  const [editing, setEditing] = useState<SavedPrompt | null>(null);

  const save = (p: SavedPrompt | null) => {
    setEditing(null);
    if (!p) return;
    const exists = prompts.some((x) => x.id === p.id);
    set({ prompts: exists ? prompts.map((x) => (x.id === p.id ? p : x)) : [...prompts, p] });
  };

  const remove = async (p: SavedPrompt) => {
    const { ok } = await confirmDialog({
      title: t("prompts.deleteTitle", { name: p.name }),
      confirmLabel: t("prompts.delete"),
      danger: true,
    });
    if (ok) set({ prompts: prompts.filter((x) => x.id !== p.id) });
  };

  return (
    <section className="mb-6">
      <h3 className="mb-1 flex items-center gap-1.5 text-[12px] font-medium tracking-wide text-faint uppercase">
        <span className="text-accent [&>svg]:size-3.5">
          <NoteIcon />
        </span>
        {t("prompts.title")}
      </h3>
      <p className="mb-3 text-[12px] text-muted">{t("prompts.hint")}</p>
      <div className="space-y-2">
        {prompts.map((p) =>
          editing?.id === p.id ? (
            <Editor key={p.id} start={editing} onDone={save} />
          ) : (
            <div key={p.id} className="group flex items-start gap-3 rounded-xl border border-border px-3 py-2.5">
              <NoteIcon className="mt-0.5 size-4 shrink-0 text-success" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium" dir="auto">
                  {p.name}
                </div>
                <div className="line-clamp-2 text-[12px] text-muted" dir="auto">
                  {p.text}
                </div>
              </div>
              <IconButton size="sm" label={t("prompts.edit")} onClick={() => setEditing(p)}>
                <Pencil className="size-3.5" />
              </IconButton>
              <IconButton size="sm" label={t("prompts.delete")} onClick={() => void remove(p)}>
                <Trash2 className="size-3.5" />
              </IconButton>
            </div>
          ),
        )}
        {editing && !prompts.some((p) => p.id === editing.id) && <Editor start={editing} onDone={save} />}
        {!editing && prompts.length < MAX_PROMPTS && (
          <Button size="sm" onClick={() => setEditing({ id: newId(), name: "", text: "" })}>
            <Plus className="size-3.5" />
            {t("prompts.add")}
          </Button>
        )}
      </div>
    </section>
  );
}
