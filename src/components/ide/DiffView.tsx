// Side-by-side diff of one file, opened from the source control view. Left: the committed
// (or staged) text. Right: the staged (or current) text. For a file of a commit in the
// history: before the commit against the commit. Both sides are read-only.

import { useEffect, useRef, useState } from "react";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { MergeView } from "@codemirror/merge";
import { useT } from "@/i18n";
import { useEditor } from "@/store/editor";
import { useSettings } from "@/store/settings";
import { git, ws, baseName } from "@/lib/workspace";
import { IconButton, Spinner } from "../ui";
import { FilePen, X } from "../icons";
import { FileIcon } from "./FileIcon";
import { editorLook, languageFor } from "./CodeEditor";

type CommitRef = { hash: string; short: string; subject: string; old?: string | null };

export default function DiffView({ path, staged, commit }: { path: string; staged: boolean; commit?: CommitRef }) {
  const t = useT();
  const root = useEditor((s) => s.root);
  const fontSize = useSettings((s) => s.editorFontSize);
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let view: MergeView | null = null;
    let live = true;
    setLoading(true);
    setError("");
    (async () => {
      // Staged: last commit against the index. Unstaged: the index against the file on disk.
      // A commit: its parent against the commit (a new or deleted file has one empty side).
      let before: string | null;
      let after: string | null;
      if (commit) {
        before = await git.showAt(root, `${commit.hash}^`, commit.old ?? path);
        after = (await git.showAt(root, commit.hash, path)) ?? (before != null ? "" : null);
        before ??= "";
      } else if (staged) {
        before = await git.head(root, path);
        after = await git.index(root, path);
      } else {
        before = (await git.index(root, path)) ?? (await git.head(root, path));
        const f = await ws.read(root, path);
        after = f.kind === "text" ? (f.text ?? "") : null;
      }
      if (!live) return;
      if (after == null) {
        setError(t("scm.noDiff"));
        setLoading(false);
        return;
      }
      const lang = await languageFor(path);
      if (!live || !host.current) return;
      const ext = (): Extension[] => [
        editorLook,
        lang,
        lineNumbers(),
        EditorView.editable.of(false),
        EditorState.readOnly.of(true),
        EditorView.theme({ ".cm-scroller": { fontSize: `${fontSize}px`, lineHeight: "1.5" } }),
      ];
      view = new MergeView({
        a: { doc: before ?? "", extensions: ext() },
        b: { doc: after, extensions: ext() },
        parent: host.current,
        highlightChanges: true,
        gutter: true,
        collapseUnchanged: { margin: 3, minSize: 6 },
      });
      setLoading(false);
    })().catch((e) => {
      if (live) {
        setError(String(e));
        setLoading(false);
      }
    });
    return () => {
      live = false;
      view?.destroy();
    };
  }, [root, path, staged, commit, fontSize, t]);

  // Escape closes the diff.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && useEditor.setState({ diff: null });
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-[35px] shrink-0 items-center gap-1.5 border-b border-border ps-4 pe-2 text-[13px]">
        <FileIcon name={baseName(path)} />
        <span className="truncate">{baseName(path)}</span>
        <span className="truncate text-muted" title={commit?.subject}>
          {commit ? `${commit.short} · ${commit.subject}` : staged ? t("scm.diffStaged") : t("scm.diffWorking")}
        </span>
        <span className="flex-1" />
        <IconButton
          size="sm"
          label={t("scm.openFile")}
          onClick={() => {
            useEditor.setState({ diff: null });
            void useEditor
              .getState()
              .open(path)
              .catch(() => {});
          }}
        >
          <FilePen className="size-3.5" />
        </IconButton>
        <IconButton size="sm" label={t("common.close")} onClick={() => useEditor.setState({ diff: null })}>
          <X className="size-3.5" />
        </IconButton>
      </div>
      {loading && (
        <div className="grid flex-1 place-items-center">
          <Spinner className="size-4" />
        </div>
      )}
      {error && <p className="p-4 text-[13px] text-muted">{error}</p>}
      <div ref={host} className="ide-diff min-h-0 flex-1 overflow-hidden" />
    </div>
  );
}
