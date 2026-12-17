import { describe, expect, it, vi } from "vitest";
import { CoveApiError, createCoveClient, type CoveClient } from "../shared/cove/client";
import type { AccessCapabilities, PushSiteSessionV2Request, SiteSessionStatusV2 } from "../shared/cove/types";
import { exactOriginPatternForUrl, matchSessionSiteProfile, SESSION_SITE_PROFILES } from "../shared/session-profiles";
import { DEFAULT_SETTINGS } from "../shared/settings";
import { installChromeMock } from "../test/chrome-mock";
import {
  assertCredentialTransport,
  assertTrustedExtensionUi,
  clearSiteSession,
  collectScopedSiteSession,
  getSiteSessionStatus,
  pushActiveTabSession,
  testSiteSession,
  type SessionExportDeps,
} from "./session-export";

function makeCookie(overrides: Partial<chrome.cookies.Cookie>): chrome.cookies.Cookie {
  return {
    name: "cookie",
    value: "val",
    domain: ".x.com",
    hostOnly: false,
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "lax",
    session: false,
    storeId: "0",
    expirationDate: 1893456000,
    ...overrides,
  };
}

function makeStatusV2(overrides: Partial<SiteSessionStatusV2> = {}): SiteSessionStatusV2 {
  return {
    siteKey: "x.com",
    sessionId: "sess-1234",
    revision: 1,
    capturedAt: "2026-12-18T00:00:00Z",
    retainUntil: "2026-12-19T00:00:00Z",
    usableUnpartitionedCookieCount: 2,
    browserOnlyCookieCount: 0,
    cookieNames: ["auth_token", "ct0"],
    verificationState: "UNVERIFIED",
    barrierState: "READY",
    canProbe: true,
    requiresUserAction: false,
    storeState: "READY",
    ...overrides,
  };
}

function makeCapabilities(overrides: Partial<AccessCapabilities> = {}): AccessCapabilities {
  return {
    protocolVersion: 2,
    sessionPush: true,
    encryptedPersistence: true,
    structuredCookies: true,
    partitionedCookies: "browser-only",
    sessionHeadersByExactUri: true,
    supportedSiteKeys: SESSION_SITE_PROFILES.map((p) => p.siteKey),
    resolverBackends: ["native", "yt-dlp"],
    browserWorker: false,
    storeState: "READY",
    ...overrides,
  };
}

function makePanelSender(overrides: Partial<chrome.runtime.MessageSender> = {}): chrome.runtime.MessageSender {
  return {
    id: chrome.runtime.id,
    url: chrome.runtime.getURL("panel.html"),
    ...overrides,
  };
}

function makeFakeClient(overrides: Partial<CoveClient> = {}): CoveClient {
  return {
    baseUrl: "http://127.0.0.1:5073",
    status: vi.fn(async () => ({ version: "1.8.0", authEnabled: false })),
    listDownloaders: vi.fn(async () => []),
    match: vi.fn(async () => []),
    startDownload: vi.fn(async () => ({ jobId: "j1" })),
    startBatch: vi.fn(async () => ({ jobId: "b1", queuedCount: 0 })),
    listJobs: vi.fn(async () => []),
    listJobHistory: vi.fn(async () => []),
    getJob: vi.fn(async () => {
      throw new Error("not implemented");
    }),
    cancelJob: vi.fn(async () => undefined),
    pushSession: vi.fn(),
    listSessions: vi.fn(async () => []),
    getAccessCapabilities: vi.fn(async () => makeCapabilities()),
    listSessionsV2: vi.fn(async () => ({ storeState: "READY", sessions: [makeStatusV2()] })),
    pushSiteSessionV2: vi.fn(async (req: PushSiteSessionV2Request) =>
      makeStatusV2({
        siteKey: req.siteKey,
        usableUnpartitionedCookieCount: req.cookies.filter((c) => !c.partition).length,
        browserOnlyCookieCount: req.cookies.filter((c) => Boolean(c.partition)).length,
        cookieNames: req.cookies.map((c) => c.name),
      }),
    ),
    testSiteSessionV2: vi.fn(async (siteKey) => makeStatusV2({ siteKey, verificationState: "VALIDATED" })),
    clearSiteSessionV2: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("session-profiles & exactOriginPatternForUrl", () => {
  it("rejects non-HTTPS, userinfo, non-default port, IPs, localhost, .local, .ts.net, Cove host, and lookalikes", () => {
    const blocked = [
      "https://mail.google.com/mail/u/0/#inbox",
      "https://cove.tail971353.ts.net/videos",
      "http://127.0.0.1:5073/videos",
      "http://localhost:5073/",
      "https://localhost/videos",
      "https://127.0.0.1/videos",
      "https://[::1]/videos",
      "https://x.com:8443/home",
      "https://user:pass@x.com/home",
      "http://x.com/creator/status/123",
      "https://evilx.com/home",
      "https://notthisvid.com/videos/1",
      "https://cove.example.com/videos",
      "https://www.cove.example.com/videos",
      "not-a-url",
    ];

    for (const url of blocked) {
      expect(matchSessionSiteProfile(url, "https://cove.example.com")).toBeNull();
    }
  });

  it("computes exact origin patterns only for strict HTTPS non-IP URLs", () => {
    expect(exactOriginPatternForUrl("https://www.boyfriend.tv/videos/123?x=1")).toBe("https://www.boyfriend.tv/*");
    expect(exactOriginPatternForUrl("https://x.com/home")).toBe("https://x.com/*");
    expect(exactOriginPatternForUrl("http://x.com/home")).toBeNull();
    expect(exactOriginPatternForUrl("https://x.com:8443/home")).toBeNull();
    expect(exactOriginPatternForUrl("https://user@x.com/home")).toBeNull();
    expect(exactOriginPatternForUrl("https://127.0.0.1/")).toBeNull();
    expect(exactOriginPatternForUrl("https://[::1]/")).toBeNull();
    expect(exactOriginPatternForUrl("https://localhost/")).toBeNull();
  });

  it("enforces case-sensitive SitePolicyRegistry cookie allowlists for all 8 site keys", () => {
    const x = matchSessionSiteProfile("https://x.com/home")!;
    expect(x.siteKey).toBe("x.com");
    expect(x.isWantedCookie("auth_token")).toBe(true);
    expect(x.isWantedCookie("ct0")).toBe(true);
    expect(x.isWantedCookie("AUTH_TOKEN")).toBe(false);
    expect(x.isWantedCookie("random_auth")).toBe(false);
    expect(x.isWantedCookie("my_session")).toBe(false);
    expect(x.isWantedCookie("csrf_token")).toBe(false);
    expect(x.isWantedCookie("_GA_123")).toBe(false);

    const bf = matchSessionSiteProfile("https://www.boyfriend.tv/videos/1")!;
    expect(bf.siteKey).toBe("boyfriend.tv");
    expect(bf.isWantedCookie("PHPSESSID")).toBe(true);
    expect(bf.isWantedCookie("phpsessid")).toBe(false);
    expect(bf.isWantedCookie("kt_member")).toBe(true);
    expect(bf.isWantedCookie("KT_member")).toBe(false);
    expect(bf.isWantedCookie("cf_clearance")).toBe(true);
    expect(bf.isWantedCookie("CF_CLEARANCE")).toBe(false);
    expect(bf.isWantedCookie("remember_me")).toBe(true);

    const jtgCom = matchSessionSiteProfile("https://justthegays.com/post")!;
    expect(jtgCom.siteKey).toBe("justthegays.com");
    expect(jtgCom.isWantedCookie("sucuri_cloudproxy_uuid_123")).toBe(true);
    expect(jtgCom.isWantedCookie("wordpress_logged_in_abc")).toBe(true);
    expect(jtgCom.isWantedCookie("kt_member")).toBe(false);

    for (const siteKey of [
      "boyfriend.tv",
      "thisvid.com",
      "x.com",
      "justthegays.tv",
      "justthegays.com",
      "gay0day.com",
      "gayfappy.com",
      "gayporntube.com",
    ]) {
      expect(matchSessionSiteProfile(`https://${siteKey}/`)?.siteKey).toBe(siteKey);
    }
  });
});

describe("assertTrustedExtensionUi & assertCredentialTransport", () => {
  it("rejects content-script senders, foreign extensions, and non-UI pages", () => {
    installChromeMock();
    expect(() =>
      assertTrustedExtensionUi({
        id: chrome.runtime.id,
        tab: { id: 1 } as chrome.tabs.Tab,
        url: "https://x.com/example/status/1",
      }),
    ).toThrow("SESSION_ACTION_REQUIRES_EXTENSION_UI");

    expect(() =>
      assertTrustedExtensionUi({
        id: "other-extension",
        url: chrome.runtime.getURL("panel.html"),
      }),
    ).toThrow("SESSION_ACTION_REQUIRES_EXTENSION_UI");

    expect(() =>
      assertTrustedExtensionUi({
        id: chrome.runtime.id,
        url: chrome.runtime.getURL("content.html"),
      }),
    ).toThrow("UNTRUSTED_SESSION_ACTION");

    expect(() => assertTrustedExtensionUi(makePanelSender())).not.toThrow();
    expect(() =>
      assertTrustedExtensionUi(makePanelSender({ url: chrome.runtime.getURL("options.html") })),
    ).not.toThrow();
  });

  it("allows HTTPS and loopback HTTP, and rejects remote HTTP and credentialed base URLs", () => {
    expect(() => assertCredentialTransport("https://cove.example.com")).not.toThrow();
    expect(() => assertCredentialTransport("http://localhost:5073")).not.toThrow();
    expect(() => assertCredentialTransport("http://127.0.0.1:5073")).not.toThrow();
    expect(() => assertCredentialTransport("http://[::1]:5073")).not.toThrow();

    expect(() => assertCredentialTransport("http://192.168.1.50:5073")).toThrow("REMOTE_SESSION_PUSH_REQUIRES_HTTPS");
    expect(() => assertCredentialTransport("http://cove.example.com:5073")).toThrow(
      "REMOTE_SESSION_PUSH_REQUIRES_HTTPS",
    );
    expect(() => assertCredentialTransport("https://user:pass@cove.example.com")).toThrow("INVALID_COVE_BASE_URL");
    expect(() => assertCredentialTransport("https://cove.example.com/?a=1")).toThrow("INVALID_COVE_BASE_URL");
    expect(() => assertCredentialTransport("ftp://cove.example.com")).toThrow("INVALID_COVE_BASE_URL");
  });
});

describe("pushActiveTabSession & collectScopedSiteSession", () => {
  it("blocks incognito tabs with zero cookie reads", async () => {
    installChromeMock();
    const getCookies = vi.fn();
    await expect(
      pushActiveTabSession(1, makePanelSender(), {
        tabsGet: async () => ({ id: 1, url: "https://x.com/home", incognito: true }) as chrome.tabs.Tab,
        getCookies,
      }),
    ).rejects.toThrow("INCOGNITO_SESSION_EXPORT_DISABLED");
    expect(getCookies).not.toHaveBeenCalled();
  });

  it("requires exact-origin cookies permission before touching capabilities or cookies", async () => {
    installChromeMock();
    const permissionsContains = vi.fn(async () => false);
    const getCookies = vi.fn();
    const client = makeFakeClient();

    await expect(
      pushActiveTabSession(7, makePanelSender(), {
        tabsGet: async () => ({ id: 7, url: "https://www.boyfriend.tv/videos/1", incognito: false }) as chrome.tabs.Tab,
        getSettings: async () => ({ ...DEFAULT_SETTINGS, coveUrl: "http://127.0.0.1:5073" }),
        permissionsContains,
        clientFor: () => client,
        getCookies,
      }),
    ).rejects.toThrow("COOKIE_PERMISSION_REQUIRED");

    expect(permissionsContains).toHaveBeenCalledWith({
      permissions: ["cookies"],
      origins: ["https://www.boyfriend.tv/*"],
    });
    expect(client.getAccessCapabilities).not.toHaveBeenCalled();
    expect(getCookies).not.toHaveBeenCalled();
  });

  it("rejects push when server capabilities lack v2 sessionPush or siteKey", async () => {
    installChromeMock();
    const getCookies = vi.fn();
    const client = makeFakeClient({
      getAccessCapabilities: vi.fn(async () => makeCapabilities({ protocolVersion: 1, sessionPush: false })),
    });

    await expect(
      pushActiveTabSession(1, makePanelSender(), {
        tabsGet: async () => ({ id: 1, url: "https://x.com/home", incognito: false }) as chrome.tabs.Tab,
        getSettings: async () => ({ ...DEFAULT_SETTINGS, coveUrl: "http://127.0.0.1:5073" }),
        permissionsContains: async () => true,
        clientFor: () => client,
        getCookies,
      }),
    ).rejects.toThrow("SERVER_SESSION_PUSH_UNAVAILABLE");

    const client404 = makeFakeClient({
      getAccessCapabilities: vi.fn(async () => {
        throw new CoveApiError("Not Found", 404, null);
      }),
    });
    await expect(
      pushActiveTabSession(1, makePanelSender(), {
        tabsGet: async () => ({ id: 1, url: "https://x.com/home", incognito: false }) as chrome.tabs.Tab,
        getSettings: async () => ({ ...DEFAULT_SETTINGS, coveUrl: "http://127.0.0.1:5073" }),
        permissionsContains: async () => true,
        clientFor: () => client404,
        getCookies,
      }),
    ).rejects.toThrow("SERVER_SESSION_PUSH_UNAVAILABLE");
    expect(getCookies).not.toHaveBeenCalled();
  });

  it("enforces storeId, partitionKey, alias, expiry, and path-duplicate isolation", async () => {
    installChromeMock();
    const nowMs = 1_700_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);
    const getCookies = vi.fn(async (details: chrome.cookies.GetAllDetails) => {
      expect(details.storeId).toBe("store-main");
      if (details.partitionKey) {
        return [
          // Valid same-site partitioned cookie
          makeCookie({
            name: "gt",
            value: "part-ok",
            domain: ".x.com",
            storeId: "store-main",
            partitionKey: { topLevelSite: "https://x.com", hasCrossSiteAncestor: false },
          }),
          // Cross-site topLevelSite must be dropped
          makeCookie({
            name: "att",
            value: "cross-site",
            domain: ".x.com",
            storeId: "store-main",
            partitionKey: { topLevelSite: "https://other.example", hasCrossSiteAncestor: false },
          }),
          // hasCrossSiteAncestor=true must be dropped
          makeCookie({
            name: "lang",
            value: "embedded",
            domain: ".x.com",
            storeId: "store-main",
            partitionKey: { topLevelSite: "https://x.com", hasCrossSiteAncestor: true },
          }),
        ];
      }
      if (details.domain === "x.com") {
        return [
          makeCookie({ name: "auth_token", value: "tok1", domain: ".x.com", path: "/", storeId: "store-main" }),
          // Duplicate name on a distinct path must be retained
          makeCookie({ name: "auth_token", value: "tok2", domain: ".x.com", path: "/account", storeId: "store-main" }),
          // Wrong cookie store must be dropped
          makeCookie({ name: "ct0", value: "wrong-store", domain: ".x.com", storeId: "store-other" }),
          // Alias domain (.twitter.com) must NOT be mixed into an x.com capture
          makeCookie({ name: "ct0", value: "twitter-alias", domain: ".twitter.com", storeId: "store-main" }),
          // Expired cookie must be dropped
          makeCookie({
            name: "twid",
            value: "expired",
            domain: ".x.com",
            storeId: "store-main",
            expirationDate: nowSec - 10,
          }),
          // Tracker must be dropped
          makeCookie({ name: "_ga", value: "tracker", domain: ".x.com", storeId: "store-main" }),
        ];
      }
      return [makeCookie({ name: "ct0", value: "csrf-main", domain: ".x.com", storeId: "store-main" })];
    });

    const client = makeFakeClient();
    const status = await pushActiveTabSession(5, makePanelSender(), {
      tabsGet: async () => ({ id: 5, url: "https://x.com/home", incognito: false }) as chrome.tabs.Tab,
      getSettings: async () => ({ ...DEFAULT_SETTINGS, coveUrl: "https://cove.example.com" }),
      permissionsContains: async () => true,
      getAllCookieStores: async () => [
        { id: "store-other", tabIds: [2] },
        { id: "store-main", tabIds: [5] },
      ],
      getPartitionKey: async () => ({ partitionKey: { topLevelSite: "https://x.com", hasCrossSiteAncestor: false } }),
      getCookies,
      executeScript: async () => "Mozilla/5.0 ProtocolV2",
      clientFor: () => client,
      now: () => nowMs,
    });

    expect(status.usableUnpartitionedCookieCount).toBe(3);
    expect(status.browserOnlyCookieCount).toBe(1);

    const pushed = vi.mocked(client.pushSiteSessionV2).mock.calls[0]![0];
    expect(pushed.protocolVersion).toBe(2);
    expect(pushed.siteKey).toBe("x.com");
    expect(pushed.capturedOrigin).toBe("https://x.com");
    expect(pushed.userAgent).toBe("Mozilla/5.0 ProtocolV2");
    expect(pushed.cookies.map((c) => `${c.name}@${c.path}:${c.value}`)).toEqual([
      "ct0@/:csrf-main",
      "auth_token@/:tok1",
      "auth_token@/account:tok2",
      "gt@/:part-ok",
    ]);
    expect(pushed.cookies.find((c) => c.name === "gt")?.partition).toEqual({
      topLevelSite: "https://x.com",
      hasCrossSiteAncestor: false,
    });

    // Browser-internal fields and storage must stay clean
    const first = pushed.cookies[0] as unknown as Record<string, unknown>;
    expect(first.storeId).toBeUndefined();
    expect(first.sameSite).toBeUndefined();
    expect(await chrome.storage.local.get(null)).toEqual({});
    expect(await chrome.storage.sync.get(null)).toEqual({});
  });

  it("aborts if the active tab navigates to a different origin mid-capture", async () => {
    installChromeMock();
    const client = makeFakeClient();
    let callCount = 0;

    await expect(
      pushActiveTabSession(9, makePanelSender(), {
        tabsGet: async () => {
          callCount++;
          return {
            id: 9,
            url: callCount === 1 ? "https://thisvid.com/videos/1" : "https://evil.example/phish",
            incognito: false,
          } as chrome.tabs.Tab;
        },
        getSettings: async () => ({ ...DEFAULT_SETTINGS, coveUrl: "http://127.0.0.1:5073" }),
        permissionsContains: async () => true,
        getAllCookieStores: async () => [{ id: "0", tabIds: [9] }],
        getCookies: async () => [makeCookie({ name: "PHPSESSID", value: "php1", domain: ".thisvid.com" })],
        executeScript: async () => "Mozilla/5.0 UA",
        clientFor: () => client,
      }),
    ).rejects.toThrow("TAB_CHANGED_DURING_CAPTURE");

    expect(client.pushSiteSessionV2).not.toHaveBeenCalled();
  });

  it("rejects invalid User-Agent values captured from the active tab", async () => {
    installChromeMock();
    const client = makeFakeClient();

    await expect(
      pushActiveTabSession(3, makePanelSender(), {
        tabsGet: async () => ({ id: 3, url: "https://thisvid.com/videos/1", incognito: false }) as chrome.tabs.Tab,
        getSettings: async () => ({ ...DEFAULT_SETTINGS, coveUrl: "http://127.0.0.1:5073" }),
        permissionsContains: async () => true,
        getAllCookieStores: async () => [{ id: "0", tabIds: [3] }],
        getCookies: async () => [makeCookie({ name: "PHPSESSID", value: "php1", domain: ".thisvid.com" })],
        executeScript: async () => "Bad\r\nHeader-Injection",
        clientFor: () => client,
      }),
    ).rejects.toThrow("INVALID_BROWSER_USER_AGENT");

    expect(client.pushSiteSessionV2).not.toHaveBeenCalled();
  });

  it("falls back gracefully if partitioned cookie queries throw (Chrome < 119)", async () => {
    const getCookies = vi.fn(async (details: chrome.cookies.GetAllDetails) => {
      if (details.partitionKey) {
        throw new Error("Unexpected property: partitionKey");
      }
      if (details.domain === "boyfriendtv.com") {
        return [
          makeCookie({ name: "PHPSESSID", value: "bf1", domain: "www.boyfriendtv.com", hostOnly: true }),
          // Isolate away boyfriend.tv cookies when active tab is boyfriendtv.com
          makeCookie({ name: "kt_member", value: "other-alias", domain: ".boyfriend.tv" }),
        ];
      }
      return [];
    });

    const payload = await collectScopedSiteSession("https://www.boyfriendtv.com/videos/123/", "http://127.0.0.1:5073", {
      getAllCookieStores: async () => [{ id: "0", tabIds: [1] }],
      getCookies,
      userAgent: "Mozilla/5.0 TestUA",
    });

    expect(payload.protocolVersion).toBe(2);
    expect(payload.siteKey).toBe("boyfriend.tv");
    expect(payload.capturedOrigin).toBe("https://www.boyfriendtv.com");
    expect(payload.cookies).toHaveLength(1);
    expect(payload.cookies[0]).toMatchObject({
      name: "PHPSESSID",
      domain: "www.boyfriendtv.com",
      hostOnly: true,
      partition: null,
    });
  });

  it("enforces cookie byte and count caps before sending", async () => {
    const hugeCookies = Array.from({ length: 30 }, (_, index) =>
      makeCookie({ name: "kt_member", value: `val-${index}`, domain: ".thisvid.com", path: `/p${index}` }),
    );
    const capped = await collectScopedSiteSession("https://thisvid.com/v/1", "http://127.0.0.1:5073", {
      getAllCookieStores: async () => [{ id: "0", tabIds: [1] }],
      getCookies: async (d) => (d.domain === "thisvid.com" && !d.partitionKey ? hugeCookies : []),
      userAgent: "Mozilla/5.0",
    });
    expect(capped.cookies).toHaveLength(25);

    await expect(
      collectScopedSiteSession("https://thisvid.com/v/1", "http://127.0.0.1:5073", {
        getAllCookieStores: async () => [{ id: "0", tabIds: [1] }],
        getCookies: async () => [
          makeCookie({ name: "PHPSESSID", value: "x".repeat(17 * 1024), domain: ".thisvid.com" }),
        ],
        userAgent: "Mozilla/5.0",
      }),
    ).rejects.toThrow("COOKIE_PAYLOAD_TOO_LARGE");
  });

  it("supports status, test, and clear helpers with trusted UI and transport checks", async () => {
    installChromeMock();
    const client = makeFakeClient();
    const deps: SessionExportDeps = {
      getSettings: async () => ({ ...DEFAULT_SETTINGS, coveUrl: "https://cove.example.com" }),
      clientFor: () => client,
    };

    const status = await getSiteSessionStatus("x.com", makePanelSender(), deps);
    expect(status.supported).toBe(true);
    expect(status.status?.siteKey).toBe("x.com");

    const tested = await testSiteSession("x.com", makePanelSender(), deps);
    expect(tested.verificationState).toBe("VALIDATED");

    const cleared = await clearSiteSession("x.com", makePanelSender(), deps);
    expect(cleared).toEqual({ cleared: true });
    expect(client.clearSiteSessionV2).toHaveBeenCalledWith("x.com");
  });
});

describe("CoveClient v2 transport & redirect protection", () => {
  it("uses redirect:'error' and AbortSignal on v2 session endpoints and omits request body from network errors", async () => {
    const fetchMock = vi.fn(async (_input: string, init?: RequestInit) => {
      expect(init?.redirect).toBe("error");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return new Response(JSON.stringify(makeCapabilities()), { status: 200 });
    });

    const client = createCoveClient({ baseUrl: "https://cove.example.com", token: "pat" }, fetchMock);
    const caps = await client.getAccessCapabilities();
    expect(caps.protocolVersion).toBe(2);

    const redirectReject = vi.fn(async () => {
      throw new TypeError("Failed to fetch: redirect mode is error");
    });
    const secretClient = createCoveClient({ baseUrl: "https://cove.example.com", token: "pat" }, redirectReject);
    let caught: unknown;
    try {
      await secretClient.pushSiteSessionV2({
        protocolVersion: 2,
        siteKey: "x.com",
        capturedOrigin: "https://x.com",
        userAgent: "UA",
        cookies: [
          {
            name: "auth_token",
            value: "SUPER_SECRET_VALUE",
            domain: ".x.com",
            path: "/",
            hostOnly: false,
            secure: true,
            httpOnly: true,
            expiresAt: null,
            partition: null,
          },
        ],
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(CoveApiError);
    expect(JSON.stringify(caught)).not.toContain("SUPER_SECRET_VALUE");
  });

  it("handles 204 No Content on clearSiteSessionV2 and maps 413/400 error codes", async () => {
    const fetchDelete = vi.fn(async (input: string, init?: RequestInit) => {
      expect(input).toBe("https://cove.example.com/api/ext/batch-downloader/sessions/v2/x.com");
      expect(init?.method).toBe("DELETE");
      expect(init?.redirect).toBe("error");
      return new Response(null, { status: 204 });
    });
    const client = createCoveClient({ baseUrl: "https://cove.example.com", token: "" }, fetchDelete);
    await expect(client.clearSiteSessionV2("x.com")).resolves.toBeUndefined();

    const fetch413 = vi.fn(async () => new Response(JSON.stringify({ code: "PAYLOAD_TOO_LARGE" }), { status: 413 }));
    const client413 = createCoveClient({ baseUrl: "https://cove.example.com", token: "" }, fetch413);
    await expect(
      client413.pushSiteSessionV2({ protocolVersion: 2, siteKey: "x.com", cookies: [] }),
    ).rejects.toMatchObject({ status: 413, code: "PAYLOAD_TOO_LARGE" });
  });
});
