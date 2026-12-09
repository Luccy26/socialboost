// Standalone replacement for "@hatch/space-sdk/client" used only by the
// Render build (see standalone/build.ts). It speaks the same wire protocol
// the app already uses: POST /actions with { action, args }, expecting
// { data } on success or { error } on failure. The path is absolute so
// the app keeps working when opened from a non-root URL (SPA fallback).
import { QueryClient } from "@tanstack/react-query";

export const spaceQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      refetchOnWindowFocus: true,
      retry: 1,
    },
  },
});

export type ApiRequest<A> = A extends { request: { _output: infer T } } ? T : never;
export type ApiResponse<Actions, Name extends keyof Actions> =
  Actions[Name] extends { response: { _output: infer T } } ? T : never;

export function createActionClient<Actions>() {
  return new Proxy(
    {},
    {
      get(_target, name) {
        if (typeof name !== "string" || name === "then" || name === "catch" || name === "finally") {
          return undefined;
        }
        return async (args: unknown) => {
          const response = await fetch("/actions", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: name, args: args ?? {} }),
          });
          const body = (await response.json().catch(() => null)) as
            | { data?: unknown; error?: string }
            | null;
          if (!response.ok || !body || body.error) {
            throw new Error(body?.error ?? "Server tidak merespons. Coba lagi sebentar.");
          }
          return body.data;
        };
      },
    },
  ) as {
    [Name in keyof Actions]: (
      args: ApiRequest<Actions[Name]>,
    ) => Promise<ApiResponse<Actions, Name>>;
  };
}
