// Standalone replacement for "@hatch/space-sdk" used only by the Render
// build (see standalone/build.ts). The SocialBoost actions only use
// defineAction + z from the SDK, so this shim is intentionally tiny:
// defineAction is an identity function that keeps the request/response
// schemas and handler together for the standalone server to dispatch.
import { z } from "zod";

export { z };

export interface StandaloneAction {
  request: z.ZodType;
  response: z.ZodType;
  description?: string;
  handler: (ctx: never, args: never) => Promise<unknown>;
}

export function defineAction<Req extends z.ZodType, Res extends z.ZodType>(spec: {
  request: Req;
  response: Res;
  description?: string;
  handler: (ctx: never, args: z.infer<Req>) => Promise<z.infer<Res>>;
}): StandaloneAction {
  return spec as unknown as StandaloneAction;
}
