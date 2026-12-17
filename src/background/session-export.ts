import { CoveApiError, type CoveClient } from "../shared/cove/client";
import type {
  CookiePartitionV2,
  IncomingSiteCookieV2,
  PushSiteSessionV2Request,
  SiteSessionStatusV2,
} from "../shared/cove/types";
import {
  exactOriginPatternForUrl,
  getSessionSiteProfileByKey,
  hostMatchesDomain,
  isIpLiteral,
  matchingRootDomainForUrl,
  matchSessionSiteProfile,
  normalizeSessionHostname,
  type SessionSiteProfile,
} from "../shared/session-profiles";
import type { Settings } from "../shared/settings";
import { clientFor } from "./cove";
import { settingsCache } from "./settings-cache";

const MAX_COOKIES = 25;
const MAX_COOKIE_BYTES = 16 * 1024;
const MAX_REQUEST_BODY_BYTES = 64 * 1024;
const MAX_USER_AGENT_LENGTH = 512;

export interface SessionExportDeps {
  getSettings?: () => Promise<Settings>;
  clientFor?: (settings: Settings) => CoveClient;
  tabsGet?: (tabId: number) => Promise<chrome.tabs.Tab | undefined>;
  permissionsContains?: (permissions: chrome.permissions.Permissions) => Promise<boolean>;
  getAllCookieStores?: () => Promise<chrome.cookies.CookieStore[]>;
  getCookies?: (details: chrome.cookies.GetAllDetails) => Promise<chrome.cookies.Cookie[]>;
  getPartitionKey?: (
    details: chrome.cookies.FrameDetails,
  ) => Promise<{ partitionKey: chrome.cookies.CookiePartitionKey }>;
  executeScript?: (tabId: number) => Promise<unknown>;
  now?: () => number;
}

export function assertTrustedExtensionUi(sender: chrome.runtime.MessageSender): void {
  if (sender.id !== chrome.runtime.id || sender.tab !== undefined || !sender.url) {
    throw new Error("SESSION_ACTION_REQUIRES_EXTENSION_UI");
  }

  let url: URL;
  let base: URL;
  try {
    url = new URL(sender.url);
    base = new URL(chrome.runtime.getURL("/"));
  } catch {
    throw new Error("UNTRUSTED_SESSION_ACTION");
  }

  if (
    url.protocol !== base.protocol ||
    url.host !== base.host ||
    (url.pathname !== "/panel.html" && url.pathname !== "/options.html")
  ) {
    throw new Error("UNTRUSTED_SESSION_ACTION");
  }
}

export function assertCredentialTransport(rawUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("INVALID_COVE_BASE_URL");
  }

  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("INVALID_COVE_BASE_URL");
  }

  if (parsed.protocol === "https:") return;
  if (parsed.protocol !== "http:") {
    throw new Error("INVALID_COVE_BASE_URL");
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
  if (isLoopback) return;

  throw new Error("REMOTE_SESSION_PUSH_REQUIRES_HTTPS");
}

function normalizePartition(
  rawPartition: chrome.cookies.CookiePartitionKey | undefined,
  matchedRoot: string,
): { keep: boolean; value: CookiePartitionV2 | null } {
  if (!rawPartition) return { keep: true, value: null };
  if (rawPartition.hasCrossSiteAncestor === true) return { keep: false, value: null };

  const rawTop = rawPartition.topLevelSite?.trim();
  if (!rawTop) return { keep: false, value: null };

  let parsedTop: URL;
  try {
    parsedTop = new URL(rawTop);
  } catch {
    return { keep: false, value: null };
  }

  if (parsedTop.protocol !== "https:" || parsedTop.username || parsedTop.password || parsedTop.port !== "") {
    return { keep: false, value: null };
  }

  if (!hostMatchesDomain(parsedTop.hostname, matchedRoot)) {
    return { keep: false, value: null };
  }

  return {
    keep: true,
    value: {
      topLevelSite: parsedTop.origin,
      ...(rawPartition.hasCrossSiteAncestor !== undefined
        ? { hasCrossSiteAncestor: rawPartition.hasCrossSiteAncestor }
        : {}),
    },
  };
}

async function resolveTabCookieStoreId(tabId: number, deps: SessionExportDeps): Promise<string | undefined> {
  const getAllCookieStores =
    deps.getAllCookieStores ??
    (typeof chrome !== "undefined" && chrome.cookies?.getAllCookieStores
      ? () => chrome.cookies.getAllCookieStores()
      : undefined);

  if (!getAllCookieStores) return undefined;

  const stores = await getAllCookieStores();
  if (!Array.isArray(stores) || stores.length === 0) return undefined;

  const matched = stores.find((store) => Array.isArray(store.tabIds) && store.tabIds.includes(tabId));
  if (!matched) {
    throw new Error("COOKIE_STORE_NOT_FOUND");
  }
  return matched.id;
}

async function resolveTabPartitionKey(
  tabId: number,
  matchedRoot: string,
  deps: SessionExportDeps,
): Promise<chrome.cookies.CookiePartitionKey> {
  const getPartitionKey =
    deps.getPartitionKey ??
    (typeof chrome !== "undefined" && chrome.cookies?.getPartitionKey
      ? (details: chrome.cookies.FrameDetails) => chrome.cookies.getPartitionKey(details)
      : undefined);

  if (getPartitionKey) {
    try {
      const result = await getPartitionKey({ tabId, frameId: 0 });
      const top = result?.partitionKey?.topLevelSite?.trim();
      if (top) {
        const parsed = new URL(top);
        if (parsed.protocol === "https:" && hostMatchesDomain(parsed.hostname, matchedRoot)) {
          return {
            topLevelSite: parsed.origin,
            ...(result.partitionKey.hasCrossSiteAncestor !== undefined
              ? { hasCrossSiteAncestor: result.partitionKey.hasCrossSiteAncestor }
              : {}),
          };
        }
      }
    } catch {
      // Fall back to explicit topLevelSite on browsers without getPartitionKey (Chrome < 132).
    }
  }

  return { topLevelSite: `https://${matchedRoot}` };
}

export async function captureAllowedCookies(
  tab: Pick<chrome.tabs.Tab, "id" | "url">,
  profile: SessionSiteProfile,
  deps: SessionExportDeps = {},
): Promise<IncomingSiteCookieV2[]> {
  if (tab.id === undefined || !tab.url) throw new Error("NO_SUPPORTED_TAB");

  const parsedTabUrl = new URL(tab.url);
  const origin = parsedTabUrl.origin;
  const tabHost = normalizeSessionHostname(parsedTabUrl.hostname);
  const matchedRoot = matchingRootDomainForUrl(profile, tab.url);
  if (!matchedRoot) throw new Error("UNSUPPORTED_SITE");

  const getCookies = deps.getCookies ?? ((details) => chrome.cookies.getAll(details));
  const storeId = await resolveTabCookieStoreId(tab.id, deps);
  const storeFilter = storeId !== undefined ? { storeId } : {};

  const batches: chrome.cookies.Cookie[][] = [];
  batches.push(await getCookies({ url: `${origin}/`, ...storeFilter }));

  try {
    batches.push(await getCookies({ domain: matchedRoot, ...storeFilter }));
  } catch {
    // Domain-wide query may be restricted when only exact-origin host permission is held.
  }

  const partitionKey = await resolveTabPartitionKey(tab.id, matchedRoot, deps);
  try {
    batches.push(await getCookies({ url: `${origin}/`, ...storeFilter, partitionKey }));
  } catch {
    // Chrome < 119 rejects partitionKey in GetAllDetails; unpartitioned cookies remain usable.
  }

  try {
    batches.push(await getCookies({ domain: matchedRoot, ...storeFilter, partitionKey }));
  } catch {
    // Ignore unsupported partitionKey or narrower host permission on Chrome < 119.
  }

  const encoder = new TextEncoder();
  const nowSeconds = Math.floor((deps.now?.() ?? Date.now()) / 1000);
  const seen = new Map<string, IncomingSiteCookieV2>();
  let totalCookieBytes = 0;

  for (const rawCookies of batches) {
    for (const cookie of rawCookies) {
      if (storeId !== undefined && cookie.storeId && cookie.storeId !== storeId) {
        continue;
      }

      const name = cookie.name?.trim() ?? "";
      if (!name || !profile.isWantedCookie(name)) continue;

      const cleanDomain = normalizeSessionHostname((cookie.domain ?? "").replace(/^\.+/, ""));
      if (!cleanDomain || isIpLiteral(cleanDomain) || cleanDomain === "localhost" || !cleanDomain.includes(".")) {
        continue;
      }
      if (!hostMatchesDomain(cleanDomain, matchedRoot)) {
        continue;
      }

      const hostOnly = Boolean(cookie.hostOnly);
      if (hostOnly && cleanDomain !== tabHost && cleanDomain !== matchedRoot) {
        continue;
      }

      if (
        typeof cookie.expirationDate === "number" &&
        cookie.expirationDate > 0 &&
        cookie.expirationDate <= nowSeconds
      ) {
        continue;
      }

      const partition = normalizePartition(cookie.partitionKey, matchedRoot);
      if (!partition.keep) continue;

      const domain = hostOnly ? cleanDomain : `.${cleanDomain}`;
      const path = cookie.path && cookie.path.startsWith("/") ? cookie.path : "/";
      const value = cookie.value ?? "";
      const dedupeKey = `${domain}\t${path}\t${name}\t${hostOnly ? "1" : "0"}\t${partition.value?.topLevelSite ?? ""}`;
      if (seen.has(dedupeKey)) continue;

      const entryBytes =
        encoder.encode(name).length +
        encoder.encode(value).length +
        encoder.encode(domain).length +
        encoder.encode(path).length;
      if (totalCookieBytes + entryBytes > MAX_COOKIE_BYTES) {
        throw new Error("COOKIE_PAYLOAD_TOO_LARGE");
      }

      totalCookieBytes += entryBytes;
      seen.set(dedupeKey, {
        name,
        value,
        domain,
        path,
        hostOnly,
        secure: Boolean(cookie.secure),
        httpOnly: Boolean(cookie.httpOnly),
        expiresAt:
          typeof cookie.expirationDate === "number" && cookie.expirationDate > 0
            ? Math.floor(cookie.expirationDate)
            : null,
        partition: partition.value,
      });

      if (seen.size >= MAX_COOKIES) break;
    }
    if (seen.size >= MAX_COOKIES) break;
  }

  return Array.from(seen.values());
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

async function readTabUserAgent(tabId: number, deps: SessionExportDeps): Promise<string> {
  let rawUa: unknown;
  if (deps.executeScript) {
    rawUa = await deps.executeScript(tabId);
  } else {
    const results = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: () => navigator.userAgent,
    });
    rawUa = results[0]?.result;
  }

  if (typeof rawUa !== "string") {
    throw new Error("INVALID_BROWSER_USER_AGENT");
  }
  const ua = rawUa.trim();
  // Reject empty, oversized, or control-character User-Agent strings before sending to Cove.
  if (!ua || ua.length > MAX_USER_AGENT_LENGTH || hasControlChar(ua)) {
    throw new Error("INVALID_BROWSER_USER_AGENT");
  }
  return ua;
}

export async function collectScopedSiteSession(
  tabUrl: string,
  coveBaseUrl: string,
  deps: SessionExportDeps & { tabId?: number; userAgent?: string } = {},
): Promise<PushSiteSessionV2Request> {
  const profile = matchSessionSiteProfile(tabUrl, coveBaseUrl);
  if (!profile) {
    throw new Error("UNSUPPORTED_SITE");
  }
  const originPattern = exactOriginPatternForUrl(tabUrl);
  if (!originPattern) {
    throw new Error("UNSUPPORTED_SITE");
  }

  const origin = new URL(tabUrl).origin;
  const tabId = deps.tabId ?? 1;
  const cookies = await captureAllowedCookies({ id: tabId, url: tabUrl }, profile, deps);
  if (cookies.length === 0) {
    throw new Error("NO_USABLE_SITE_COOKIES");
  }

  const userAgent = deps.userAgent ?? (await readTabUserAgent(tabId, deps));
  const payload: PushSiteSessionV2Request = {
    protocolVersion: 2,
    siteKey: profile.siteKey,
    capturedOrigin: origin,
    userAgent,
    cookies,
  };

  if (new TextEncoder().encode(JSON.stringify(payload)).length > MAX_REQUEST_BODY_BYTES) {
    throw new Error("PAYLOAD_TOO_LARGE");
  }

  return payload;
}

export async function pushActiveTabSession(
  tabId: number,
  sender: chrome.runtime.MessageSender,
  deps: SessionExportDeps = {},
): Promise<SiteSessionStatusV2> {
  assertTrustedExtensionUi(sender);

  const tabsGet = deps.tabsGet ?? ((id: number) => chrome.tabs.get(id).catch(() => undefined));
  const tab = await tabsGet(tabId);
  if (!tab || !tab.url) throw new Error("NO_SUPPORTED_TAB");
  if (tab.incognito) throw new Error("INCOGNITO_SESSION_EXPORT_DISABLED");

  const getSettings = deps.getSettings ?? (() => settingsCache.get());
  const settings = await getSettings();

  const profile = matchSessionSiteProfile(tab.url, settings.coveUrl);
  const originPattern = exactOriginPatternForUrl(tab.url);
  if (!profile || !originPattern) throw new Error("UNSUPPORTED_SITE");
  const origin = new URL(tab.url).origin;

  const permissionsContains =
    deps.permissionsContains ?? ((perms: chrome.permissions.Permissions) => chrome.permissions.contains(perms));
  const allowed = await permissionsContains({
    permissions: ["cookies"],
    origins: [originPattern],
  });
  if (!allowed) throw new Error("COOKIE_PERMISSION_REQUIRED");

  assertCredentialTransport(settings.coveUrl);

  const client = (deps.clientFor ?? clientFor)(settings);
  let caps;
  try {
    caps = await client.getAccessCapabilities();
  } catch (error) {
    if (error instanceof CoveApiError && error.status === 404) {
      throw new Error("SERVER_SESSION_PUSH_UNAVAILABLE");
    }
    throw error;
  }

  if (
    caps.protocolVersion !== 2 ||
    !caps.sessionPush ||
    (Array.isArray(caps.supportedSiteKeys) && !caps.supportedSiteKeys.includes(profile.siteKey))
  ) {
    throw new Error("SERVER_SESSION_PUSH_UNAVAILABLE");
  }

  const cookies = await captureAllowedCookies(tab, profile, deps);
  if (cookies.length === 0) throw new Error("NO_USABLE_SITE_COOKIES");

  const userAgent = await readTabUserAgent(tabId, deps);

  // Recheck the active tab after async cookie/UA reads so a mid-capture navigation cannot mismatch origin.
  const currentTab = await tabsGet(tabId);
  if (!currentTab || !currentTab.url || currentTab.incognito) {
    throw new Error("TAB_CHANGED_DURING_CAPTURE");
  }
  let currentOrigin: string;
  try {
    currentOrigin = new URL(currentTab.url).origin;
  } catch {
    throw new Error("TAB_CHANGED_DURING_CAPTURE");
  }
  if (currentOrigin !== origin) {
    throw new Error("TAB_CHANGED_DURING_CAPTURE");
  }

  const payload: PushSiteSessionV2Request = {
    protocolVersion: 2,
    siteKey: profile.siteKey,
    capturedOrigin: origin,
    userAgent,
    cookies,
  };

  if (new TextEncoder().encode(JSON.stringify(payload)).length > MAX_REQUEST_BODY_BYTES) {
    throw new Error("PAYLOAD_TOO_LARGE");
  }

  return await client.pushSiteSessionV2(payload);
}

export async function getSiteSessionStatus(
  siteKey: string,
  sender: chrome.runtime.MessageSender,
  deps: SessionExportDeps = {},
): Promise<{ supported: boolean; status: SiteSessionStatusV2 | null; storeState?: string }> {
  assertTrustedExtensionUi(sender);
  const profile = getSessionSiteProfileByKey(siteKey);
  if (!profile) throw new Error("UNSUPPORTED_SITE");

  const settings = await (deps.getSettings ?? (() => settingsCache.get()))();
  assertCredentialTransport(settings.coveUrl);

  const client = (deps.clientFor ?? clientFor)(settings);
  let caps;
  try {
    caps = await client.getAccessCapabilities();
  } catch (error) {
    if (error instanceof CoveApiError && error.status === 404) {
      return { supported: false, status: null };
    }
    throw error;
  }

  if (caps.protocolVersion !== 2 || !caps.sessionPush) {
    return { supported: false, status: null };
  }

  const list = await client.listSessionsV2();
  const status = list.sessions.find((item) => item.siteKey.toLowerCase() === profile.siteKey) ?? null;
  return { supported: true, status, storeState: list.storeState };
}

export async function testSiteSession(
  siteKey: string,
  sender: chrome.runtime.MessageSender,
  deps: SessionExportDeps = {},
): Promise<SiteSessionStatusV2> {
  assertTrustedExtensionUi(sender);
  const profile = getSessionSiteProfileByKey(siteKey);
  if (!profile) throw new Error("UNSUPPORTED_SITE");

  const settings = await (deps.getSettings ?? (() => settingsCache.get()))();
  assertCredentialTransport(settings.coveUrl);

  const client = (deps.clientFor ?? clientFor)(settings);
  return await client.testSiteSessionV2(profile.siteKey);
}

export async function clearSiteSession(
  siteKey: string,
  sender: chrome.runtime.MessageSender,
  deps: SessionExportDeps = {},
): Promise<{ cleared: boolean }> {
  assertTrustedExtensionUi(sender);
  const profile = getSessionSiteProfileByKey(siteKey);
  if (!profile) throw new Error("UNSUPPORTED_SITE");

  const settings = await (deps.getSettings ?? (() => settingsCache.get()))();
  assertCredentialTransport(settings.coveUrl);

  const client = (deps.clientFor ?? clientFor)(settings);
  await client.clearSiteSessionV2(profile.siteKey);
  return { cleared: true };
}
