export interface SessionSiteProfile {
  readonly siteKey: string;
  readonly label: string;
  readonly hosts: readonly string[];
  readonly originPatterns: readonly string[];
  readonly cookieQueryUrls: readonly string[];
  readonly isWantedCookie: (name: string) => boolean;
}

const TRACKER_EXACT_DENYLIST = new Set(["_gid", "_fbp", "_clck", "_clsk", "ads_prefs", "personalization_id"]);

const TRACKER_PREFIX_DENYLIST = ["_ga", "_gat", "_gcl_", "__utm", "_pk_", "amplitude", "mp_", "intercom", "clarity"];

function isDeniedTrackerCookie(lowerName: string): boolean {
  if (TRACKER_EXACT_DENYLIST.has(lowerName)) return true;
  return TRACKER_PREFIX_DENYLIST.some((prefix) => lowerName.startsWith(prefix));
}

function isCloudflareCookie(lowerName: string): boolean {
  return lowerName === "cf_clearance" || lowerName === "__cf_bm" || lowerName === "_cfuvid";
}

function isDefaultFunctionalCookie(lowerName: string): boolean {
  if (isDeniedTrackerCookie(lowerName)) return false;
  if (isCloudflareCookie(lowerName)) return true;
  return (
    lowerName === "phpsessid" ||
    lowerName.startsWith("kt_") ||
    lowerName.includes("sess") ||
    lowerName.includes("auth") ||
    lowerName.includes("token") ||
    lowerName.startsWith("age") ||
    lowerName.startsWith("rta") ||
    lowerName.startsWith("sucuri_cloudproxy_uuid_")
  );
}

export const SESSION_SITE_PROFILES: readonly SessionSiteProfile[] = [
  {
    siteKey: "boyfriend.tv",
    label: "BoyfriendTV",
    hosts: ["boyfriend.tv", "boyfriendtv.com"],
    originPatterns: [
      "https://boyfriend.tv/*",
      "https://*.boyfriend.tv/*",
      "https://boyfriendtv.com/*",
      "https://*.boyfriendtv.com/*",
    ],
    cookieQueryUrls: ["https://www.boyfriend.tv/", "https://www.boyfriendtv.com/"],
    isWantedCookie: (name) => {
      const lower = name.trim().toLowerCase();
      if (isDeniedTrackerCookie(lower)) return false;
      if (isCloudflareCookie(lower)) return true;
      return (
        lower === "phpsessid" ||
        lower === "age_verified" ||
        lower === "rta_terms_accepted" ||
        lower.startsWith("kt_") ||
        lower.startsWith("remember") ||
        lower.startsWith("session") ||
        lower.startsWith("auth")
      );
    },
  },
  {
    siteKey: "thisvid.com",
    label: "ThisVid",
    hosts: ["thisvid.com"],
    originPatterns: ["https://thisvid.com/*", "https://*.thisvid.com/*"],
    cookieQueryUrls: ["https://thisvid.com/"],
    isWantedCookie: (name) => {
      const lower = name.trim().toLowerCase();
      if (isDeniedTrackerCookie(lower)) return false;
      if (isCloudflareCookie(lower)) return true;
      return (
        lower === "phpsessid" ||
        lower === "age_verified" ||
        lower.startsWith("kt_") ||
        lower.startsWith("remember") ||
        lower.startsWith("session") ||
        lower.startsWith("auth")
      );
    },
  },
  {
    siteKey: "x.com",
    label: "X / Twitter",
    hosts: ["x.com", "twitter.com"],
    originPatterns: ["https://x.com/*", "https://*.x.com/*", "https://twitter.com/*", "https://*.twitter.com/*"],
    cookieQueryUrls: ["https://x.com/", "https://twitter.com/"],
    isWantedCookie: (name) => {
      const lower = name.trim().toLowerCase();
      if (isDeniedTrackerCookie(lower)) return false;
      if (isCloudflareCookie(lower)) return true;
      return (
        lower === "auth_token" ||
        lower === "ct0" ||
        lower === "twid" ||
        lower === "guest_id" ||
        lower === "gt" ||
        lower === "att" ||
        lower === "lang"
      );
    },
  },
  {
    siteKey: "justthegays.tv",
    label: "JustTheGays.tv",
    hosts: ["justthegays.tv"],
    originPatterns: ["https://justthegays.tv/*", "https://*.justthegays.tv/*"],
    cookieQueryUrls: ["https://justthegays.tv/"],
    isWantedCookie: (name) => isDefaultFunctionalCookie(name.trim().toLowerCase()),
  },
  {
    siteKey: "justthegays.com",
    label: "JustTheGays.com",
    hosts: ["justthegays.com"],
    originPatterns: ["https://justthegays.com/*", "https://*.justthegays.com/*"],
    cookieQueryUrls: ["https://justthegays.com/"],
    isWantedCookie: (name) => isDefaultFunctionalCookie(name.trim().toLowerCase()),
  },
  {
    siteKey: "gay0day.com",
    label: "Gay0Day",
    hosts: ["gay0day.com"],
    originPatterns: ["https://gay0day.com/*", "https://*.gay0day.com/*"],
    cookieQueryUrls: ["https://gay0day.com/"],
    isWantedCookie: (name) => isDefaultFunctionalCookie(name.trim().toLowerCase()),
  },
  {
    siteKey: "gayfappy.com",
    label: "GayFappy",
    hosts: ["gayfappy.com"],
    originPatterns: ["https://gayfappy.com/*", "https://*.gayfappy.com/*"],
    cookieQueryUrls: ["https://gayfappy.com/"],
    isWantedCookie: (name) => isDefaultFunctionalCookie(name.trim().toLowerCase()),
  },
  {
    siteKey: "gayporntube.com",
    label: "GayPornTube",
    hosts: ["gayporntube.com"],
    originPatterns: ["https://gayporntube.com/*", "https://*.gayporntube.com/*"],
    cookieQueryUrls: ["https://gayporntube.com/"],
    isWantedCookie: (name) => isDefaultFunctionalCookie(name.trim().toLowerCase()),
  },
];

function isIpLiteral(hostname: string): boolean {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) return true;
  if (hostname.startsWith("[") && hostname.endsWith("]")) return true;
  return false;
}

export function matchSessionSiteProfile(rawTabUrl: string, coveBaseUrl?: string): SessionSiteProfile | null {
  let parsed: URL;
  try {
    parsed = new URL(rawTabUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;

  const host = parsed.hostname
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
  if (!host || host === "localhost" || isIpLiteral(host) || host.endsWith(".local") || host.endsWith(".ts.net")) {
    return null;
  }

  if (coveBaseUrl) {
    try {
      const coveHost = new URL(coveBaseUrl).hostname
        .trim()
        .toLowerCase()
        .replace(/^www\./, "");
      if (host === coveHost) return null;
    } catch {
      // ignore invalid coveBaseUrl
    }
  }

  for (const profile of SESSION_SITE_PROFILES) {
    if (profile.hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))) {
      return profile;
    }
  }

  return null;
}
