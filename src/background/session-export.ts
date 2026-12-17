import type { SessionCookiePayload, SessionPushRequest } from "../shared/cove/types";
import { matchSessionSiteProfile } from "../shared/session-profiles";

const MAX_COOKIES = 25;
const MAX_PAYLOAD_BYTES = 16 * 1024;

export interface SessionExportDeps {
  getCookies?: (details: chrome.cookies.GetAllDetails) => Promise<chrome.cookies.Cookie[]>;
  userAgent?: string;
}

export async function collectScopedSiteSession(
  tabUrl: string,
  coveBaseUrl: string,
  deps: SessionExportDeps = {},
): Promise<SessionPushRequest> {
  const profile = matchSessionSiteProfile(tabUrl, coveBaseUrl);
  if (!profile) {
    throw new Error("Session push is only available on supported HTTPS downloader sites.");
  }

  const getCookies = deps.getCookies ?? ((details) => chrome.cookies.getAll(details));
  const seen = new Map<string, SessionCookiePayload>();

  for (const queryUrl of profile.cookieQueryUrls) {
    if (!queryUrl.startsWith("https://")) {
      throw new Error("Refusing non-HTTPS cookie query.");
    }
    const rawCookies = await getCookies({ url: queryUrl });
    for (const cookie of rawCookies) {
      const name = cookie.name?.trim() ?? "";
      if (!name || !profile.isWantedCookie(name)) continue;

      const domain = (cookie.domain || "").trim().toLowerCase();
      const path = cookie.path || "/";
      const key = `${domain}\t${path}\t${name}`;
      if (seen.has(key)) continue;

      seen.set(key, {
        name,
        value: cookie.value ?? "",
        domain,
        path,
        secure: Boolean(cookie.secure),
        httpOnly: Boolean(cookie.httpOnly),
        expiresAt:
          typeof cookie.expirationDate === "number" && cookie.expirationDate > 0
            ? Math.floor(cookie.expirationDate)
            : null,
      });

      if (seen.size >= MAX_COOKIES) break;
    }
    if (seen.size >= MAX_COOKIES) break;
  }

  const cookies = Array.from(seen.values());
  if (cookies.length === 0) {
    throw new Error("No active login or consent cookies found on this site — sign in or pass the age gate first.");
  }

  const payload: SessionPushRequest = {
    siteKey: profile.siteKey,
    userAgent: deps.userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : undefined),
    cookies,
  };

  if (new TextEncoder().encode(JSON.stringify(payload)).length > MAX_PAYLOAD_BYTES) {
    throw new Error("Scoped session payload exceeds the 16 KB limit.");
  }

  return payload;
}
