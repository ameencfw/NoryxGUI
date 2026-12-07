import { BRAND } from "@/config/brand";

export function Logo({ className = "size-7" }: { className?: string }) {
  return <img src="/logo.png" alt={BRAND.name} className={`${className} rounded-[22%] object-cover`} draggable={false} />;
}
