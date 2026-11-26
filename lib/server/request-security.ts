import { resolveTrustedOrigins, type CloudConfigEnvironment } from './cloud-config';

/**
 * Reject state-changing browser requests unless their exact Origin is one of
 * the application's configured trusted origins. Requests without Origin are
 * rejected deliberately; browser same-origin POST/PATCH/PUT/DELETE requests
 * send it, and non-browser callers must use a separately authenticated path.
 */
export function hasTrustedRequestOrigin(
  request: Pick<Request, 'headers'>,
  env: CloudConfigEnvironment = process.env,
): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;

  try {
    const parsed = new URL(origin);
    return parsed.origin === origin && resolveTrustedOrigins(env).includes(parsed.origin);
  } catch {
    return false;
  }
}
