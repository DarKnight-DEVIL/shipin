/**
 * GENERATED FILE - do not edit.
 *
 * App routes the build did not prerender, from `scripts/generate-dynamic-routes.mjs`
 * (wired into `build`). Only these may receive a per-request CSP nonce: a
 * prerendered page has its inline scripts baked in, so a nonce generated when its
 * HTML is served could never match them.
 *
 * Empty means every route is prerendered - the correct state for this app today,
 * not a missing mechanism. When a page starts using cookies()/headers(), or is
 * marked `force-dynamic`, it appears here on the next build and gets the tighter
 * policy automatically.
 */
export const DYNAMIC_APP_ROUTES: readonly string[] = [
  "/admin",
  "/admin/audit",
  "/admin/compliance/breaches",
  "/admin/dashboard",
  "/admin/purchasing",
  "/admin/requests",
  "/admin/requests/[requestId]",
  "/admin/security",
  "/admin/status",
  "/admin/support",
  "/admin/users",
  "/admin/wallet",
  "/admin/warehouse",
  "/admin/warehouse-inventory",
  "/payment/[id]",
  "/requests/[id]",
  "/requests/[id]/invoice",
  "/shipment/[id]",
  "/status",
  "/track/[trackingId]",
];

/**
 * Routes with prerendered HTML of their own. An exact match here always wins over a
 * dynamic pattern: `/requests/new` is a static page even though `/requests/[id]`
 * would also match it.
 */
export const PRERENDERED_APP_ROUTES: readonly string[] = [
  "/",
  "/acceptable-use",
  "/accessibility",
  "/addresses",
  "/calculator",
  "/cookie-policy",
  "/customs-duties",
  "/dashboard",
  "/dhl-vs-forwarder",
  "/disclaimer",
  "/favicon.ico",
  "/fees",
  "/how-it-works",
  "/inspection",
  "/licences",
  "/llms.txt",
  "/login",
  "/notifications",
  "/pricing",
  "/privacy-policy",
  "/refund-policy",
  "/requests",
  "/requests/new",
  "/robots.txt",
  "/settings",
  "/ship-from-india-to-canada",
  "/ship-from-india-to-germany",
  "/ship-from-india-to-singapore",
  "/ship-from-india-to-uae",
  "/ship-from-india-to-uk",
  "/ship-from-india-to-usa",
  "/shop-from-india",
  "/shopindiase-alternative",
  "/shoppre-alternative",
  "/sitemap.xml",
  "/subprocessors",
  "/support",
  "/terms",
  "/thank-you",
  "/track",
  "/verify-email",
  "/wallet",
];

/**
 * `sha256-` hashes of inline scripts shared by every prerendered page (the theme
 * bootstrap). Each is an allowance that survives dropping `'unsafe-inline'`, for
 * scripts Next does not stamp with the request nonce.
 */
export const SHARED_INLINE_SCRIPT_HASHES: readonly string[] = [
  "+D8WZiDtpAC/tum11u6pq9vKYnrOoPcG99frouLH7k8=",
  "+MuLt9cZlg/L2IXNGi9fv36dTZXupbBHA6rB+yKE69M=",
  "/HQ384qbpb2PFAWki8J2zpbg1X0rnEjuGM81yce0MNM=",
  "2RAiHTp8Dgxk6Dt64ssnpfyu7JQjcOxOllY0kA3PDws=",
  "4tYcRCRR7ft5AO9bDNWTMJ2S7pw0o5G6mfV8bknTo04=",
  "5jrtrt4/0M8oEwXUGWZvatZl6H03jd9On2mQrSL329Y=",
  "7mu4H06fwDCjmnxxr/xNHyuQC6pLTHr4M2E4jXw5WZs=",
  "9jE13/+NakCIaLS20YyMfaCAbEg+2lksmMIH+mtYh6s=",
  "BVt5wP0eWw/c0c6rjWx8X7ihGOPoB3PNS8FdwCcB9Do=",
  "C4Ti0VQESPN3DmjFu6UohzBEzpgWfMM/5OXJ5pw/+Eg=",
  "DPX2Qm5NCBh3xRiLjccVzq+Y5jwFkugpyxqCvxNCGoY=",
  "DniCRTuSlk8mW+ou8OJJI8keeIc4MJZUmLCaW6UGYTA=",
  "EgiC066EexwD9IZc1JaFuLIl04q6ZlJ2p7+K1/iS5ww=",
  "LGzWa2RTJZ1hpTN5mSneUlDksF9auyiWhVy1GbuvZ+Q=",
  "N9FfKCMk53M8EXifP6BV3gwpdUQ36BPOQi9eZ9eR9aI=",
  "NyAL6aayipw1vv/UizfFyZPnros0GR/8t0/BtUK+HXw=",
  "OBTN3RiyCV4Bq7dFqZ5a2pAXjnCcCYeTJMO2I/LYKeo=",
  "QAlSewaQLi/NPCznjAZSyvQ72heD0VdxmNDDkZeCxgc=",
  "T8yldUqufxbBhzl32rBpf5Z1cOpJLjsmFMqeF8qemXQ=",
  "UEvXFhJRerKqQYs7/eEBc8P59Zym4cKeBEQNMx16Tf0=",
  "Ur6GLXKG9RcVBiOztbGdbCj2Vh1NGP5gnyIrlvDQYwg=",
  "VQx2kDzbxq3favFQwFzrNVPLNKDSPrrN2B5qq3r05JE=",
  "ZdIlVD8Pz8Bdtbjvpf5qsZSqmFFlyh6KF6opnSDT7co=",
  "cggTr6wecx0kvkeBDep5P41166Nolq+yzg5f/KWTQH0=",
  "dKlE5ubCKGLB96cXnFDtSdwx+Gw0K7vI9ONXRQTlEek=",
  "dKtkD10ND31fZ8CCJ+ISGtwa/CH6PohyADkNSdQYyVc=",
  "eRs2TdUv8lTBDTbThfTvY7AdaCyVgIxlPc/HxdqP5vY=",
  "fkROS/TjDUaJxHhvz1OC7lCEQvpMC4HQ4xURqkobaMI=",
  "gQu7Cj5TfAqzQIQPpXdm5SJiq7y6ogY3CaoF7UUS/68=",
  "j8MnHQN9GAXSzZZe0OoVAJxErGf76Kf9HHX9bKMx3NI=",
  "mCAMc//XzjxuLXBPMP9BSzG7/CUwZHnrSWZudK6jFzg=",
  "nNPJPcKBALCEfHpggvJPMUPU7/Lt2rN6LzlC0ROvySY=",
  "p7GE78bbMHDrE4IWzpiMSttAsTpUu7wwi5/wvnH54Os=",
  "pOYS2lIN7ar6TQUKzNvlitCjgRX7tol3riyLCzJAKeM=",
  "q5kjHqjyfkv9AXyslsu/KHTeJXlaZKQZ4uWgZ2EhEN4=",
  "raBrEk1bCYVIYk4qR8vapY/mxJs88O+0vGYZXq52tHU=",
  "rxNyrXvuqxK7PtJKq4qwbBlxMpwAiCxBiMx6mRGzs5g=",
  "s614FGfW4KlJ1qE7X7ob2aipZ+9L/NrBl1xW4GQpHAg=",
  "sao86ubOLR1nHGqEz5HWLm2UPjMpu3LW1wAehNeq9NE=",
  "uWIk0n2qLb1xYJdPU1+5rz93HjtYZlfRT8HgTEXSfRM=",
  "vXNSx4wMj0+B12vQW0jr0Qur2RlJHDaB/cyDwQEd49w=",
  "wv5uhosSBiZzM50PHgM0C8Jt/LcMmLCPfYjF1U4BDXU=",
  "zjP2BXYgSCCnXNMXI2IL1yRydoQdsGR/uCCr6kyKsD0=",
];
