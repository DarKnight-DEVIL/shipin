// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  getIdToken: vi.fn(),
  getAppCheckToken: vi.fn(),
}));

vi.mock("@/lib/firebase", () => ({
  auth: { currentUser: { getIdToken: mocks.getIdToken } },
  getAppCheckToken: mocks.getAppCheckToken,
}));

// The gallery only needs a plain img for these assertions; the optimizer is not
// part of the request under test.
vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} />
  ),
}));

import InspectionPhotoGallery from "./InspectionPhotoGallery";

const fetchMock = vi.fn();
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  consoleError = vi
    .spyOn(console, "error")
    .mockImplementation(() => undefined);
  fetchMock.mockReset().mockResolvedValue({
    ok: true,
    json: async () => ({
      success: true,
      urls: { "inspection/req-1/a.jpg": "https://r2.example/a.jpg" },
    }),
  });
  vi.stubGlobal("fetch", fetchMock);
  mocks.getIdToken.mockReset().mockResolvedValue("id-token");
  mocks.getAppCheckToken.mockReset().mockResolvedValue("app-check-token");
});

describe("InspectionPhotoGallery — the request the panel sends", () => {
  it("posts the keys with the bearer token and App Check, and no MFA header", async () => {
    render(
      <InspectionPhotoGallery
        photos={["inspection/req-1/a.jpg", "inspection/req-1/b.jpg"]}
      />
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const [url, init] = fetchMock.mock.calls[0] as [
      string,
      RequestInit & { headers: Record<string, string> },
    ];

    expect(url).toBe("/api/r2/view");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      "Content-Type": "application/json",
      Authorization: "Bearer id-token",
      "X-Firebase-AppCheck": "app-check-token",
    });
    /*
     * Elevation travels in the `shipin_admin_mfa` cookie, which a same-origin
     * fetch attaches by default (the panel sets no `credentials`), so the panel
     * has no code to send. If this ever became a header requirement, every
     * photo load would need a TOTP code.
     */
    expect(init.headers).not.toHaveProperty("x-mfa-totp");
    expect(init.headers).not.toHaveProperty("x-mfa-backup");
    // One request for the whole gallery, so the server runs the gate once.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(init.body).toBe(
      JSON.stringify({
        keys: ["inspection/req-1/a.jpg", "inspection/req-1/b.jpg"],
      })
    );

    await waitFor(() =>
      expect(screen.getByAltText("Warehouse inspection")).toBeTruthy()
    );
  });

  it("asks for second-factor verification instead of claiming there are no photos", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({
        success: false,
        error: "Multi-factor authentication required.",
        code: "MFA_REQUIRED",
      }),
    });

    render(<InspectionPhotoGallery photos={["inspection/req-1/a.jpg"]} />);

    await waitFor(() =>
      expect(
        screen.getByText(/Verify your second factor to view these photos/i)
      ).toBeTruthy()
    );

    expect(screen.queryByText("No inspection photos")).toBeNull();
  });

  it("does not ask for a second factor when the refusal has no MFA code", async () => {
    // A refusal that verifying cannot fix (a stranger's key, a deleted request)
    // must not send the admin looking for their authenticator.
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ success: false, error: "Request not found." }),
    });

    const { container } = render(
      <InspectionPhotoGallery photos={["inspection/req-1/a.jpg"]} />
    );

    await waitFor(() => expect(consoleError).toHaveBeenCalled());
    expect(container.querySelectorAll("img")).toHaveLength(0);

    expect(
      screen.queryByText(/Verify your second factor to view these photos/i)
    ).toBeNull();
  });

  it("sends no App Check header when the SDK returns no token", async () => {
    mocks.getAppCheckToken.mockResolvedValue(null);

    render(<InspectionPhotoGallery photos={["inspection/req-1/a.jpg"]} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const [, init] = fetchMock.mock.calls[0] as [
      string,
      { headers: Record<string, string> },
    ];

    expect(init.headers).not.toHaveProperty("X-Firebase-AppCheck");
    expect(init.headers.Authorization).toBe("Bearer id-token");
  });
});
