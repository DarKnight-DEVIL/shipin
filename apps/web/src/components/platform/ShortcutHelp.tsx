"use client";

import Modal from "@/components/ui/Modal";

/**
 * The keyboard shortcut sheet.
 *
 * The app has three keyboard actions and no way to learn them: Cmd/Ctrl+K was
 * printed on the sidebar button, and `?` / Esc were undocumented. Pressing `?`
 * anywhere, or picking "Keyboard shortcuts" in the palette, shows this list.
 *
 * The list is deliberately short and holds only keys that work today - a sheet
 * that advertises a shortcut that does nothing is worse than no sheet.
 */
const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ["⌘", "K"], label: "Search and jump to a page" },
  { keys: ["?"], label: "Show this list" },
  { keys: ["Esc"], label: "Close a dialog" },
];

export default function ShortcutHelp({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal open={open} title="Keyboard shortcuts" onClose={onClose}>
      <dl className="space-y-3">
        {SHORTCUTS.map((shortcut) => (
          <div
            key={shortcut.label}
            className="flex items-center justify-between gap-4"
          >
            <dt className="text-[13px] text-[var(--foreground)]">
              {shortcut.label}
            </dt>
            <dd className="flex shrink-0 gap-1">
              {shortcut.keys.map((key) => (
                <kbd
                  key={key}
                  className="rounded border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--muted)]"
                >
                  {key}
                </kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>

      <p className="mt-4 text-[12px] leading-5 text-[var(--muted)]">
        On Windows and Linux, Ctrl+K opens search. The keys work from any page,
        except while you type in a field.
      </p>
    </Modal>
  );
}
