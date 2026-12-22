// Single icon set for the whole app: Iconsax (https://iconsax.io, MIT) via `iconsax-react`.
// Components import semantic names from here, so swapping a glyph happens in one place.
//
// React 19 ignores `defaultProps` on forwardRef components, which is how iconsax-react
// sets its default color and variant, so every icon is wrapped to pass them explicitly.

import { forwardRef, type ComponentType, type SVGProps } from "react";
import {
  Add,
  Archive as IxArchive,
  ArchiveMinus,
  ArrowDown as IxArrowDown,
  ArrowDown2,
  ArrowUp2,
  ArrowLeft as IxArrowLeft,
  ArrowRight as IxArrowRight,
  ArrowRight2,
  ArrowRotateLeft,
  ArrowSwapVertical,
  ArrowUp as IxArrowUp,
  Book1,
  Chart,
  ClipboardText,
  Clock as IxClock,
  Code1,
  CloseCircle,
  CloudConnection,
  Coin1,
  Command,
  CommandSquare,
  Copy as IxCopy,
  Cpu as IxCpu,
  Danger,
  DocumentText,
  Edit,
  Edit2,
  ExportSquare,
  DocumentUpload,
  Eye as IxEye,
  Folder as IxFolder,
  FolderAdd,
  FolderOpen as IxFolderOpen,
  GalleryAdd,
  Global,
  Import,
  InfoCircle,
  Key,
  Keyboard as IxKeyboard,
  Lamp,
  Login,
  Magicpen,
  Message,
  MessageAdd,
  MessageQuestion,
  More,
  Paperclip2,
  Bookmark,
  Refresh,
  SearchNormal1,
  SearchStatus,
  Setting2,
  Setting3,
  Setting4,
  ShieldSearch,
  SidebarLeft,
  SidebarRight,
  Speedometer,
  Star1,
  StarSlash,
  Stop,
  TaskSquare,
  TickCircle,
  Timer1,
  Translate,
  Trash,
  Warning2,
  WifiSquare,
  Moon as IxMoon,
  Sun1 as IxSun1,
  Brush2 as IxBrush2,
  Colorfilter as IxColorfilter,
  Flash as IxFlash,
  Text as IxText,
  TextalignLeft as IxTextalignLeft,
  RowVertical as IxRowVertical,
  Layer as IxLayer,
  MagicStar as IxMagicStar,
  Repeat as IxRepeat,
  Monitor as IxMonitor,
  Driver as IxDriver,
  Activity as IxActivity,
  Lock as IxLock,
  ShieldTick as IxShieldTick,
  EyeSlash as IxEyeSlash,
  Element3 as IxElement3,
  Status as IxStatus,
  MessageText1 as IxMessageText1,
  Send2 as IxSend2,
  Diagram as IxDiagram,
  Hierarchy as IxHierarchy,
  Notification as IxNotification,
  Scroll as IxScroll,
  Category2 as IxCategory2,
  Map1 as IxMap1,
  Flag as IxFlag,
  Share as IxShare,
  Note1 as IxNote1,
  User as IxUser,
  CloudAdd as IxCloudAdd,
} from "iconsax-react";

type Variant = "Linear" | "Outline" | "Broken" | "Bold" | "Bulk" | "TwoTone";

export type IconProps = Omit<SVGProps<SVGSVGElement>, "ref"> & { variant?: Variant; color?: string };
export type Icon = ComponentType<IconProps>;

type IconsaxComponent = ComponentType<
  Omit<SVGProps<SVGSVGElement>, "ref"> & { variant?: Variant; color?: string; size?: string | number }
>;

function wrap(Base: IconsaxComponent, defaults: { variant?: Variant; className?: string } = {}): Icon {
  const Wrapped = forwardRef<SVGSVGElement, IconProps>(function Icon(
    { variant, color = "currentColor", className, ...rest },
    ref,
  ) {
    const Comp = Base as unknown as ComponentType<Record<string, unknown>>;
    return (
      <Comp
        ref={ref}
        variant={variant ?? defaults.variant ?? "Linear"}
        color={color}
        size="1em"
        aria-hidden={rest["aria-label"] ? undefined : true}
        className={[defaults.className, className].filter(Boolean).join(" ") || undefined}
        {...rest}
      />
    );
  });
  return Wrapped as unknown as Icon;
}

// Navigation & layout
export const PanelLeftClose = wrap(SidebarLeft);
export const PanelLeftOpen = wrap(SidebarRight);
export const ChevronDown = wrap(ArrowDown2);
export const ChevronUp = wrap(ArrowUp2);
export const ChevronRight = wrap(ArrowRight2);
export const ChevronsUpDown = wrap(ArrowSwapVertical);
export const ArrowDown = wrap(IxArrowDown);
export const ArrowUp = wrap(IxArrowUp);
export const ArrowLeft = wrap(IxArrowLeft);
export const ArrowRight = wrap(IxArrowRight);
export const ExternalLink = wrap(ExportSquare);
export const MoreHorizontal = wrap(More);
export const X = wrap(Add, { className: "rotate-45" });
export const Plus = wrap(Add);

// Actions
export const SquarePen = wrap(MessageAdd);
export const Search = wrap(SearchNormal1);
export const Copy = wrap(IxCopy);
export const Pencil = wrap(Edit2);
export const Trash2 = wrap(Trash);
export const RotateCcw = wrap(ArrowRotateLeft);
export const RefreshCw = wrap(Refresh);
export const Download = wrap(Import);
export const Upload = wrap(DocumentUpload);
export const Paperclip = wrap(Paperclip2);
export const Pin = wrap(Bookmark);
export const ImagePlus = wrap(GalleryAdd);
export const Square = wrap(Stop, { variant: "Bold" });
export const LogIn = wrap(Login);
export const Archive = wrap(IxArchive);
export const ArchiveRestore = wrap(ArchiveMinus);
export const Star = wrap(Star1);
export const Flag = wrap(IxFlag);
export const Share = wrap(IxShare);
export const NoteIcon = wrap(IxNote1);
export const UserIcon = wrap(IxUser);
export const CloudIcon = wrap(IxCloudAdd);
export const StarOff = wrap(StarSlash);

// Status
export const Check = wrap(TickCircle);
export const CheckCircle2 = wrap(TickCircle, { variant: "Bold" });
export const XCircle = wrap(CloseCircle, { variant: "Bold" });
export const AlertCircle = wrap(Warning2);
export const AlertTriangle = wrap(Danger);
export const Info = wrap(InfoCircle);
export const WifiOff = wrap(WifiSquare);
export const ShieldQuestion = wrap(ShieldSearch);
export const MessageCircleQuestion = wrap(MessageQuestion);
export const CircleHelp = wrap(MessageQuestion);

// Objects
export const Folder = wrap(IxFolder);
export const FolderOpen = wrap(IxFolderOpen);
export const FolderPlus = wrap(FolderAdd);
export const FileText = wrap(DocumentText);
export const FilePen = wrap(Edit);
export const FileSearch = wrap(SearchStatus);
export const ScrollText = wrap(ClipboardText);
export const Terminal = wrap(CommandSquare);
export const Globe = wrap(Global);
export const ListChecks = wrap(TaskSquare);
export const Wrench = wrap(Setting3);
export const KeyRound = wrap(Key);
export const Cpu = wrap(IxCpu);
export const Bot = wrap(Command);
export const Brain = wrap(Lamp);
export const Sparkles = wrap(Magicpen);
export const Eye = wrap(IxEye);
export const MessageSquare = wrap(Message);
export const Languages = wrap(Translate);
export const Keyboard = wrap(IxKeyboard);
export const Settings = wrap(Setting2);
export const Settings2 = wrap(Setting4);
export const Gauge = wrap(Speedometer);
export const Plug = wrap(CloudConnection);

export const Code = wrap(Code1);

// Settings, setup and actions
export const ThemeIcon = wrap(IxMoon);
export const SunIcon = wrap(IxSun1);
export const Palette = wrap(IxColorfilter);
export const Brush = wrap(IxBrush2);
export const Startup = wrap(IxFlash);
export const TextSize = wrap(IxText);
export const WrapText = wrap(IxTextalignLeft);
export const Rows = wrap(IxRowVertical);
export const Layers = wrap(IxLayer);
export const Magic = wrap(IxMagicStar);
export const Restore = wrap(IxRepeat);
export const MonitorIcon = wrap(IxMonitor);
export const Server = wrap(IxDriver);
export const Pulse = wrap(IxActivity);
export const LockIcon = wrap(IxLock);
export const ShieldCheck = wrap(IxShieldTick);
export const EyeOff = wrap(IxEyeSlash);
export const Grid = wrap(IxElement3);
export const StatusIcon = wrap(IxStatus);
export const ChatText = wrap(IxMessageText1);
export const SendIcon = wrap(IxSend2);
export const DiagramIcon = wrap(IxDiagram);
export const Tree = wrap(IxHierarchy);
export const Bell = wrap(IxNotification);
export const ScrollIcon = wrap(IxScroll);
export const Categories = wrap(IxCategory2);

/** Icon for an OpenCode agent: Build writes code, Plan maps things out, Explore searches. */
export const PlanIcon = wrap(IxMap1);
export function agentIcon(id: string | undefined): Icon {
  switch ((id ?? "").toLowerCase()) {
    case "build":
      return Code;
    case "plan":
      return PlanIcon;
    case "explore":
      return Search;
    default:
      return Bot;
  }
}

// Usage & time
export const Tokens = wrap(Chart);
export const Cost = wrap(Coin1);
export const Clock = wrap(IxClock);
export const Timer = wrap(Timer1);
export const Book = wrap(Book1);

/** Indeterminate spinner (an arc), kept separate from the icon set. */
export function Loader2({ className, ...rest }: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" width="1em" height="1em" aria-hidden className={className} {...rest}>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".2" strokeWidth="2.5" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

/** Brand marks (not part of Iconsax). */
export function DiscordIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden className={className}>
      <path d="M20.32 4.37A19.8 19.8 0 0 0 15.4 2.85a.07.07 0 0 0-.08.04c-.21.38-.45.87-.61 1.25a18.3 18.3 0 0 0-5.49 0 12.6 12.6 0 0 0-.62-1.25.08.08 0 0 0-.08-.04 19.7 19.7 0 0 0-4.92 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.06 19.9 19.9 0 0 0 6 3.03.08.08 0 0 0 .08-.03c.46-.63.87-1.3 1.23-1.99a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.87-.89.08.08 0 0 1-.01-.13l.37-.29a.07.07 0 0 1 .08-.01c3.93 1.79 8.18 1.79 12.06 0a.07.07 0 0 1 .08.01l.37.29a.08.08 0 0 1-.01.13c-.6.35-1.22.65-1.87.89a.08.08 0 0 0-.04.11c.36.7.78 1.36 1.23 1.99a.08.08 0 0 0 .08.03 19.8 19.8 0 0 0 6-3.03.08.08 0 0 0 .03-.06c.5-5.18-.84-9.67-3.55-13.66a.06.06 0 0 0-.03-.03ZM8.02 15.33c-1.18 0-2.16-1.09-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.33-.96 2.42-2.16 2.42Zm7.97 0c-1.18 0-2.15-1.09-2.15-2.42 0-1.33.95-2.42 2.15-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.33-.95 2.42-2.16 2.42Z" />
    </svg>
  );
}

export function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden className={className}>
      <path d="M12 .3a12 12 0 0 0-3.8 23.38c.6.12.83-.26.83-.57L9 21.07c-3.34.72-4.04-1.61-4.04-1.61-.55-1.39-1.34-1.76-1.34-1.76-1.08-.74.09-.73.09-.73 1.2.09 1.83 1.24 1.83 1.24 1.07 1.83 2.81 1.3 3.5 1 .1-.78.42-1.31.76-1.61-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.14-.3-.54-1.52.1-3.18 0 0 1-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.28-1.55 3.29-1.23 3.29-1.23.64 1.66.24 2.88.12 3.18a4.65 4.65 0 0 1 1.23 3.22c0 4.61-2.8 5.63-5.48 5.92.42.36.81 1.1.81 2.22l-.01 3.29c0 .31.2.69.82.57A12 12 0 0 0 12 .3Z" />
    </svg>
  );
}

/** Git branch (VS Code's source control icon). */
export function GitBranch({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" className={className} aria-hidden>
      <circle cx="6" cy="5" r="2.2" />
      <circle cx="6" cy="19" r="2.2" />
      <circle cx="18" cy="8" r="2.2" />
      <path d="M6 7.2v9.6M18 10.2c0 4-4.5 3.8-10.4 7" />
    </svg>
  );
}

/** Two panes side by side (split editor). */
export function Columns({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" className={className} aria-hidden>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M12 4v16" />
    </svg>
  );
}

/** "@" sign for mentions. */
export function AtSign({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" className={className} aria-hidden>
      <circle cx="12" cy="12" r="3.6" />
      <path d="M15.6 8.6v4.6a2.6 2.6 0 0 0 5.2 0V12a8.8 8.8 0 1 0-3.5 7" />
    </svg>
  );
}
