// Standalone production build for Render/Docker.
//
//   bun standalone/build.ts                  -> Postgres build (deploy this)
//   STANDALONE_DB=sqlite bun standalone/build.ts -> local smoke-test build
//
// Output: dist-standalone/server.js + dist-standalone/client/**
// The app source (client/, server/) is bundled unchanged in behavior; only
// the "@hatch/space-sdk" imports and the DB schema module are swapped for
// the standalone equivalents in this folder via Bun.build plugins. The
// fields macro is inlined from generated JSON because Bun macro imports do
// not resolve through onResolve aliases outside Muse.
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import tailwindPlugin from "bun-plugin-tailwind";

const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "dist-standalone");
const DIALECT = process.env.STANDALONE_DB === "sqlite" ? "sqlite" : "pg";

const aliasPlugin = {
  name: "socialboost-standalone-aliases",
  setup(build: {
    onResolve: (
      options: { filter: RegExp },
      callback: (args: { path: string; importer: string }) =>
        | { path: string }
        | undefined,
    ) => void;
  }) {
    build.onResolve({ filter: /^@hatch\/space-sdk$/ }, () => ({
      path: join(ROOT, "standalone", "sdk-shim.ts"),
    }));
    build.onResolve({ filter: /^@hatch\/space-sdk\/client$/ }, () => ({
      path: join(ROOT, "standalone", "client-shim.ts"),
    }));
    build.onResolve({ filter: /^@hatch\/space-sdk\/fields$/ }, () => ({
      path: join(ROOT, "standalone", "fields-shim.ts"),
    }));
    if (DIALECT === "pg") {
      // server/src/actions.ts imports "./schema" (SQLite). Swap in the
      // Postgres schema with identical table/column names.
      build.onResolve({ filter: /^\.\/schema$/ }, (args) =>
        args.importer.endsWith(join("server", "src", "actions.ts"))
          ? { path: join(ROOT, "standalone", "schema-pg.ts") }
          : undefined,
      );
    }
  },
};

async function bundle(config: Parameters<typeof Bun.build>[0], label: string) {
  const result = await Bun.build(config);
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    throw new Error(`Build ${label} gagal.`);
  }
  return result;
}

await rm(OUT, { recursive: true, force: true });

// 1. Generate form-field attributes from the real action schemas; the
//    fields plugin below inlines them into the client bundle.
await bundle(
  {
    entrypoints: [join(ROOT, "standalone", "gen-fields.ts")],
    outdir: OUT,
    target: "bun",
    plugins: [aliasPlugin],
  },
  "gen-fields",
);
const gen = Bun.spawnSync(["bun", join(OUT, "gen-fields.js")], { cwd: ROOT });
if (gen.exitCode !== 0) {
  console.error(gen.stderr.toString());
  throw new Error("gen-fields gagal.");
}
console.log(gen.stdout.toString().trim());
await rm(join(OUT, "gen-fields.js"), { force: true });

const fieldsJson = await readFile(join(ROOT, "standalone", "fields.json"), "utf8");
JSON.parse(fieldsJson);
const fieldsPlugin = {
  name: "socialboost-inline-action-fields",
  setup(build: {
    onLoad: (
      options: { filter: RegExp },
      callback: (args: { path: string }) => Promise<{
        contents: string;
        loader: "tsx";
      }>,
    ) => void;
  }) {
    build.onLoad({ filter: /client[\\/]src[\\/]App\.tsx$/ }, async (args) => {
      const source = await readFile(args.path, "utf8");
      const macroImport =
        'import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };';
      const fieldsCall = "const FIELDS = actionFields<typeof Actions>();";
      if (!source.includes(macroImport) || !source.includes(fieldsCall)) {
        throw new Error(
          "client/src/App.tsx tidak lagi memakai pola actionFields yang diharapkan standalone build.",
        );
      }
      return {
        contents: source
          .replace(macroImport, "")
          .replace(fieldsCall, `const FIELDS = ${fieldsJson};`),
        loader: "tsx" as const,
      };
    });
  },
};

// 2. Client (same entry the artifact uses).
await bundle(
  {
    entrypoints: [join(ROOT, "client", "index.html")],
    outdir: join(OUT, "client"),
    minify: true,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    naming: {
      asset: "assets/[name]-[hash].[ext]",
      chunk: "assets/[name]-[hash].[ext]",
      entry: "[name].[ext]",
    },
    plugins: [aliasPlugin, fieldsPlugin, tailwindPlugin],
  },
  "client",
);

// 3. Server.
await bundle(
  {
    entrypoints: [join(ROOT, "standalone", "server.ts")],
    outdir: OUT,
    target: "bun",
    minify: true,
    define: {
      // The sqlite variant is a local smoke-test build; production env
      // checks in server.ts must not block it (and must block deploying it).
      "process.env.NODE_ENV": JSON.stringify(DIALECT === "pg" ? "production" : "development"),
      __DB_DIALECT__: JSON.stringify(DIALECT),
    },
    plugins: [aliasPlugin],
  },
  "server",
);

console.log(
  `Build standalone selesai (${DIALECT}): dist-standalone/server.js + dist-standalone/client/`,
);
