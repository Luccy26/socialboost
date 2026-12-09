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
import { readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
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

// 4. Verify the emitted client really carries the layout CSS. A build
//    where Tailwind missed the TSX sources produces a tiny stylesheet
//    with the custom classes only: pages then render full-width with
//    stacked/overlapping text. Fail the build instead of deploying
//    that — Railway keeps the previous deployment live on a failed
//    build, which is strictly better than a broken layout.
const clientOut = join(OUT, "client");
// Rewrite asset references to absolute paths: the bundler emits
// "./assets/…", which resolves relative to the current URL — opening
// the site from any non-root path (SPA fallback) would then request
// /path/assets/… and the CSS/JS would 404, leaving an unstyled page.
// The standalone server always serves from the domain root.
const rawIndexHtml = await readFile(join(clientOut, "index.html"), "utf8");
const indexHtml = rawIndexHtml.replaceAll('"./assets/', '"/assets/');
if (indexHtml !== rawIndexHtml) {
  await writeFile(join(clientOut, "index.html"), indexHtml);
}
const assetRefs = [...indexHtml.matchAll(/(?:href|src)="\/(assets\/[^"]+)"/g)].map(
  (match) => match[1] ?? "",
);
if (!assetRefs.some((ref) => ref.endsWith(".css")) || !assetRefs.some((ref) => ref.endsWith(".js"))) {
  throw new Error(
    "dist-standalone/client/index.html tidak mereferensikan asset CSS+JS. Build dihentikan agar layout rusak tidak ter-deploy.",
  );
}
for (const ref of assetRefs) {
  const info = await stat(join(clientOut, ref)).catch(() => null);
  if (!info || info.size === 0) {
    throw new Error(`Asset ${ref} yang direferensikan index.html tidak ada/kosong di hasil build.`);
  }
}
const assetFiles = await readdir(join(clientOut, "assets"));
// Bundled image imports (the default QRIS image) are emitted into assets/
// but referenced from the JS bundle as "./<file>", relative to the JS file.
// As an <img> src that resolves against the page URL and 404s; rewrite to
// the absolute /assets/ path the standalone server serves.
const mediaFiles = assetFiles.filter((name) => /\.(png|jpe?g|webp|gif|svg)$/.test(name));
if (!mediaFiles.some((name) => name.startsWith("qris-ultramanshop-"))) {
  throw new Error(
    "Gambar QRIS bawaan (qris-ultramanshop) tidak ada di hasil build client. " +
      "Periksa client/src/assets/qris-ultramanshop.png; build dihentikan agar QRIS tidak rusak saat deploy.",
  );
}
for (const name of assetFiles.filter((file) => file.endsWith(".js"))) {
  const jsPath = join(clientOut, "assets", name);
  let jsText = await readFile(jsPath, "utf8");
  let rewritten = jsText;
  for (const media of mediaFiles) {
    rewritten = rewritten.replaceAll(`"./${media}"`, `"/assets/${media}"`);
    rewritten = rewritten.replaceAll(`'./${media}'`, `'/assets/${media}'`);
  }
  if (rewritten !== jsText) await writeFile(jsPath, rewritten);
}
const cssFiles = assetFiles.filter((name) => name.endsWith(".css"));
let cssText = "";
let cssBytes = 0;
for (const name of cssFiles) {
  const text = await readFile(join(clientOut, "assets", name), "utf8");
  cssText += text;
  cssBytes += Buffer.byteLength(text);
}
const criticalUtilities = [
  ".max-w-7xl",
  ".mx-auto",
  ".grid",
  ".flex",
  ".hidden",
  ".px-4",
  ".sm\\:px-6",
  ".md\\:flex",
  ".btn-primary",
  ".card",
  ".grad",
];
const missingUtilities = criticalUtilities.filter((selector) => !cssText.includes(selector));
if (cssBytes < 20_000 || missingUtilities.length > 0) {
  throw new Error(
    `CSS layout tidak lengkap (${cssBytes} byte, hilang: ${missingUtilities.join(", ") || "-"}). ` +
      "Tailwind kemungkinan tidak memindai client/src/App.tsx; periksa @source di client/src/theme.css. " +
      "Build dihentikan agar layout rusak tidak ter-deploy.",
  );
}
console.log(
  `Verifikasi CSS lolos: ${cssFiles.join(", ")} (${cssBytes} byte) berisi utilitas layout kritis.`,
);

console.log(
  `Build standalone selesai (${DIALECT}): dist-standalone/server.js + dist-standalone/client/`,
);
