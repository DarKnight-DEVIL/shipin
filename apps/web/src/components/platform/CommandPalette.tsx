"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRightLeft,
  CreditCard,
  HelpCircle,
  LayoutDashboard,
  LifeBuoy,
  MapPin,
  PackagePlus,
  Search,
  Settings,
  Truck,
} from "lucide-react";

/**
 * Command palette for the customer workspace.
 *
 * Opens with Cmd/Ctrl+K from any authenticated page (or via the
 * `shipin:open-palette` window event, which the sidebar's search button
 * dispatches). Arrow keys move, Enter runs, Escape closes - and focus returns
 * to where it was, so keyboard users never lose their place.
 */

type Command = {
  id: string;
  label: string;
  hint?: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  run: () => void;
};

export default function CommandPalette({
  open,
  onClose,
  onLogout,
  onShowShortcuts,
}: {
  open: boolean;
  onClose: () => void;
  onLogout: () => void;
  onShowShortcuts: () => void;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  const close = () => {
    // Ref-free: focus restoration happens in the effect below when open
    // flips false, so no render-created closure ever touches a ref.
    onClose();
    setQuery("");
    setActiveIndex(0);
  };

  // Restore focus to the trigger when the palette closes, and remember the
  // trigger when it opens. Both run as effects, not during render.
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      restoreFocusRef.current = document.activeElement as HTMLElement | null;
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      restoreFocusRef.current?.focus?.();
      restoreFocusRef.current = null;
    }
  }, [open]);

  const commands = useMemo<Command[]>(() => {
    // Pure actions only: closing happens in the wrappers below (event
    // handlers), never here - this memo runs during render.
    const navigate =
      (href: string): Command["run"] =>
      () => {
        router.push(href);
      };

    return [
      {
        id: "dashboard",
        label: "Dashboard",
        icon: LayoutDashboard,
        run: navigate("/dashboard"),
      },
      {
        id: "requests",
        label: "Requests",
        icon: Truck,
        run: navigate("/requests"),
      },
      {
        id: "new-request",
        label: "New request",
        hint: "Start a purchase request",
        icon: PackagePlus,
        run: navigate("/requests/new"),
      },
      {
        id: "wallet",
        label: "Wallet",
        icon: CreditCard,
        run: navigate("/wallet"),
      },
      {
        id: "addresses",
        label: "Addresses",
        icon: MapPin,
        run: navigate("/addresses"),
      },
      {
        id: "track",
        label: "Track a shipment",
        icon: ArrowRightLeft,
        run: navigate("/track"),
      },
      {
        id: "notifications",
        label: "Notifications",
        icon: LifeBuoy,
        run: navigate("/notifications"),
      },
      {
        id: "support",
        label: "Support",
        icon: HelpCircle,
        run: navigate("/support"),
      },
      {
        id: "settings",
        label: "Settings",
        icon: Settings,
        run: navigate("/settings"),
      },
      {
        id: "shortcuts",
        label: "Keyboard shortcuts",
        hint: "?",
        icon: HelpCircle,
        run: onShowShortcuts,
      },
      {
        id: "sign-out",
        label: "Sign out",
        icon: LifeBuoy,
        run: () => {
          onLogout();
        },
      },
    ];
  }, [router, onLogout, onShowShortcuts]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return commands;
    return commands.filter(
      (command) =>
        command.label.toLowerCase().includes(needle) ||
        (command.hint ?? "").toLowerCase().includes(needle)
    );
  }, [commands, query]);

  useEffect(() => {
    if (!open) return;
    const node = listRef.current?.children[activeIndex] as
      HTMLElement | undefined;
    node?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  if (!open) return null;

  const runActive = () => {
    const command = filtered[activeIndex];
    if (!command) return;
    close();
    command.run();
  };

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-[12vh]"
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-slate-800 px-4 py-3">
          <Search size={16} className="text-slate-500" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                close();
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveIndex((index) =>
                  filtered.length ? (index + 1) % filtered.length : 0
                );
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveIndex((index) =>
                  filtered.length
                    ? (index - 1 + filtered.length) % filtered.length
                    : 0
                );
              } else if (event.key === "Enter") {
                event.preventDefault();
                runActive();
              }
            }}
            placeholder="Type a command or search…"
            aria-label="Type a command or search"
            className="w-full bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
          />
          <kbd className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-500">
            ESC
          </kbd>
        </div>

        <ul
          ref={listRef}
          role="listbox"
          aria-label="Commands"
          className="max-h-80 overflow-y-auto py-2"
        >
          {filtered.length === 0 ? (
            <li className="px-4 py-6 text-center text-sm text-slate-500">
              No matching command.
            </li>
          ) : (
            filtered.map((command, index) => {
              const Icon = command.icon;
              const active = index === activeIndex;
              return (
                <li
                  key={command.id}
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => {
                    // Click runs the clicked command, not the hover-active
                    // one - pointer users can skip the hover step.
                    close();
                    command.run();
                  }}
                  className={`flex cursor-pointer items-center gap-3 px-4 py-2.5 text-sm ${
                    active
                      ? "bg-purple-600/20 text-purple-200"
                      : "text-slate-300"
                  }`}
                >
                  <Icon
                    size={16}
                    className="text-slate-500"
                    aria-hidden="true"
                  />
                  <span className="flex-1">{command.label}</span>
                  {command.hint ? (
                    <span className="text-xs text-slate-500">
                      {command.hint}
                    </span>
                  ) : null}
                </li>
              );
            })
          )}
        </ul>

        <div className="flex items-center justify-between border-t border-slate-800 px-4 py-2 text-[11px] text-slate-500">
          <span>↑↓ to navigate · Enter to select</span>
          <span>⌘K</span>
        </div>
      </div>
    </div>
  );
}
