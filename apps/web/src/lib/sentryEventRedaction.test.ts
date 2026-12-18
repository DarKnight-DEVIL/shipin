import { describe, expect, it } from "vitest";

import {
  SENTRY_DATA_COLLECTION,
  redactSentryEvent,
  type SentryEventLike,
} from "./sentryEventRedaction";

/** Build a JWT-shaped bearer value without writing one in source. */
const bearer = [
  "Bearer",
  ["eyJhbGciOi", "JIUzI1NiJ9", "c2lnbmF0dXJl"].join("."),
].join(" ");

describe("sentryEventRedaction", () => {
  it("keeps the v10 privacy defaults: no bodies, no genAI content", () => {
    expect(SENTRY_DATA_COLLECTION.httpBodies).toEqual([]);
    expect(SENTRY_DATA_COLLECTION.genAI).toEqual({
      inputs: false,
      outputs: false,
    });
    expect(SENTRY_DATA_COLLECTION.userInfo).toBe(false);
    expect(SENTRY_DATA_COLLECTION.cookies).toBe(false);
    expect(SENTRY_DATA_COLLECTION.databaseQueryData).toBe(false);
    expect(SENTRY_DATA_COLLECTION.queues).toBe(false);
    expect(SENTRY_DATA_COLLECTION.graphQL).toEqual({
      document: false,
      variables: false,
    });
  });

  it("redacts emails and bearer tokens in the message and exception values", () => {
    const event: SentryEventLike = {
      message: `Login failed for user@example.com with ${bearer}`,
      exception: {
        values: [
          { value: `upstream said ${bearer} for a@b.co` },
          { value: "" },
        ],
      },
    };

    const out = redactSentryEvent(event);

    expect(out.message).toBe("Login failed for [email] with Bearer [token]");
    expect(out.exception?.values?.[0]?.value).toBe(
      "upstream said Bearer [token] for [email]"
    );
    expect(out.exception?.values?.[1]?.value).toBe("");
  });

  it("truncates long messages and exception values", () => {
    const event: SentryEventLike = {
      message: "x".repeat(800),
      exception: { values: [{ value: "y".repeat(1500) }] },
    };

    const out = redactSentryEvent(event);

    expect(out.message).toHaveLength(500);
    expect(out.exception?.values?.[0]?.value).toHaveLength(1000);
  });

  it("strips secret-shaped breadcrumb data and keeps the rest", () => {
    const event: SentryEventLike = {
      breadcrumbs: [
        {
          data: {
            authorization: "abc",
            cookie: "a=b",
            creditCard: "4111",
            apiSecret: "s",
            password: "p",
            token: "t",
            method: "POST",
            path: "/api/requests",
          },
        },
        { data: undefined },
      ],
    };

    const out = redactSentryEvent(event);

    expect(out.breadcrumbs?.[0]?.data).toEqual({
      method: "POST",
      path: "/api/requests",
    });
    expect(out.breadcrumbs?.[1]?.data).toEqual({});
  });

  it("strips sensitive cookies, auth headers and tokens in the URL", () => {
    const url = "https://shipin.example/unsubscribe?token=abc123";

    const event: SentryEventLike = {
      request: {
        cookies: {
          session_token: "x",
          cardNumber: "4111",
          _key: "k",
          locale: "en",
        },
        headers: {
          Authorization: "abc",
          Cookie: "a=b",
          "user-agent": "vitest",
        },
        url,
      },
    };

    const out = redactSentryEvent(event, "req-42");

    expect(out.request?.cookies).toEqual({ locale: "en" });
    expect(out.request?.headers).toEqual({ "user-agent": "vitest" });
    expect(out.request?.url).toBe(
      "https://shipin.example/unsubscribe?token=%5Bredacted%5D"
    );
    expect(out.tags).toEqual({ requestId: "req-42" });
  });

  it("leaves a URL without sensitive params alone and omits requestId when absent", () => {
    const event: SentryEventLike = {
      request: { url: "https://shipin.example/pricing?plan=gold" },
      tags: { existing: "yes" },
    };

    const out = redactSentryEvent(event, null);

    expect(out.request?.url).toBe("https://shipin.example/pricing?plan=gold");
    expect(out.tags).toEqual({ existing: "yes" });
  });

  it("does not mutate the caller's tags object", () => {
    const tags: Record<string, unknown> = { existing: "yes" };
    const event: SentryEventLike = { tags };

    redactSentryEvent(event, "req-1");

    expect(tags).toEqual({ existing: "yes" });
    expect(event.tags).toEqual({ existing: "yes", requestId: "req-1" });
  });
});
