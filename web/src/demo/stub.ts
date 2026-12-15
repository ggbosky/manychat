// Production build: the in-browser demo server is not included.
export function demoFetch(): Promise<Response> {
  throw new Error("Demo runtime is not part of this build.");
}
export async function resetDemo() {}
