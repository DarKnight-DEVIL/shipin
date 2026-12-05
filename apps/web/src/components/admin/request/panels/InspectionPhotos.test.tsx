// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  getIdToken: vi.fn(),
  getAppCheckToken: vi.fn(),
  adminApi: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/firebase", () => ({
  auth: { currentUser: { getIdToken: mocks.getIdToken } },
  getAppCheckToken: mocks.getAppCheckToken,
}));

vi.mock("@/lib/adminApiClient", () => ({
  adminApi: mocks.adminApi,
}));

vi.mock("sonner", () => ({ toast: mocks.toast }));

import InspectionPhotos from "./InspectionPhotos";

const fetchMock = vi.fn();

const photo = () =>
  new File([new Uint8Array([0xff, 0xd8, 0xff, 1])], "box.jpg", {
    type: "image/jpeg",
  });

async function uploadOneFile() {
  const { container } = render(
    <InspectionPhotos requestId="req-1" onUploadSuccess={vi.fn()} />
  );

  const input = container.querySelector('input[type="file"]');
  expect(input).toBeTruthy();

  fireEvent.change(input as HTMLInputElement, { target: { files: [photo()] } });
  fireEvent.click(screen.getByRole("button", { name: "Upload Photos" }));

  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
}

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue({
    ok: true,
    json: async () => ({ success: true, key: "inspection/req-1/uuid-1.jpg" }),
  });
  vi.stubGlobal("fetch", fetchMock);
  mocks.getIdToken.mockReset().mockResolvedValue("id-token");
  mocks.getAppCheckToken.mockReset().mockResolvedValue("app-check-token");
  mocks.adminApi.mockReset().mockResolvedValue(undefined);
  for (const fn of Object.values(mocks.toast)) fn.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("InspectionPhotos — the request the panel sends", () => {
  it("posts multipart with file and requestId, the bearer token and App Check", async () => {
    await uploadOneFile();

    const [url, init] = fetchMock.mock.calls[0] as [
      string,
      RequestInit & { headers: Record<string, string> },
    ];

    expect(url).toBe("/api/r2/upload");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer id-token",
      "X-Firebase-AppCheck": "app-check-token",
    });
    /*
     * The MFA proof is the `shipin_admin_mfa` cookie this same-origin fetch
     * carries by default; the panel sends no code, so the upload route must keep
     * accepting the elevated session for admins who use an authenticator app.
     */
    expect(init.headers).not.toHaveProperty("x-mfa-totp");
    expect(init.headers).not.toHaveProperty("x-mfa-backup");

    const form = init.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get("requestId")).toBe("req-1");
    const file = form.get("file");
    expect(file).toBeInstanceOf(File);
    expect((file as File).name).toBe("box.jpg");
    expect((file as File).type).toBe("image/jpeg");

    // The object key the route returns is what gets stored on the request.
    await waitFor(() =>
      expect(mocks.adminApi).toHaveBeenCalledWith(
        "/api/admin/requests/req-1/warehouse/inspection/photos",
        expect.objectContaining({
          method: "POST",
          body: expect.objectContaining({
            url: "inspection/req-1/uuid-1.jpg",
          }),
        })
      )
    );
  });

  it("sends no App Check header when the SDK returns no token", async () => {
    mocks.getAppCheckToken.mockResolvedValue(null);

    await uploadOneFile();

    const [, init] = fetchMock.mock.calls[0] as [
      string,
      { headers: Record<string, string> },
    ];

    expect(init.headers).not.toHaveProperty("X-Firebase-AppCheck");
    expect(init.headers.Authorization).toBe("Bearer id-token");
  });
});

describe("InspectionPhotos — a batch of photos", () => {
  it("uploads several photos at once instead of one after another", async () => {
    let inFlight = 0;
    let peak = 0;

    fetchMock.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      // Long enough for the other workers to start while this one is open.
      await new Promise((resolve) => setTimeout(resolve, 10));
      inFlight -= 1;

      return {
        ok: true,
        json: async () => ({
          success: true,
          key: `inspection/req-1/${peak}.jpg`,
        }),
      };
    });

    const { container } = render(
      <InspectionPhotos requestId="req-1" onUploadSuccess={vi.fn()} />
    );

    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: {
        files: [photo(), photo(), photo(), photo(), photo(), photo()],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Upload Photos" }));

    await waitFor(() => expect(mocks.adminApi).toHaveBeenCalledTimes(6));

    // Six sequential round trips would leave the peak at one.
    expect(peak).toBeGreaterThan(1);
    // Bounded, so a large selection cannot open a connection per file.
    expect(peak).toBeLessThanOrEqual(3);
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });
});
