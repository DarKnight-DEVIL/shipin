import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// The Terms exist in two places: the published page (src/app/terms/page.tsx)
// and the machine copy (public/terms-of-service.md). When the page was fixed
// to describe the Refund Policy's real promise, the markdown kept the stale
// wording, so the two documents told different stories. These tests keep the
// two in sync: same section numbers, same titles, and none of the contact
// details or generator attributions we retired.

const markdownPath = path.join(
  __dirname,
  "..",
  "..",
  "..",
  "public",
  "terms-of-service.md"
);

const markdownSource = fs.readFileSync(markdownPath, "utf8");

const pagePath = path.join(__dirname, "page.tsx");
const pageSource = fs.readFileSync(pagePath, "utf8");

// Extract markdown section headings (## N. Title)
const markdownHeadings = markdownSource
  .split("\n")
  .filter((line) => /^## \d+\./.test(line))
  .map((line) => {
    const match = line.match(/^## (\d+)\. (.*)/);
    return { number: parseInt(match![1], 10), title: match![2].trim() };
  });

// Extract page.tsx section headings (id="..." with <h2>N. Title</h2>)
const pageHeadingRegex =
  /id="([^"]+)"[^>]*>\s*<h2[^>]*>\s*(\d+)\. (.+?)<\/h2>/gs;
const pageHeadings: Array<{ id: string; number: number; title: string }> = [];
let match: RegExpExecArray | null;

while ((match = pageHeadingRegex.exec(pageSource)) !== null) {
  pageHeadings.push({
    id: match![1],
    number: parseInt(match![2], 10),
    title: match![3].trim(),
  });
}

const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

const markdownMap = new Map(markdownHeadings.map((h) => [h.number, h.title]));
const pageMap = new Map(pageHeadings.map((h) => [h.number, h.title]));

describe("terms section consistency", () => {
  it("markdown headings match page.tsx headings by number and title", () => {
    expect(Array.from(markdownMap.keys())).toEqual(Array.from(pageMap.keys()));

    for (const number of markdownMap.keys()) {
      expect(normalize(markdownMap.get(number)!)).toBe(
        normalize(pageMap.get(number)!)
      );
    }
  });

  it("numbers every section 1 through 20 without gaps", () => {
    expect(Array.from(markdownMap.keys())).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1)
    );
  });
});

describe("terms retired statements stay retired", () => {
  const sources = [
    ["markdown", markdownSource],
    ["page", pageSource],
  ] as const;

  // The generator attribution, the old Mumbai contact block and the old
  // support address must not come back through either document.
  const banned = [/termly/i, /support@shipin\.co/i, /andheri/i, /6823 4567/];

  for (const [name, source] of sources) {
    it(`keeps retired content out of the ${name}`, () => {
      for (const pattern of banned) {
        expect(source).not.toMatch(pattern);
      }
    });
  }

  it("keeps the docs free of internal admin-area machinery", () => {
    // Admin tooling is not customer-facing; the policies stopped describing
    // it and the Terms must not reintroduce it.
    for (const [, source] of sources) {
      expect(source).not.toMatch(/shipin_admin_mfa/i);
      expect(source).not.toMatch(/administrator/i);
    }
  });

  it("carries the carrier disclosure required for the data-sharing story", () => {
    for (const [, source] of sources) {
      expect(source).toMatch(/carriers\s+receive\s+the\s+recipient/i);
    }
  });

  it("quotes the same consumer-rights carve-out in both documents", () => {
    for (const [, source] of sources) {
      expect(source).toMatch(/non-waivable\s+consumer\s+rights/i);
    }
  });

  it("quotes the same consumer-rights carve-out in both documents", () => {
    for (const [, source] of sources) {
      expect(source).toMatch(/non-waivable\s+consumer\s+rights/i);
    }
  });

  it("carries the shipping commitments adopted from the delivery policy", () => {
    for (const [, source] of sources) {
      // EU/UK 30-day delivery period and the delay-notification promise.
      expect(source).toMatch(
        /within\s+30\s+days\s+after\s+the\s+day\s+we\s+accept\s+your/i
      );
      expect(source).toMatch(
        /advise\s+you\s+of\s+a\s+revised\s+estimated\s+date/i
      );
      // Destinations are hedged, not "worldwide".
      expect(source).toMatch(
        /wide\s+range\s+of\s+international\s+destinations/i
      );
      expect(source).not.toMatch(/free shipping/i);
    }
  });

  it("carries the refund contract as the owner set it", () => {
    for (const [, source] of sources) {
      expect(source).toMatch(/everything\s+we\s+received\s+is\s+refunded/i);
      expect(source).toMatch(/transaction\s+fee\s+PayPal\s+itself\s+retains/i);
      expect(source).toMatch(/their\s+return\s+window\s+is\s+still\s+open/i);
      expect(source).toMatch(
        /compensation\s+comes\s+from\s+the\s+carrier,\s+not\s+from\s+ShipIN/i
      );
      expect(source).not.toMatch(
        /refunded in full, including the service fee/i
      );
    }
  });
});
