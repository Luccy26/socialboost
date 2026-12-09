// Build-time macro replacement for "@hatch/space-sdk/fields" in the Render
// build. standalone/build.ts generates standalone/fields.json from the real
// action schemas first; this macro inlines that object into the client.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function actionFields(): Record<string, Record<string, Record<string, unknown>>> {
  const candidates = [
    join(process.cwd(), "standalone", "fields.json"),
    join(import.meta.dir, "fields.json"),
  ];
  for (const path of candidates) {
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch {
      // try next candidate
    }
  }
  throw new Error(
    "standalone/fields.json tidak ditemukan. Jalankan build lewat standalone/build.ts.",
  );
}
