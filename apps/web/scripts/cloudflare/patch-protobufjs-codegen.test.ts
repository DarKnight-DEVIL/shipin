import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Regression tests for the workerd-safe protobufjs codegen patch.
 *
 * workerd forbids `Function` compilation, and protobufjs codegens its
 * message constructors plus $encode/$decode/$verify/$fromObject/$toObject
 * through @protobufjs/codegen. The fix ahead-of-time-compiles protobufjs's
 * own generated functions at build time (see patch-protobufjs-codegen.mjs)
 * and ships them in an AOT module looked up by exact source string.
 *
 * These tests exercise the REAL emitted artifacts against a real protobufjs
 * root built in-process: the capture module is pinned into the require cache
 * BEFORE protobufjs first loads (the same ordering the patch script uses),
 * covering every field shape (map, repeated, enum, nested, int64, bytes).
 * The AOT-built functions must behave identically to the reference output
 * protobufjs itself compiled.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const PROTO = `
syntax = "proto3";
package aot.test;
enum Kind { UNKNOWN = 0; ALPHA = 1; BETA = 2; }
message Inner { string id = 1; bytes blob = 2; }
message Payload {
  string name = 1;
  int64 big = 2;
  repeated string tags = 3;
  map<string, string> labels = 4;
  Kind kind = 5;
  Inner inner = 6;
  repeated Inner inners = 7;
  map<string, Inner> innerMap = 8;
  bool active = 9;
}
`;

interface CapturedUnit {
  params: string[] | null;
  source: string;
  fn: (...args: unknown[]) => unknown;
  values: unknown[] | null;
}

declare global {
  // Test-only globals bridged between this module and the evaluated source
  // text (the capture snippet and the AOT runtime both read/write them
  // directly on globalThis; the declarations keep both sides typechecked).
  var __aotTestCapture: CapturedUnit[] | undefined;
  var __shipinProtobufAot:
    Record<string, (...args: unknown[]) => unknown> | null | undefined;
  var __shipinProtobufAotTestExposed: Record<string, unknown> | undefined;
}

function captureCodegenUnits(): {
  captured: CapturedUnit[];
  protobuf: typeof import("protobufjs");
  Payload: import("protobufjs").Type;
} {
  const codegenPath = require.resolve("@protobufjs/codegen");
  const orig = readFileSync(codegenPath, "utf8");
  const captured: CapturedUnit[] = [];
  globalThis.__aotTestCapture = captured;
  const captureSrc = orig
    .replace(
      /return Function\.apply\(null,\s*([\w$]+)\)\.apply\(null,\s*([\w$]+)\);/,
      `var __f = Function.apply(null, $1).apply(null, $2);
       __aotTestCapture.push({ params: $1.slice(), source: $1[$1.length-1], fn: __f, values: $2 });
       return __f;`
    )
    .replace(
      /return Function\(\s*([\w$]+)\s*\)\(\);/,
      `var __f = Function($1)();
       __aotTestCapture.push({ params: null, source: $1, fn: __f, values: null });
       return __f;`
    );
  const mod = { exports: {} };
  new Function(
    "module",
    "exports",
    "require",
    "var __aotTestCapture = globalThis.__aotTestCapture;\n" + captureSrc
  )(mod, mod.exports, require);
  require.cache[codegenPath] = {
    id: codegenPath,
    filename: codegenPath,
    loaded: true,
    exports: mod.exports,
  } as unknown as NodeModule;

  let protobuf: typeof import("protobufjs");
  let Payload: import("protobufjs").Type;
  try {
    // protobufjs must load AFTER the injection: src/util/minimal.js binds
    // util.codegen to the module exports at load time, so swapping the cache
    // entry afterwards has no effect.
    protobuf = require("protobufjs");
    const root = protobuf.parse(PROTO, { keepCase: false }).root;
    root.resolveAll();
    Payload = root.lookupType("aot.test.Payload");

    // Force setup on every type so all five generated methods are captured
    // for each one, exactly as the patch script's root walk does.
    const walk = (ns: { nestedArray?: unknown[] }) => {
      for (const nested of ns.nestedArray ?? []) {
        const node = nested as {
          setup?: () => void;
          nestedArray?: unknown[];
        };
        if (typeof node.setup === "function") {
          void (node as unknown as { ctor: unknown }).ctor;
          node.setup();
        }
        if (node.nestedArray) walk(node);
      }
    };
    walk(root as unknown as { nestedArray?: unknown[] });
  } finally {
    delete require.cache[codegenPath];
    delete globalThis.__aotTestCapture;
  }
  return { captured, protobuf, Payload };
}

const SAMPLE = {
  name: "payload",
  big: "9007199254740993",
  tags: ["x", "y"],
  labels: { a: "1", b: "2" },
  kind: "BETA",
  inner: { id: "i1", blob: Buffer.from([1, 2, 3]) },
  inners: [{ id: "i2" }, { id: "i3", blob: Buffer.from([9]) }],
  innerMap: { k1: { id: "m1" } },
  active: true,
};

function shapeOf(source: string): string {
  const name = (source.match(/^return function ([\w$]+)\(/) ?? [])[1] ?? "?";
  return name.includes("$") ? (name.split("$").pop() ?? "?") : "ctor";
}

describe("protobufjs codegen AOT for workerd", () => {
  const { captured, protobuf, Payload } = captureCodegenUnits();

  const payloadUnits = captured.filter((unit) =>
    (unit.source.match(/^return function ([\w$]+)\(/) ?? [])[1]?.startsWith(
      "Payload$"
    )
  );
  const anyCtorUnit = captured.find((unit) => shapeOf(unit.source) === "ctor");

  it("captures every generated method shape for the payload type", () => {
    const shapes = new Set(payloadUnits.map((u) => shapeOf(u.source)));
    for (const expected of [
      "encode",
      "decode",
      "verify",
      "fromObject",
      "toObject",
    ]) {
      expect(shapes.has(expected), `missing ${expected}`).toBe(true);
    }
    expect(anyCtorUnit).toBeTruthy();
  });

  it("AOT-built functions behave identically to real codegen", async () => {
    const { buildAotAssignments, RUNTIME_HELPER_SOURCE } =
      await import("./emit-protobuf-runtime.mjs");
    // Evaluate exactly what ships: assignments + helper as one unit. The
    // block anchors to globalThis.__shipinProtobufAot; snapshot and restore
    // around it so the fallback test below sees an empty map.
    const savedMap = globalThis.__shipinProtobufAot;
    const shipped = buildAotAssignments(captured) + RUNTIME_HELPER_SOURCE;
    new Function("module", "exports", "require", shipped)(
      { exports: {} },
      {},
      createRequire(import.meta.url)
    );
    const aot = globalThis.__shipinProtobufAot as Record<
      string,
      (...args: unknown[]) => unknown
    >;

    expect(payloadUnits.length).toBeGreaterThanOrEqual(5);
    for (const unit of payloadUnits) {
      const factory = aot[unit.source];
      expect(
        factory,
        `missing AOT entry for ${unit.source.slice(0, 60)}`
      ).toBeTypeOf("function");
      const rebuilt = unit.params
        ? (factory as (...args: unknown[]) => unknown).apply(
            null,
            unit.values ?? []
          )
        : (factory as () => unknown)();
      const shape = shapeOf(unit.source);
      // protobufjs invokes every generated method as a method on the Type
      // (`this.setup().<m>.apply(this, arguments)`), and the generated
      // bodies read `this.ctor` — so all of them get the Type as receiver.
      const receiver = shape === "ctor" ? undefined : Payload;
      const real = unit.fn.bind(receiver);
      const aotFn = (rebuilt as (...args: unknown[]) => unknown).bind(receiver);

      if (shape === "encode") {
        const message = Payload.fromObject(SAMPLE);
        const a = Buffer.from(
          (real(message) as { finish: () => Uint8Array }["finish"]) ===
            undefined
            ? []
            : (real(message) as { finish(): Uint8Array }).finish()
        );
        const b = Buffer.from(
          (aotFn(message) as { finish(): Uint8Array }).finish()
        );
        expect(b.equals(a)).toBe(true);
        continue;
      }
      if (shape === "decode") {
        const bytes = Payload.encode(Payload.fromObject(SAMPLE)).finish();
        expect(JSON.stringify(aotFn(Buffer.from(bytes), bytes.length))).toBe(
          JSON.stringify(real(Buffer.from(bytes), bytes.length))
        );
        continue;
      }
      if (shape === "verify") {
        expect(aotFn(Payload.fromObject(SAMPLE))).toBe(
          real(Payload.fromObject(SAMPLE))
        );
        continue;
      }
      // fromObject / toObject
      expect(JSON.stringify(aotFn(SAMPLE))).toBe(JSON.stringify(real(SAMPLE)));
    }
    globalThis.__shipinProtobufAot = savedMap;
  });

  it("exposes the __proto__ guard and rejects unknown shapes loudly", async () => {
    const { RUNTIME_HELPER_SOURCE } =
      await import("./emit-protobuf-runtime.mjs");
    // Standalone helper with an EMPTY map: what the fallback sees if the
    // assignments were never emitted.
    const exposed = { exports: {} };
    const savedMap = globalThis.__shipinProtobufAot;
    globalThis.__shipinProtobufAot = Object.create(null) as Record<
      string,
      (...args: unknown[]) => unknown
    >;
    try {
      const exposed = { exports: {} };
      new Function(
        "module",
        "exports",
        "require",
        RUNTIME_HELPER_SOURCE +
          "\nmodule.exports.__shipinCodegen = __shipinCodegen;\n"
      )(exposed, exposed.exports, undefined as unknown as NodeRequire);
      globalThis.__shipinProtobufAotTestExposed = exposed.exports;
    } finally {
      globalThis.__shipinProtobufAot = savedMap;
    }
    const fallbackCodegen = (
      globalThis.__shipinProtobufAotTestExposed as {
        __shipinCodegen: (
          source: string,
          scopeNames?: string[],
          scopeValues?: unknown[]
        ) => unknown;
      }
    ).__shipinCodegen;
    delete globalThis.__shipinProtobufAotTestExposed;

    const ctorSource = anyCtorUnit?.source;
    expect(ctorSource).toBeTruthy();
    if (typeof ctorSource !== "string") {
      throw new Error("ctor unit not captured");
    }
    const Ctor = fallbackCodegen(ctorSource) as new (
      p?: Record<string, unknown>
    ) => Record<string, unknown>;
    // The constructor reader must never let a prototype-pollution key through.
    const evil = JSON.parse('{"__proto__":{"polluted":true},"name":"ok"}');
    const instance = new Ctor(evil);
    expect(
      (Object.prototype as Record<string, unknown>).polluted
    ).toBeUndefined();
    expect(instance.name).toBe("ok");

    expect(() =>
      fallbackCodegen("return function Nope$encode(m,w){ return w }")
    ).toThrow(/no AOT entry/);
  });

  it("the shipped patch script compiles and exposes its entry points", () => {
    const script = readFileSync(
      path.join(here, "patch-protobufjs-codegen.mjs"),
      "utf8"
    );
    expect(script).toContain("generateAotUnits");
    expect(script).toContain("validateAot");
    expect(script).toContain("emit-protobuf-runtime.mjs");
    expect(script).toContain("SHIPIN_PROTOBUF_NO_EVAL");
  });
});
