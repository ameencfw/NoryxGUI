// What the IDE window shows while it loads: the outline of its own layout (activity bar,
// file tree, tabs, code lines, status bar) with a soft shimmer moving across, in VS Code's
// colors. The real editor fades in over the same places, so nothing jumps.

const TREE = [70, 54, 62, 80, 46, 58, 66, 50, 74, 42, 60, 52];
const CODE: [number, number][] = [
  [0, 38],
  [0, 52],
  [0, 0],
  [0, 64],
  [1, 48],
  [1, 70],
  [2, 40],
  [2, 56],
  [1, 30],
  [0, 12],
  [0, 0],
  [0, 58],
  [1, 44],
  [1, 62],
  [0, 10],
];

function readWidth() {
  try {
    const n = Number(localStorage.getItem("noryx-ide-explorer-width"));
    return n >= 160 && n <= 600 ? n : 260;
  } catch {
    return 260;
  }
}

export default function IdeSplash() {
  const width = readWidth();
  return (
    <div className="ide-window ide-splash flex h-full bg-bg" role="status" aria-busy="true">
      <div className="ide-activity flex w-12 shrink-0 flex-col items-center gap-3 pt-3">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className="ide-skel size-6 rounded" style={{ animationDelay: `${i * 60}ms` }} />
        ))}
      </div>
      <div className="ide-sidebar flex shrink-0 flex-col gap-2 px-4 pt-3" style={{ width }}>
        <span className="ide-skel h-2.5 w-20 rounded" />
        <span className="ide-skel mt-2 h-3 w-28 rounded" />
        {TREE.map((w, i) => (
          <span
            key={i}
            className="ide-skel h-3 rounded"
            style={{ width: `${w}%`, marginInlineStart: (i % 4 === 0 ? 0 : 14) + (i % 5 === 2 ? 14 : 0), animationDelay: `${i * 40}ms` }}
          />
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="ide-tabbar flex h-[35px] shrink-0 items-end gap-px">
          <span className="ide-tab ide-tab-active flex h-full w-36 items-center px-3">
            <span className="ide-skel h-3 w-full rounded" />
          </span>
          <span className="ide-tab flex h-full w-28 items-center px-3">
            <span className="ide-skel h-3 w-full rounded opacity-60" />
          </span>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-[9px] px-4 pt-4">
          {CODE.map(([indent, w], i) => (
            <div key={i} className="flex h-3 items-center gap-4">
              <span className="ide-skel h-2.5 w-5 shrink-0 rounded opacity-50" />
              {w > 0 && (
                <span
                  className="ide-skel h-3 rounded"
                  style={{ width: `${w}%`, marginInlineStart: indent * 24, animationDelay: `${i * 35}ms` }}
                />
              )}
            </div>
          ))}
        </div>
        <div className="ide-status h-[22px] shrink-0" />
      </div>
    </div>
  );
}
