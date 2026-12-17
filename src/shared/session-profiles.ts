export interface SessionSiteProfile {
  readonly siteKey: string;
  readonly label: string;
  /** Canonical cookie domain roots belonging to this site key (aliases remain isolated per root). */
  readonly hosts: readonly string[];
  /** Case-sensitive exact cookie names permitted by SitePolicyRegistry. */
  readonly exactCookieNames: readonly string[];
  /** Case-sensitive cookie name prefixes permitted by SitePolicyRegistry. */
  readonly cookiePrefixes: readonly string[];
  readonly isWantedCookie: (name: string) => boolean;
}

const TRACKER_EXACT_DENYLIST = new Set(["_gid", "_fbp", "_clck", "_clsk", "ads_prefs", "personalization_id"]);

const TRACKER_PREFIX_DENYLIST = ["_ga", "_gat", "_gcl_", "__utm", "_pk_", "amplitude", "mp_", "intercom", "clarity"];

const CLOUDFLARE_EXACT_COOKIES = new Set(["cf_clearance", "__cf_bm", "_cfuvid"]);

export function isDeniedTrackerCookie(name: string): boolean {
  const lower = name.trim().toLowerCase();
  if (TRACKER_EXACT_DENYLIST.has(lower)) return true;
  return TRACKER_PREFIX_DENYLIST.some((prefix) => lower.startsWith(prefix));
}

function makeWantedCookieMatcher(
  exactCookieNames: readonly string[],
  cookiePrefixes: readonly string[],
): (name: string) => boolean {
  const exact = new Set(exactCookieNames);
  return (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return false;
    if (isDeniedTrackerCookie(trimmed)) return false;
    if (CLOUDFLARE_EXACT_COOKIES.has(trimmed)) return true;
    return exact.has(trimmed) || cookiePrefixes.some((prefix) => trimmed.startsWith(prefix));
  };
}

function createProfile(spec: {
  siteKey: string;
  label: string;
  hosts: readonly string[];
  exactCookieNames: readonly string[];
  cookiePrefixes: readonly string[];
}): SessionSiteProfile {
  return {
    ...spec,
    isWantedCookie: makeWantedCookieMatcher(spec.exactCookieNames, spec.cookiePrefixes),
  };
}

export const SESSION_SITE_PROFILES: readonly SessionSiteProfile[] = [
  createProfile({
    siteKey: "boyfriend.tv",
    label: "BoyfriendTV",
    hosts: ["boyfriend.tv", "boyfriendtv.com"],
    exactCookieNames: [
      "PHPSESSID",
      "age_verified",
      "rta_terms_accepted",
      "remember_me",
      "kt_member",
      "kt_ips",
      "kt_tcookie",
    ],
    cookiePrefixes: ["kt_"],
  }),
  createProfile({
    siteKey: "thisvid.com",
    label: "ThisVid",
    hosts: ["thisvid.com"],
    exactCookieNames: ["PHPSESSID", "age_verified", "kt_member", "kt_ips", "kt_tcookie"],
    cookiePrefixes: ["kt_"],
  }),
  createProfile({
    siteKey: "x.com",
    label: "X / Twitter",
    hosts: ["x.com", "twitter.com"],
    exactCookieNames: ["auth_token", "ct0", "twid", "guest_id", "gt", "att", "lang"],
    cookiePrefixes: [],
  }),
  createProfile({
    siteKey: "justthegays.tv",
    label: "JustTheGays.tv",
    hosts: ["justthegays.tv"],
    exactCookieNames: ["PHPSESSID", "age_verified", "rta_terms_accepted", "kt_member", "kt_ips", "kt_tcookie"],
    cookiePrefixes: ["kt_"],
  }),
  createProfile({
    siteKey: "justthegays.com",
    label: "JustTheGays.com",
    hosts: ["justthegays.com"],
    exactCookieNames: ["PHPSESSID", "age_verified"],
    cookiePrefixes: ["sucuri_cloudproxy_uuid_", "wordpress_logged_in_", "wordpress_sec_", "wp-settings-"],
  }),
  createProfile({
    siteKey: "gay0day.com",
    label: "Gay0Day",
    hosts: ["gay0day.com"],
    exactCookieNames: ["PHPSESSID", "age_verified", "kt_member", "kt_ips", "kt_tcookie"],
    cookiePrefixes: ["kt_"],
  }),
  createProfile({
    siteKey: "gayfappy.com",
    label: "GayFappy",
    hosts: ["gayfappy.com"],
    exactCookieNames: ["PHPSESSID", "age_verified", "kt_member", "kt_ips", "kt_tcookie"],
    cookiePrefixes: ["kt_"],
  }),
  createProfile({
    siteKey: "gayporntube.com",
    label: "GayPornTube",
    hosts: ["gayporntube.com"],
    exactCookieNames: ["PHPSESSID", "age_verified", "kt_member", "kt_ips", "kt_tcookie"],
    cookiePrefixes: ["kt_"],
  }),
];

export function isIpLiteral(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) return true;
  if (clean.includes(":") || (clean.startsWith("[") && clean.endsWith("]"))) return true;
  return false;
}

export function normalizeSessionHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.+$/, "");
}

export function hostMatchesDomain(hostname: string, domain: string): boolean {
  const cleanHost = normalizeSessionHostname(hostname);
  const cleanDomain = normalizeSessionHostname(domain).replace(/^\.+/, "");
  if (!cleanHost || !cleanDomain) return false;
  return cleanHost === cleanDomain || cleanHost.endsWith(`.${cleanDomain}`);
}

function parseStrictHttpsUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port !== "") return null;

  const host = normalizeSessionHostname(parsed.hostname);
  if (!host || host === "localhost" || isIpLiteral(host) || host.endsWith(".local") || host.endsWith(".ts.net")) {
    return null;
  }
  if (!host.includes(".")) return null;

  return parsed;
}

export function exactOriginPatternForUrl(rawUrl: string): string | null {
  const parsed = parseStrictHttpsUrl(rawUrl);
  if (!parsed) return null;
  return `${parsed.origin}/*`;
}

export function matchingRootDomainForUrl(profile: SessionSiteProfile, rawUrl: string): string | null {
  const parsed = parseStrictHttpsUrl(rawUrl);
  if (!parsed) return null;
  const host = normalizeSessionHostname(parsed.hostname);
  return profile.hosts.find((allowed) => hostMatchesDomain(host, allowed)) ?? null;
}

export function matchSessionSiteProfile(rawTabUrl: string, coveBaseUrl?: string): SessionSiteProfile | null {
  const parsed = parseStrictHttpsUrl(rawTabUrl);
  if (!parsed) return null;

  const host = normalizeSessionHostname(parsed.hostname);
  const hostWithoutWww = host.replace(/^www\./, "");

  if (coveBaseUrl) {
    try {
      const coveHost = normalizeSessionHostname(new URL(coveBaseUrl).hostname);
      const coveHostWithoutWww = coveHost.replace(/^www\./, "");
      if (host === coveHost || hostWithoutWww === coveHostWithoutWww) return null;
    } catch {
      // ignore invalid coveBaseUrl
    }
  }

  for (const profile of SESSION_SITE_PROFILES) {
    if (profile.hosts.some((allowed) => hostMatchesDomain(host, allowed))) {
      return profile;
    }
  }

  return null;
}

export function getSessionSiteProfileByKey(siteKey: string): SessionSiteProfile | null {
  const clean = siteKey.trim().toLowerCase();
  return SESSION_SITE_PROFILES.find((profile) => profile.siteKey === clean) ?? null;
}
