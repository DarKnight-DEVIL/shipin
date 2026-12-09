import { describe, expect, it, beforeEach } from "vitest";
import {
  REQUEST_DRAFT_KEY,
  buildRequestDraft,
  clearRequestDraft,
  draftHasContent,
  matchDraftAddress,
  readRequestDraft,
  sanitizeRequestDraft,
  writeRequestDraft,
} from "./requestDraft";

/** In-memory Storage stand-in; the browser Storage shape minus persistence. */
function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

const fullDraft = {
  items: [{ name: "Kurma", url: "https://store.example/kurma", quantity: 2 }],
  notes: "Please check the expiry date",
  inspection: "detailed" as const,
  shippingPreference: "hold" as const,
  selectedAddressId: "addr_1",
};

describe("requestDraft", () => {
  let storage: Storage;
  beforeEach(() => {
    storage = memoryStorage();
  });

  it("round-trips a draft through the storage key", () => {
    writeRequestDraft(fullDraft, storage);

    const read = readRequestDraft(storage);
    expect(read).not.toBeNull();
    expect(read?.items).toEqual(fullDraft.items);
    expect(read?.notes).toBe(fullDraft.notes);
    expect(read?.inspection).toBe("detailed");
    expect(read?.shippingPreference).toBe("hold");
    expect(read?.selectedAddressId).toBe("addr_1");
  });

  it("stores nothing when the form is effectively empty, and clears", () => {
    const empty = buildRequestDraft({
      items: [{ name: "", url: "", quantity: 1 }],
      notes: "   ",
      inspection: "standard",
      shippingPreference: "approval",
      selectedAddress: null,
    });

    writeRequestDraft(empty, storage);
    expect(storage.getItem(REQUEST_DRAFT_KEY)).toBeNull();

    storage.setItem(REQUEST_DRAFT_KEY, '{"items":[]}');
    clearRequestDraft(storage);
    expect(storage.getItem(REQUEST_DRAFT_KEY)).toBeNull();
  });

  it("sanitizes untrusted storage contents", () => {
    const hostile = {
      items: [
        { name: "X".repeat(150) + "Pad", url: 42, quantity: "3" },
        { name: "", url: "" },
        { name: "x".repeat(500), url: "https://ok.example/x", quantity: 1e9 },
        "not-an-object",
        { name: "after cap", url: "https://ok.example/y", quantity: 1 },
      ],
      notes: { evil: true },
      inspection: "telepathy",
      shippingPreference: null,
      selectedAddressId: 7,
    };

    const draft = sanitizeRequestDraft(hostile);

    expect(draft).not.toBeNull();
    expect(draft?.items).toHaveLength(3);
    expect(draft?.items[0]).toEqual({
      name: expect.any(String),
      url: "",
      quantity: 3,
    });
    expect(draft?.items[1].name).toHaveLength(300);
    expect(draft?.items[1].quantity).toBe(99);
    expect(draft?.notes).toBe("");
    expect(draft?.inspection).toBe("standard");
    expect(draft?.shippingPreference).toBe("approval");
    expect(draft?.selectedAddressId).toBeNull();
  });

  it("returns null for garbage and empty drafts", () => {
    expect(sanitizeRequestDraft(null)).toBeNull();
    expect(sanitizeRequestDraft("junk")).toBeNull();
    expect(
      sanitizeRequestDraft({
        items: [{ name: "", url: "", quantity: 1 }],
        notes: "",
      })
    ).toBeNull();
    expect(readRequestDraft(storage)).toBeNull();

    storage.setItem(REQUEST_DRAFT_KEY, "{not json");
    expect(readRequestDraft(storage)).toBeNull();
  });

  it("reports content so the page knows whether a draft is worth restoring", () => {
    expect(draftHasContent(fullDraft)).toBe(true);
    expect(
      draftHasContent({
        items: [{ name: "", url: "", quantity: 1 }],
        notes: "",
        inspection: "standard",
        shippingPreference: "approval",
      })
    ).toBe(false);
    // A half-filled row alone counts: the customer typed the store URL.
    expect(
      draftHasContent({
        items: [{ name: "", url: "https://store.example/x", quantity: 1 }],
        notes: "",
        inspection: "standard",
        shippingPreference: "approval",
      })
    ).toBe(true);
  });

  it("re-links a stored address only when it still exists", () => {
    const addresses = [
      { id: "addr_1", label: "Home" },
      { id: "addr_2", label: "Work" },
    ] as never[];

    expect(matchDraftAddress(fullDraft as never, addresses)).toEqual(
      addresses[0]
    );
    expect(
      matchDraftAddress(
        { ...fullDraft, selectedAddressId: "addr_gone" } as never,
        addresses
      )
    ).toBeNull();
    expect(matchDraftAddress(null, addresses)).toBeNull();
  });

  it("tolerates storage that throws (privacy mode, quota)", () => {
    const throwing: Storage = {
      ...memoryStorage(),
      setItem: () => {
        throw new Error("quota");
      },
      getItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };

    expect(() => writeRequestDraft(fullDraft, throwing)).not.toThrow();
    expect(() => clearRequestDraft(throwing)).not.toThrow();
    expect(readRequestDraft(throwing)).toBeNull();
  });
});
