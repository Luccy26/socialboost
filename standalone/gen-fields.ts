// Build step: writes standalone/fields.json with the form-input attributes
// for every action, read back by the fields macro shim during client build.
import { join } from "node:path";
import { Actions } from "../server/src/actions";
import { describeRequest } from "./field-props";

const fields: Record<string, unknown> = {};
for (const [name, definition] of Object.entries(Actions)) {
  fields[name] = describeRequest((definition as { request: unknown }).request);
}

const out = join(process.cwd(), "standalone", "fields.json");
await Bun.write(out, JSON.stringify(fields));
console.log(`fields.json: ${Object.keys(fields).length} actions`);
