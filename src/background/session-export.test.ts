import { describe, expect, it, vi } from "vitest";
import { matchSessionSiteProfile } from "../shared/session-profiles";
import { collectScopedSiteSession } from "./session-export";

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

describe("session-profiles & collectScopedSiteSession", () => {
  it("rejects unlisted, non-HTTPS, loopback, local, and Tailscale domains with zero cookie reads", async () => {
    const getCookies = vi.fn();
    const blocked = [
      "https://mail.google.com/mail/u/0/#inbox",
      "https://cove.tail971353.ts.net/videos",
      "http://127.0.0.1:5073/videos",
      "http://localhost:5073/",
      "http://x.com/creator/status/123",
      "https://unlisted-example.org/watch/1",
    ];

    for (const url of blocked) {
      expect(matchSessionSiteProfile(url, "https://cove.tail971353.ts.net")).toBeNull();
      await expect(collectScopedSiteSession(url, "https://cove.tail971353.ts.net", { getCookies })).rejects.toThrow(
        /supported HTTPS downloader sites/i,
      );
    }

    expect(getCookies).not.toHaveBeenCalled();
  });

  it("queries only explicit HTTPS site URLs, strips trackers, and keeps only wanted cookies", async () => {
    const getCookies = vi.fn(async (details: chrome.cookies.GetAllDetails) => {
      if (details.url === "https://x.com/") {
        return [
          makeCookie({ name: "auth_token", value: "tok123", domain: ".x.com" }),
          makeCookie({ name: "ct0", value: "csrf456", domain: ".x.com", httpOnly: false }),
          makeCookie({ name: "_ga", value: "GA1.2.999", domain: ".x.com" }),
          makeCookie({ name: "_gid", value: "GID.1", domain: ".x.com" }),
          makeCookie({ name: "_fbp", value: "fb.1", domain: ".x.com" }),
          makeCookie({ name: "ads_prefs", value: "1", domain: ".x.com" }),
          makeCookie({ name: "personalization_id", value: "v1_abc", domain: ".x.com" }),
        ];
      }
      return [];
    });

    const result = await collectScopedSiteSession("https://x.com/creator/status/999", "http://127.0.0.1:5073", {
      getCookies,
      userAgent: "Mozilla/5.0 TestUA",
    });

    expect(getCookies).toHaveBeenCalledTimes(2);
    for (const [callArg] of getCookies.mock.calls) {
      expect(callArg.url).toMatch(/^https:\/\//);
      expect(Object.keys(callArg)).toEqual(["url"]);
    }

    expect(result.siteKey).toBe("x.com");
    expect(result.userAgent).toBe("Mozilla/5.0 TestUA");
    expect(result.cookies.map((c) => c.name)).toEqual(["auth_token", "ct0"]);
    // Ensure browser-internal fields (storeId, sameSite) are never serialized
    const firstCookie = result.cookies[0] as unknown as Record<string, unknown>;
    expect(firstCookie.storeId).toBeUndefined();
    expect(firstCookie.sameSite).toBeUndefined();
  });

  it("keeps boyfriend.tv functional session/WAF/consent cookies and strips trackers", async () => {
    const getCookies = vi.fn(async (details: chrome.cookies.GetAllDetails) => {
      if (details.url === "https://www.boyfriend.tv/") {
        return [
          makeCookie({ name: "PHPSESSID", value: "sess1", domain: "www.boyfriend.tv" }),
          makeCookie({ name: "cf_clearance", value: "cf1", domain: ".boyfriend.tv" }),
          makeCookie({ name: "age_verified", value: "1", domain: ".boyfriend.tv", httpOnly: false }),
          makeCookie({ name: "kt_member", value: "m1", domain: ".boyfriend.tv" }),
          makeCookie({ name: "_ga_ABC123", value: "1", domain: ".boyfriend.tv" }),
        ];
      }
      return [];
    });

    const result = await collectScopedSiteSession(
      "https://www.boyfriendtv.com/videos/123/test/",
      "http://127.0.0.1:5073",
      {
        getCookies,
        userAgent: "Mozilla/5.0 TestUA",
      },
    );

    expect(result.siteKey).toBe("boyfriend.tv");
    expect(result.cookies.map((c) => c.name)).toEqual(["PHPSESSID", "cf_clearance", "age_verified", "kt_member"]);
  });
});
