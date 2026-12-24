/**
 * The secret that signs session cookies (LAB_SESSION_SECRET). Server-only. This
 * module imports nothing, so next.config.ts can use it too.
 *
 * - On a hosted deployment the secret is required. The build stops without it, and
 *   so does every request, in case the setting changes after the build.
 * - Anywhere else (local development, local production builds, tests) a fixed
 *   development secret is used when none is set.
 *
 * Hosted means VERCEL=1, which Vercel sets during its builds and at run time.
 * VERCEL_ENV does not count: local tools set it to label a build.
 */

type Env = Record<string, string | undefined>;

/** DEV ONLY. Used when LAB_SESSION_SECRET is not set. Refused on a hosted deployment. */
export const DEV_ONLY_SESSION_SECRET = "lab-shop-dev-only-session-secret-NOT-FOR-PRODUCTION";
export const MIN_SECRET_LENGTH = 16;

export function isHostedDeployment(env: Env = process.env): boolean {
  return env.VERCEL === "1";
}

/** The signing secret. Throws on a hosted deployment without a usable one; never names the value. */
export function sessionSecret(env: Env = process.env): string {
  const configured = env.LAB_SESSION_SECRET?.trim();
  const usable = configured !== undefined && configured.length >= MIN_SECRET_LENGTH;
  if (!isHostedDeployment(env)) return usable ? configured : DEV_ONLY_SESSION_SECRET;
  if (usable && configured !== DEV_ONLY_SESSION_SECRET) return configured;

  const problem = !configured ? "is not set" : usable ? "is the development default" : "is too short";
  throw new Error(
    `LAB_SESSION_SECRET ${problem}. A hosted deployment needs its own random value of at least ` +
      `${MIN_SECRET_LENGTH} characters: set it in the project's environment variables and redeploy.`
  );
}
