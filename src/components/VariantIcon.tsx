import { Brain, Magic } from "./icons";

/** Reasoning level per variant id, 0 (none) to 4 (max). Unknown ids get a generic icon. */
const LEVELS: Record<string, number> = {
  none: 0,
  minimal: 1,
  low: 1,
  medium: 2,
  high: 3,
  xhigh: 4,
  max: 4,
};

export function variantLabel(id: string): string {
  return id.charAt(0).toUpperCase() + id.slice(1);
}

/**
 * Signal-style bars showing how much reasoning a variant uses.
 * `undefined` is the model's default variant.
 */
export function VariantIcon({ variant, className }: { variant?: string; className?: string }) {
  if (variant === undefined) return <Magic className={className} />;
  const level = LEVELS[variant.toLowerCase()];
  if (level === undefined) return <Brain className={className} />;
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <rect
          key={i}
          x={1.5 + i * 3.5}
          y={11 - i * 3}
          width={2.5}
          height={3.5 + i * 3}
          rx={1}
          opacity={i < level ? 1 : 0.25}
        />
      ))}
    </svg>
  );
}
