import { AsyncLocalStorage } from "node:async_hooks";

// The pin belongs to the Worker binding, never to an URL, JWT, form or tool argument.
// A missing pin keeps existing deployments on their original single project.
const initialProject = "bnwanxbmprbymbutoths";
const scoped = new AsyncLocalStorage<string>();
export function configuredProject(env: Record<string, unknown> = {}) {
  const ref =
    env.SNOOP_SUPABASE_PROJECT_REF ?? process.env.SNOOP_SUPABASE_PROJECT_REF ?? initialProject;
  return typeof ref === "string" && /^[a-z]{20}$/.test(ref) ? ref : "";
}
export function currentProject() {
  return scoped.getStore() ?? configuredProject();
}
export function voiceDatabaseAllowed(url: string, project = currentProject()) {
  return /^[a-z]{20}$/.test(project) && url === "https://" + project + ".supabase.co";
}
// Bind each WS handler, including asynchronous reads after the original fetch returns.
export function bindVoiceProject<T extends unknown[], R>(
  project: string,
  handler: (...args: T) => R,
) {
  return (...args: T) => scoped.run(project, handler, ...args);
}
