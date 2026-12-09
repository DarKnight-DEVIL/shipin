import type { Address } from "@/types/address";

/**
 * Draft autosave for the new-request form.
 *
 * A purchase request is the longest form in the app: up to three items with
 * names and store URLs, notes, and service choices. Losing it to an accidental
 * refresh or a closed tab is the worst data-loss moment a customer can hit
 * here, and the form had no persistence at all.
 *
 * The draft lives in the customer's own browser (localStorage, key below), is
 * never sent anywhere, and is cleared when the request is submitted or the
 * customer discards it. The cookie policy discloses the key.
 *
 * Everything read back is sanitized: the form data is untrusted the moment it
 * is on disk, so the reader validates shape, clamps quantities, caps the item
 * count at the same MAX_ITEMS the form enforces, and drops items that have
 * neither a name nor a URL.
 */

export const REQUEST_DRAFT_KEY = "shipin_request_draft:v1";

export type RequestDraftItem = {
  name: string;
  url: string;
  quantity: number;
};

export type RequestDraft = {
  items: RequestDraftItem[];
  notes: string;
  inspection: "none" | "standard" | "detailed";
  shippingPreference: "auto" | "approval" | "hold";
  selectedAddressId?: string | null;
};

export const DRAFT_MAX_ITEMS = 3;

const INSPECTION_VALUES = ["none", "standard", "detailed"] as const;
const SHIPPING_VALUES = ["auto", "approval", "hold"] as const;

const NOTES_MAX_LENGTH = 2000;

/** True when the draft holds anything a customer would mourn losing. */
export function draftHasContent(draft: RequestDraft): boolean {
  return (
    draft.items.some((item) => item.name.trim() || item.url.trim()) ||
    draft.notes.trim().length > 0
  );
}

function clampQuantity(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.min(99, Math.max(1, Math.round(n)));
}

function asString(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.slice(0, maxLength) : "";
}

function pickOption<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T
): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/**
 * Parse an unknown stored value into a RequestDraft, or null when nothing
 * usable is stored. Never throws: storage contents are untrusted.
 */
export function sanitizeRequestDraft(value: unknown): RequestDraft | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;

  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items: RequestDraftItem[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const name = asString(item.name, 300).trim();
    const url = asString(item.url, 2000).trim();
    if (!name && !url) continue;
    items.push({
      name,
      url,
      quantity: clampQuantity(item.quantity),
    });
    if (items.length >= DRAFT_MAX_ITEMS) break;
  }

  const notes = asString(raw.notes, NOTES_MAX_LENGTH);
  const inspection = pickOption(
    raw.inspection,
    INSPECTION_VALUES,
    "standard" as const
  );
  const shippingPreference = pickOption(
    raw.shippingPreference,
    SHIPPING_VALUES,
    "approval" as const
  );
  const selectedAddressId =
    typeof raw.selectedAddressId === "string" && raw.selectedAddressId
      ? raw.selectedAddressId
      : null;

  const draft: RequestDraft = {
    items: items.length > 0 ? items : [{ name: "", url: "", quantity: 1 }],
    notes,
    inspection,
    shippingPreference,
    selectedAddressId,
  };

  return draftHasContent(draft) ? draft : null;
}

function safeStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    // Privacy mode or storage disabled: the form simply does not autosave.
    return null;
  }
}

export function readRequestDraft(
  storage?: Storage | null
): RequestDraft | null {
  const store = storage === undefined ? safeStorage() : storage;
  if (!store) return null;
  try {
    const raw = store.getItem(REQUEST_DRAFT_KEY);
    if (!raw) return null;
    return sanitizeRequestDraft(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeRequestDraft(
  draft: RequestDraft,
  storage?: Storage | null
): void {
  const store = storage === undefined ? safeStorage() : storage;
  if (!store) return;
  try {
    if (draftHasContent(draft)) {
      store.setItem(REQUEST_DRAFT_KEY, JSON.stringify(draft));
    } else {
      store.removeItem(REQUEST_DRAFT_KEY);
    }
  } catch {
    // Quota exceeded or storage refused: autosave is best-effort by design.
  }
}

export function clearRequestDraft(storage?: Storage | null): void {
  const store = storage === undefined ? safeStorage() : storage;
  if (!store) return;
  try {
    store.removeItem(REQUEST_DRAFT_KEY);
  } catch {
    // Nothing to do; the next successful write overwrites it anyway.
  }
}

/** Re-link a stored address id to a live address, or drop the selection. */
export function matchDraftAddress(
  draft: RequestDraft | null,
  addresses: Address[]
): Address | null {
  if (!draft?.selectedAddressId) return null;
  return addresses.find((a) => a.id === draft.selectedAddressId) ?? null;
}

/**
 * Build the savable snapshot from live form state. Quantity falls back to 1
 * for an in-progress row so a half-typed stepper value cannot store as NaN.
 */
export function buildRequestDraft(input: {
  items: RequestDraftItem[];
  notes: string;
  inspection: RequestDraft["inspection"];
  shippingPreference: RequestDraft["shippingPreference"];
  selectedAddress: { id: string } | null;
}): RequestDraft {
  return {
    items: input.items.map((item) => ({
      name: asString(item.name, 300),
      url: asString(item.url, 2000),
      quantity: clampQuantity(item.quantity),
    })),
    notes: asString(input.notes, NOTES_MAX_LENGTH),
    inspection: input.inspection,
    shippingPreference: input.shippingPreference,
    selectedAddressId: input.selectedAddress?.id ?? null,
  };
}
