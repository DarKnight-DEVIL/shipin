/**
 * Typed-work snapshots for a session expiry.
 *
 * When the server stops accepting a session, whatever is in a participating
 * form is the user's work. This captures it into `sessionStorage` (tab-scoped,
 * gone when the tab closes) and puts it back when the same page renders after
 * signing in again.
 *
 * Scope is opt-in: only fields inside a `data-session-draft` element are
 * considered, so a page decides what may be persisted. Passwords, hidden and
 * file inputs are never captured, payment/card fields are always excluded, and
 * only non-empty values are stored.
 */

const PREFIX = "shipin:session-draft:";
const MAX_AGE_MS = 2 * 60 * 60 * 1000;

// Text fields only: a `<select>` always has a value, so "empty" cannot tell a
// default from a restored choice and it would be captured but never restored.
type FieldKind = HTMLInputElement | HTMLTextAreaElement;

type DraftEntry = {
  savedAt: number;
  fields: Record<string, string>;
};

export function sessionPageKey(
  pathname?: string,
  search?: string
): string {
  if (typeof window === "undefined") return "";
  return `${pathname ?? window.location.pathname}${
    search ?? window.location.search
  }`;
}

function storageKey(page: string): string {
  return `${PREFIX}${page}`;
}

function fieldKey(element: FieldKind, index: number): string {
  return (
    element.name ||
    element.id ||
    `${element.tagName.toLowerCase()}-${index}`
  );
}

// Card and payment fields are excluded even inside an opted-in form: a draft
// must never put a card number, CVV or bank detail into storage.
const PAYMENT_FIELD = /(card|cvv|cvc|expir|iban|routing|account[-_ ]?number|payment)/i;

function isPaymentField(element: FieldKind): boolean {
  const autocomplete = (
    element.getAttribute("autocomplete") ?? ""
  ).toLowerCase();
  if (autocomplete.startsWith("cc-")) return true;

  return PAYMENT_FIELD.test(`${element.name} ${element.id}`);
}

function isCapturable(element: FieldKind): boolean {
  // Opt-in only: without this a page would persist every field that happens to
  // be on screen, including ones it never designed to keep.
  if (!element.closest("[data-session-draft]")) return false;
  if (element.closest("[data-skip-session-draft]")) return false;
  if (isPaymentField(element)) return false;

  if (element instanceof HTMLInputElement) {
    const type = element.type;
    if (
      type === "password" ||
      type === "hidden" ||
      type === "file" ||
      type === "submit" ||
      type === "button" ||
      type === "reset" ||
      type === "image" ||
      type === "checkbox" ||
      type === "radio"
    ) {
      return false;
    }
  }

  return true;
}

function writeValue(element: FieldKind, value: string): void {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;

  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  setter?.call(element, value);

  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Capture the page's typed fields. Returns how many were stored. */
export function snapshotTypedWork(page = sessionPageKey()): number {
  if (typeof document === "undefined") return 0;

  const fields: Record<string, string> = {};
  const elements = Array.from(
    document.querySelectorAll<FieldKind>("input, textarea")
  );

  elements.forEach((element, index) => {
    if (!isCapturable(element)) return;
    if (!element.value) return;
    fields[fieldKey(element, index)] = element.value;
  });

  try {
    window.sessionStorage.setItem(
      storageKey(page),
      JSON.stringify({ savedAt: Date.now(), fields } satisfies DraftEntry)
    );
  } catch {
    // Private mode or a full quota: the modal still explains the expiry.
  }

  return Object.keys(fields).length;
}

/**
 * Put a snapshot back after sign-in. Only empty fields are filled, so a
 * freshly typed value always wins, and the snapshot is consumed once applied.
 */
export function restoreTypedWork(page = sessionPageKey()): number {
  if (typeof document === "undefined") return 0;

  let entry: DraftEntry;
  try {
    const raw = window.sessionStorage.getItem(storageKey(page));
    if (!raw) return 0;
    entry = JSON.parse(raw) as DraftEntry;
  } catch {
    return 0;
  }

  if (
    !entry ||
    typeof entry.savedAt !== "number" ||
    Date.now() - entry.savedAt > MAX_AGE_MS ||
    !entry.fields
  ) {
    window.sessionStorage.removeItem(storageKey(page));
    return 0;
  }

  let restored = 0;
  const elements = Array.from(
    document.querySelectorAll<FieldKind>("input, textarea")
  );

  elements.forEach((element, index) => {
    if (!isCapturable(element)) return;
    if (element.value) return;

    const value = entry.fields[fieldKey(element, index)];
    if (typeof value !== "string" || !value) return;

    writeValue(element, value);
    restored += 1;
  });

  // Consume the snapshot only when a form actually took it. A page can mount
  // before its form does — the address form lives inside a closed modal — and
  // deleting on "0 restored" is what threw that draft away.
  if (restored > 0) {
    window.sessionStorage.removeItem(storageKey(page));
  }

  return restored;
}
