/**
 * The generated OpenNext worker, as a typed boundary.
 *
 * `.open-next/worker.js` is build output: it exists only after `cf:build`, it is
 * minified and untyped, and type-checking it costs minutes and reports errors in
 * generated code. `worker.ts` still has to call it, so this wildcard declaration
 * gives that one import a type - the shape OpenNext exports: a default handler
 * object with a `fetch` method.
 *
 * `allowJs` is off in `tsconfig.worker.json`, which is what makes the wildcard
 * win over the real file; with `allowJs` on, TypeScript resolves the JavaScript
 * and checks it instead.
 *
 * Deliberately written without top-level imports: one `import` would make this
 * file a module, and a `declare module` inside a module is an augmentation of an
 * existing module, not an ambient declaration. `import("...")` type queries keep
 * it a global script while still naming the types.
 *
 * The env is `SentryWorkerEnv` because that is what `worker.ts` reads from it.
 * The handler's real bindings are wider (ASSETS, the cache bucket), and typing
 * them here would mean copying the generated `CloudflareEnv` by hand.
 */

declare module "*.open-next/worker.js" {
  const handler: import("@cloudflare/workers-types").ExportedHandler<
    import("../sentryCloudflareOptions").SentryWorkerEnv
  >;

  export default handler;
}
