// The worker is compiled by Vite for the demo build; its types belong to the Workers runtime
// (tsconfig.worker.json), so the web project sees it through these loose declarations.
declare module "@worker/index" {
  export const app: { fetch(req: Request, env: unknown, ctx: unknown): Response | Promise<Response> };
}
declare module "@worker/jobs/cron" {
  export function runCron(env: unknown, scheduledTime?: number): Promise<unknown>;
}
