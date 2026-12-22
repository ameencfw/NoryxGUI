import { useState } from "react";
import { useT } from "@/i18n";
import { ACCENTS, PALETTES, useSettings, type Accent, type Palette as AppPalette, type Settings, type Theme } from "@/store/settings";
import { native, type AssetSlot } from "@/lib/native";
import { assetFile, cssFamily } from "../AppBackground";
import {
  Brush,
  Code,
  FileSearch,
  ImagePlus,
  Layers,
  MonitorIcon,
  Palette,
  RefreshCw,
  SunIcon,
  TextSize,
  ThemeIcon,
  Trash2,
} from "@/components/icons";
import { Button, Field, IconLabel, Input, Select, cx } from "../ui";
import { toast } from "../feedback";

export const ACCENT_SWATCH: Record<Accent, string> = {
  violet: "#8b5cf6",
  blue: "#3b82f6",
  teal: "#14b8a6",
  green: "#22c55e",
  amber: "#f59e0b",
  orange: "#f97316",
  rose: "#f43f5e",
  red: "#ef4444",
};

/** Each palette's editor background and accent, as a small two-tone dot. */
const PALETTE_SWATCH: Record<AppPalette, [string, string]> = {
  noryx: ["#111215", "#a685ff"],
  modern: ["#1f1f1f", "#0078d4"],
  vscode2026: ["#121314", "#297aa0"],
};

function PaletteDot({ palette }: { palette: AppPalette }) {
  const [bg, accent] = PALETTE_SWATCH[palette];
  return (
    <span
      className="inline-block size-3.5 rounded-full border border-border-strong"
      style={{ background: `linear-gradient(135deg, ${bg} 50%, ${accent} 50%)` }}
    />
  );
}

const UI_FONTS = ["Segoe UI", "Arial", "Verdana", "Tahoma", "Trebuchet MS", "Georgia", "Calibri", "Bahnschrift"];
const CODE_FONTS = ["Cascadia Code", "Cascadia Mono", "Consolas", "Courier New", "Lucida Console"];
const CUSTOM = "__custom__";

function Section({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mb-6">
      <h3 className="mb-1 flex items-center gap-1.5 text-[12px] font-medium tracking-wide text-faint uppercase">
        <span className="text-accent [&>svg]:size-3.5">{icon}</span>
        {title}
      </h3>
      <div className="divide-y divide-border">{children}</div>
    </section>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  onChange: (v: number) => void;
}) {
  return (
    <span className="flex items-center gap-3">
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-40 accent-[var(--accent)]"
      />
      <span className="w-12 text-end text-[12px] text-muted tabular-nums">
        {value}
        {unit}
      </span>
    </span>
  );
}

/** Font names installed on this computer, when the WebView allows reading them. */
type LocalFont = { family: string };
async function installedFonts(): Promise<string[] | null> {
  const q = (window as unknown as { queryLocalFonts?: () => Promise<LocalFont[]> }).queryLocalFonts;
  if (!q) return null;
  try {
    const fonts = await q();
    return [...new Set(fonts.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
  } catch {
    return null;
  }
}

/** Opens the native picker for a slot. The file never passes through the page as a path. */
export async function importInto(slot: AssetSlot): Promise<string | null> {
  const file = await native.importAsset(slot);
  return file ? `${file}#${Date.now()}` : null;
}

function FontPicker({
  kind,
  name,
  file,
  presets,
  installed,
}: {
  kind: "ui" | "code";
  name: string;
  file: string;
  presets: string[];
  installed: string[] | null;
}) {
  const t = useT();
  const set = useSettings((s) => s.set);
  const nameKey: keyof Settings = kind === "ui" ? "fontUi" : "fontCode";
  const fileKey: keyof Settings = kind === "ui" ? "fontUiFile" : "fontCodeFile";
  const slot: AssetSlot = kind === "ui" ? "font-ui" : "font-code";
  const list = installed ?? presets;
  const [custom, setCustom] = useState(!!name && !list.includes(name));
  const [draft, setDraft] = useState(name);
  const value = file ? "__file__" : custom ? CUSTOM : name;

  const options = [
    { value: "", label: t("customize.fontDefault"), icon: <TextSize /> },
    ...list.map((f) => ({ value: f, label: f, icon: <span style={{ fontFamily: cssFamily(f) }}>Aa</span> })),
    { value: CUSTOM, label: t("customize.fontCustom"), icon: <Brush /> },
    ...(file ? [{ value: "__file__", label: t("customize.fontFromFile"), icon: <FileSearch /> }] : []),
  ];

  const loadFile = async () => {
    try {
      const stored = await importInto(slot);
      if (stored) set({ [fileKey]: stored } as Partial<Settings>);
    } catch (e) {
      toast(String((e as Error)?.message ?? e), "error");
    }
  };

  const removeFile = async () => {
    await native.removeAsset(slot).catch(() => {});
    set({ [fileKey]: "" } as Partial<Settings>);
  };

  return (
    <div className="py-3.5">
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0">
          <div className="text-sm font-medium">
            <IconLabel icon={kind === "ui" ? <TextSize /> : <Code />} text={t(kind === "ui" ? "customize.fontUi" : "customize.fontCode")} />
          </div>
          <div className="mt-0.5 text-[13px] text-muted">{t(kind === "ui" ? "customize.fontUiHint" : "customize.fontCodeHint")}</div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Select
            label={t(kind === "ui" ? "customize.fontUi" : "customize.fontCode")}
            value={value}
            searchable
            onChange={(v) => {
              if (v === "__file__") return;
              if (file) void removeFile();
              if (v === CUSTOM) {
                setCustom(true);
                return;
              }
              setCustom(false);
              setDraft(v);
              set({ [nameKey]: v } as Partial<Settings>);
            }}
            options={options}
            className="max-w-52"
          />
        </div>
      </div>
      {custom && !file && (
        <div className="mt-2.5 flex gap-2">
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => set({ [nameKey]: draft.trim() } as Partial<Settings>)}
            onKeyDown={(e) => e.key === "Enter" && set({ [nameKey]: draft.trim() } as Partial<Settings>)}
            placeholder={t("customize.fontNamePlaceholder")}
            aria-label={t("customize.fontName")}
          />
        </div>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" onClick={() => void loadFile()}>
          <FileSearch className="size-3.5" />
          {t(file ? "customize.replaceFont" : "customize.loadFont")}
        </Button>
        {file && (
          <Button size="sm" variant="ghost" onClick={() => void removeFile()}>
            <Trash2 className="size-3.5" />
            {t("customize.removeFont", { name: assetFile(file) })}
          </Button>
        )}
      </div>
      <div
        className="mt-2.5 truncate rounded-lg bg-subtle px-3 py-2 text-[14px]"
        style={{ fontFamily: kind === "ui" ? "var(--font-sans)" : "var(--font-mono)" }}
        dir="auto"
      >
        {kind === "ui" ? t("customize.previewUi") : "const answer = 42; // 0O 1lI"}
      </div>
    </div>
  );
}

export default function CustomizeTab() {
  const t = useT();
  const s = useSettings();
  const [installed, setInstalled] = useState<string[] | null>(null);
  const [scanning, setScanning] = useState(false);

  const pickImage = async () => {
    try {
      const stored = await importInto("background");
      if (stored) s.set({ bgImage: stored });
    } catch (e) {
      toast(String((e as Error)?.message ?? e), "error");
    }
  };

  const removeImage = async () => {
    await native.removeAsset("background").catch(() => {});
    s.set({ bgImage: "" });
  };

  const scanFonts = async () => {
    setScanning(true);
    const list = await installedFonts();
    setScanning(false);
    if (list?.length) setInstalled(list);
    else toast(t("customize.scanUnavailable"));
  };

  return (
    <>
      <Section icon={<Brush />} title={t("settings.appearance")}>
        <Field label={<IconLabel icon={<ThemeIcon />} text={t("settings.theme")} />}>
          <Select<Theme>
            label={t("settings.theme")}
            value={s.theme}
            onChange={(v) => s.set({ theme: v })}
            options={[
              { value: "system", label: t("settings.themeSystem"), icon: <MonitorIcon /> },
              { value: "light", label: t("settings.themeLight"), icon: <SunIcon /> },
              { value: "dark", label: t("settings.themeDark"), icon: <ThemeIcon /> },
            ]}
          />
        </Field>
        <Field label={<IconLabel icon={<Palette />} text={t("customize.palette")} />} hint={t("customize.paletteHint")}>
          <Select<AppPalette>
            label={t("customize.palette")}
            value={s.palette}
            onChange={(v) => s.set({ palette: v })}
            options={PALETTES.map((p) => ({ value: p, label: t(`customize.paletteName.${p}`), icon: <PaletteDot palette={p} /> }))}
          />
        </Field>
        {s.palette === "noryx" && (
          <Field label={<IconLabel icon={<Palette />} text={t("settings.accent")} />} hint={t("settings.accentHint")}>
            <div className="flex flex-wrap justify-end gap-2" role="radiogroup" aria-label={t("settings.accent")}>
              {ACCENTS.map((a) => (
                <button
                  key={a}
                  type="button"
                  role="radio"
                  aria-checked={s.accent === a}
                  aria-label={t(`settings.accentName.${a}`)}
                  title={t(`settings.accentName.${a}`)}
                  onClick={() => s.set({ accent: a })}
                  className={cx(
                    "size-7 rounded-full border-2 transition-transform hover:scale-110",
                    s.accent === a ? "border-fg" : "border-transparent",
                  )}
                  style={{ background: ACCENT_SWATCH[a] }}
                />
              ))}
            </div>
          </Field>
        )}
      </Section>

      <Section icon={<ImagePlus />} title={t("customize.background")}>
        <Field
          label={<IconLabel icon={<ImagePlus />} text={t("customize.image")} />}
          hint={s.bgImage ? t("customize.imageSet") : t("customize.imageHint")}
        >
          <span className="flex gap-2">
            <Button size="sm" onClick={() => void pickImage()}>
              <FileSearch className="size-3.5" />
              {t(s.bgImage ? "customize.changeImage" : "customize.chooseImage")}
            </Button>
            {s.bgImage && (
              <Button size="sm" variant="ghost" onClick={() => void removeImage()}>
                <Trash2 className="size-3.5" />
                {t("customize.remove")}
              </Button>
            )}
          </span>
        </Field>
        {s.bgImage && (
          <>
            <Field label={<IconLabel icon={<Layers />} text={t("customize.fit")} />}>
              <Select
                label={t("customize.fit")}
                value={s.bgFit}
                onChange={(v) => s.set({ bgFit: v })}
                options={[
                  { value: "cover", label: t("customize.fitCover") },
                  { value: "contain", label: t("customize.fitContain") },
                  { value: "tile", label: t("customize.fitTile") },
                ]}
              />
            </Field>
            <Field label={<IconLabel icon={<Layers />} text={t("customize.blur")} />}>
              <Slider label={t("customize.blur")} value={s.bgBlur} min={0} max={30} unit="px" onChange={(v) => s.set({ bgBlur: v })} />
            </Field>
          </>
        )}
      </Section>

      {s.bgImage && (
        <Section icon={<Layers />} title={t("customize.overlay")}>
          <Field label={<IconLabel icon={<Palette />} text={t("customize.overlayColor")} />} hint={t("customize.overlayColorHint")}>
            <span className="flex items-center gap-2">
              <input
                type="color"
                value={s.overlayColor || (document.documentElement.classList.contains("dark") ? "#111215" : "#ffffff")}
                onChange={(e) => s.set({ overlayColor: e.target.value })}
                aria-label={t("customize.overlayColor")}
                className="h-7 w-10 cursor-pointer rounded-md border border-border bg-transparent"
              />
              <Button size="sm" variant="ghost" disabled={!s.overlayColor} onClick={() => s.set({ overlayColor: "" })}>
                <RefreshCw className="size-3.5" />
                {t("customize.themeColor")}
              </Button>
            </span>
          </Field>
          <Field label={<IconLabel icon={<Layers />} text={t("customize.overlayStrength")} />} hint={t("customize.overlayStrengthHint")}>
            <Slider
              label={t("customize.overlayStrength")}
              value={s.overlayOpacity}
              min={0}
              max={100}
              unit="%"
              onChange={(v) => s.set({ overlayOpacity: v })}
            />
          </Field>
        </Section>
      )}

      <Section icon={<TextSize />} title={t("customize.fonts")}>
        <FontPicker kind="ui" name={s.fontUi} file={s.fontUiFile} presets={UI_FONTS} installed={installed} />
        <FontPicker kind="code" name={s.fontCode} file={s.fontCodeFile} presets={CODE_FONTS} installed={installed} />
        <div className="flex items-center justify-between gap-4 py-3.5">
          <span className="text-[13px] text-muted">{t(installed ? "customize.scanned" : "customize.scanHint", { count: installed?.length ?? 0 })}</span>
          <Button size="sm" variant="ghost" loading={scanning} onClick={() => void scanFonts()}>
            <RefreshCw className="size-3.5" />
            {t("customize.scan")}
          </Button>
        </div>
      </Section>
    </>
  );
}
