// @vitest-environment happy-dom

import { beforeEach, describe, expect, it } from "vitest";

import { restoreTypedWork, snapshotTypedWork } from "./formDrafts";

beforeEach(() => {
  document.body.innerHTML = "";
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/requests/new");
});

describe("formDrafts", () => {
  it("captures and restores typed fields on the same page", () => {
    document.body.innerHTML = `
      <form data-session-draft>
        <input name="url" value="https://example.com/item" />
        <textarea name="notes">Handle with care</textarea>
        <input name="empty" value="" />
      </form>`;

    expect(snapshotTypedWork()).toBe(2);

    const url = document.querySelector<HTMLInputElement>('input[name="url"]')!;
    const notes = document.querySelector<HTMLTextAreaElement>("textarea")!;
    url.value = "";
    notes.value = "";

    expect(restoreTypedWork()).toBe(2);
    expect(url.value).toBe("https://example.com/item");
    expect(notes.value).toBe("Handle with care");
  });

  it("never stores passwords or blank fields", () => {
    document.body.innerHTML = `
      <form data-session-draft>
        <input name="password" type="password" value="hunter2" />
        <input name="empty" value="" />
        <input name="email" value="buyer@example.com" />
      </form>`;

    snapshotTypedWork();

    const raw = window.sessionStorage.getItem(
      "shipin:session-draft:/requests/new"
    );
    expect(raw).toContain("buyer@example.com");
    expect(raw).not.toContain("hunter2");
    expect(raw).not.toContain('"empty"');
  });

  it("ignores fields outside an opted-in form", () => {
    document.body.innerHTML = `
      <input name="search" value="not saved" />
      <form><input name="unopted" value="also not saved" /></form>
      <form data-session-draft><input name="kept" value="saved" /></form>`;

    expect(snapshotTypedWork()).toBe(1);

    const raw = window.sessionStorage.getItem(
      "shipin:session-draft:/requests/new"
    );
    expect(raw).toContain("saved");
    expect(raw).not.toContain("not saved");
  });

  it("never captures payment or card fields, even when opted in", () => {
    document.body.innerHTML = `
      <form data-session-draft>
        <input name="recipientName" value="Ada" />
        <input name="cardNumber" value="4242424242424242" />
        <input name="cvv" value="123" />
        <input autocomplete="cc-exp" value="12/30" />
        <input name="iban" value="DE89370400440532013000" />
      </form>`;

    expect(snapshotTypedWork()).toBe(1);

    const raw = window.sessionStorage.getItem(
      "shipin:session-draft:/requests/new"
    );
    expect(raw).toContain("Ada");
    expect(raw).not.toContain("4242");
    expect(raw).not.toContain('"123"');
    expect(raw).not.toContain("DE89");
  });

  it("keeps the snapshot until a form actually restores it", () => {
    document.body.innerHTML = `
      <form data-session-draft><input name="city" value="Pune" /></form>`;
    expect(snapshotTypedWork()).toBe(1);

    // The page mounts before the modal's form exists.
    document.body.innerHTML = `<div id="page"></div>`;
    expect(restoreTypedWork()).toBe(0);
    expect(
      window.sessionStorage.getItem("shipin:session-draft:/requests/new")
    ).not.toBeNull();

    // The form appears later and takes the draft.
    document.body.innerHTML = `
      <form data-session-draft><input name="city" value="" /></form>`;
    expect(restoreTypedWork()).toBe(1);
    expect(document.querySelector("input")!.value).toBe("Pune");
    expect(
      window.sessionStorage.getItem("shipin:session-draft:/requests/new")
    ).toBeNull();
  });

  it("does not overwrite a field the user has retyped", () => {
    document.body.innerHTML = `<form data-session-draft><input name="url" value="old" /></form>`;
    snapshotTypedWork();

    const url = document.querySelector<HTMLInputElement>('input[name="url"]')!;
    url.value = "fresh";

    expect(restoreTypedWork()).toBe(0);
    expect(url.value).toBe("fresh");
  });
});
