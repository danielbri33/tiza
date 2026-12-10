"use client";

import {
  CalendarCheck,
  ChartColumn,
  FileText,
  Sheet,
  Video,
  CalendarDays,
  CalendarPlus,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Ellipsis,
  House,
  HandCoins,
  FolderOpen,
  ReceiptText,
  LayoutDashboard,
  type LucideIcon,
  Undo2,
  Settings2,
  ShieldCheck,
  UserPlus,
  Users,
  Wallet,
  FileSpreadsheet,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";

import { isActive, type NavIcon, type NavSection } from "./nav-items";

const ICONS: Record<NavIcon, LucideIcon> = {
  panel: LayoutDashboard,
  admin: Settings2,
  invite: UserPlus,
  groups: Users,
  calendar: CalendarDays,
  booking: CalendarPlus,
  attendance: ClipboardCheck,
  billing: Wallet,
  classes: CalendarCheck,
  availability: Clock,
  home: House,
  security: ShieldCheck,
  refunds: Undo2,
  delinquency: HandCoins,
  payroll: ReceiptText,
  materials: FolderOpen,
  assignments: ClipboardList,
  progress: ChartColumn,
  reports: FileText,
  online: Video,
  integrations: Sheet,
  excel: FileSpreadsheet,
};

/** Menú lateral (escritorio). */
export function SidebarNav({ sections }: { sections: NavSection[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Menú principal" className="flex flex-col gap-5">
      {sections.map((section) => (
        <div key={section.title} className="flex flex-col gap-1">
          <p className="px-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {section.title}
          </p>
          <ul className="flex flex-col gap-0.5">
            {section.items.map((item) => {
              const Icon = ICONS[item.icon];
              const active = isActive(item.href, pathname);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors",
                      "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                      active && "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
                    )}
                  >
                    <Icon aria-hidden className="size-4 shrink-0" />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Barra inferior (celular): hasta 5 accesos; si hay más, 4 y "Más" con el resto. */
export function BottomNav({ sections }: { sections: NavSection[] }) {
  const pathname = usePathname();
  const all = sections.flatMap((s) => s.items);
  // Caben 5 botones: si hay más, 4 + "Más" con el resto.
  const visible = all.length > 5 ? all.slice(0, 4) : all;
  const rest = all.length > 5 ? all.slice(4) : [];
  // Guarda en qué página se abrió: al navegar a otra queda cerrado solo.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const restActive = rest.some((item) => isActive(item.href, pathname));

  // Escape cierra el menú.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpenOn(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const itemClass = (active: boolean) =>
    cn(
      "flex min-h-14 w-full flex-col items-center justify-center gap-1 px-1 text-xs text-muted-foreground",
      "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
      active && "font-medium text-primary",
    );

  return (
    <nav
      aria-label="Menú principal"
      className="fixed inset-x-0 bottom-0 z-20 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
    >
      {open && (
        <ul id="more-menu" className="flex flex-col border-b py-1">
          {rest.map((item) => {
            const Icon = ICONS[item.icon];
            const active = isActive(item.href, pathname);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-12 items-center gap-3 px-5 text-sm",
                    "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                    active && "font-medium text-primary",
                  )}
                >
                  <Icon aria-hidden className="size-5" />
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <ul
        className="grid"
        style={{
          gridTemplateColumns: `repeat(${visible.length + (rest.length ? 1 : 0)}, minmax(0, 1fr))`,
        }}
      >
        {visible.map((item) => {
          const Icon = ICONS[item.icon];
          const active = isActive(item.href, pathname);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={itemClass(active)}
              >
                <Icon aria-hidden className="size-5" />
                <span className="truncate">{item.label}</span>
              </Link>
            </li>
          );
        })}
        {rest.length > 0 && (
          <li>
            <button
              type="button"
              aria-expanded={open}
              aria-controls="more-menu"
              onClick={() => setOpenOn(open ? null : pathname)}
              className={itemClass(restActive)}
            >
              <Ellipsis aria-hidden className="size-5" />
              <span>Más</span>
            </button>
          </li>
        )}
      </ul>
    </nav>
  );
}
