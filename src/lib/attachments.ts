import type { OutgoingAttachment } from "@/store/chat";

/** OpenCode accepts attachments up to 20 MB each (PromptInput.FileAttachment). */
export const SERVER_MAX_BYTES = 20 * 1024 * 1024;

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
export const PDF_TYPE = "application/pdf";

const TEXT_EXTENSIONS = new Set(
  (
    "txt md markdown mdx rst csv tsv log json jsonc json5 yaml yml toml ini cfg conf env xml html htm css scss sass less " +
    "js jsx mjs cjs ts tsx mts cts vue svelte astro py pyi rb php java kt kts scala go rs c h cc cpp cxx hpp hh cs fs " +
    "swift m mm dart lua pl r jl ex exs erl hs ml clj sql graphql gql proto sh bash zsh fish ps1 psm1 bat cmd " +
    "dockerfile makefile mk cmake gradle tf hcl nix zig v sol gitignore editorconfig lock"
  ).split(" "),
);

export type AttachmentKind = "image" | "pdf" | "text";

export function extensionOf(name: string) {
  const lower = name.toLowerCase();
  const base = lower.split(/[\\/]/).pop() ?? lower;
  if (!base.includes(".")) return base; // e.g. "Dockerfile", "Makefile"
  return base.split(".").pop() ?? "";
}

/** Classifies a file; returns null for unsupported formats. */
export function classify(name: string, mime: string): { kind: AttachmentKind; mime: string } | null {
  const ext = extensionOf(name);
  if (IMAGE_TYPES.includes(mime)) return { kind: "image", mime };
  const imageByExt: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
  if (imageByExt[ext]) return { kind: "image", mime: imageByExt[ext] };
  if (mime === PDF_TYPE || ext === "pdf") return { kind: "pdf", mime: PDF_TYPE };
  // Browsers guess odd types for source files (".ts" → video/mp2t), so trust the extension.
  if (TEXT_EXTENSIONS.has(ext)) return { kind: "text", mime: ext === "md" || ext === "markdown" ? "text/markdown" : "text/plain" };
  if (mime.startsWith("text/")) return { kind: "text", mime };
  return null;
}

export type AttachmentError =
  | { reason: "unsupported"; name: string }
  | { reason: "too-large"; name: string; limitMB: number }
  | { reason: "no-image-support"; name: string }
  | { reason: "no-pdf-support"; name: string }
  | { reason: "read-failed"; name: string };

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

export interface ModelInputs {
  image: boolean;
  pdf: boolean;
}

export async function prepareFiles(
  files: File[],
  limitMB: number,
  inputs: ModelInputs,
): Promise<{ ok: OutgoingAttachment[]; errors: AttachmentError[] }> {
  const ok: OutgoingAttachment[] = [];
  const errors: AttachmentError[] = [];
  const limit = Math.min(limitMB * 1024 * 1024, SERVER_MAX_BYTES);
  for (const file of files) {
    const name = file.name || (file.type.startsWith("image/") ? `pasted-image.${file.type.split("/")[1]}` : "file");
    const cls = classify(name, file.type);
    if (!cls) {
      errors.push({ reason: "unsupported", name });
      continue;
    }
    if (file.size > limit) {
      errors.push({ reason: "too-large", name, limitMB: Math.round(limit / 1024 / 1024) });
      continue;
    }
    if (cls.kind === "image" && !inputs.image) {
      errors.push({ reason: "no-image-support", name });
      continue;
    }
    if (cls.kind === "pdf" && !inputs.pdf) {
      errors.push({ reason: "no-pdf-support", name });
      continue;
    }
    try {
      const raw = await readAsDataUrl(file);
      // Normalise the data URL's MIME type to the classified one.
      const dataUrl = `data:${cls.mime};base64,${raw.split(",")[1] ?? ""}`;
      ok.push({ name, mime: cls.mime, dataUrl, size: file.size });
    } catch {
      errors.push({ reason: "read-failed", name });
    }
  }
  return { ok, errors };
}

export function isImage(mime: string) {
  return mime.startsWith("image/");
}
