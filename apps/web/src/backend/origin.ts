const LOCAL_HOST = /^(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

/** The app has no sign-in, so only pages on this computer may use it. */
export const isLocalHost = (host: string | null): host is string => host !== null && LOCAL_HOST.test(host);

/** Requests that change data must come from the app's own pages. */
export function isOwnOrigin(headers: Headers): boolean {
  const host = headers.get("host");
  return isLocalHost(host) && headers.get("origin") === `http://${host}`;
}
