import { publicEnv } from "@/shared/config";

export const localAvatar =
  /^\/static\/users\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.webp$/;

// Accept old absolute Studify avatar links as well as current relative paths.
export function projectAvatar(raw: string) {
  if (localAvatar.test(raw)) return { local: raw };
  if (!/^https?:\/\//i.test(raw) || !URL.canParse(raw)) return {};
  const url = new URL(raw);
  if (url.username || url.password) return {};
  if (url.origin === new URL(publicEnv.apiBaseUrl).origin) {
    return localAvatar.test(url.pathname) && !url.search && !url.hash
      ? { local: url.pathname }
      : {};
  }
  if (url.protocol !== "https:" || url.origin === window.location.origin)
    return {};
  return { external: url };
}
