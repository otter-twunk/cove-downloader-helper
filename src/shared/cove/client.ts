import type {
  AccessCapabilities,
  DownloaderBatchStartRequest,
  DownloaderBatchStartResponse,
  DownloaderDescriptor,
  DownloaderMatch,
  DownloaderStartRequest,
  JobInfo,
  PushSiteSessionV2Request,
  RedactedSiteSession,
  SessionPushRequest,
  SiteSessionListV2Response,
  SiteSessionStatusV2,
  SystemStatus,
} from "./types";

const SESSION_CALL_TIMEOUT_MS = 15_000;
const MAX_SESSION_RESPONSE_BYTES = 128 * 1024;

export interface CoveConnection {
  baseUrl: string;
  token: string;
}

export class CoveApiError extends Error {
  readonly status: number;
  readonly body: unknown;
  readonly code?: string;

  constructor(message: string, status: number, body: unknown, code?: string) {
    super(message);
    this.name = "CoveApiError";
    this.status = status;
    this.body = body;
    this.code = code;
  }

  /** Cove answers 409 when the URL is already in the library. */
  get isDuplicate(): boolean {
    return this.status === 409;
  }

  get isAuthFailure(): boolean {
    return this.status === 401 || this.status === 403;
  }

  /** No HTTP status: DNS failure, refused connection, or a blocked request. */
  get isUnreachable(): boolean {
    return this.status === 0;
  }
}

function codeFromBody(body: unknown): string | undefined {
  if (body && typeof body === "object") {
    const code = (body as Record<string, unknown>).code;
    if (typeof code === "string" && code.trim()) return code.trim();
  }
  return undefined;
}

function messageFromBody(body: unknown, fallback: string): string {
  if (typeof body === "string" && body.trim()) return body.trim();
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    for (const key of ["error", "message", "title", "detail", "code"]) {
      const value = record[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
  }
  return fallback;
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (new TextEncoder().encode(text).length > maxBytes) {
      throw new CoveApiError(
        "Cove response exceeded the allowed size limit.",
        response.status,
        null,
        "RESPONSE_TOO_LARGE",
      );
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new CoveApiError(
          "Cove response exceeded the allowed size limit.",
          response.status,
          null,
          "RESPONSE_TOO_LARGE",
        );
      }
      chunks.push(value);
    }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

function timeoutSignal(timeoutMs: number): AbortSignal | undefined {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(timeoutMs);
  }
  if (typeof AbortController !== "undefined") {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), timeoutMs);
    return controller.signal;
  }
  return undefined;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface CoveClient {
  readonly baseUrl: string;
  status(): Promise<SystemStatus>;
  listDownloaders(): Promise<DownloaderDescriptor[]>;
  match(url: string): Promise<DownloaderMatch[]>;
  startDownload(request: DownloaderStartRequest): Promise<{ jobId: string }>;
  startBatch(request: DownloaderBatchStartRequest): Promise<DownloaderBatchStartResponse>;
  listJobs(): Promise<JobInfo[]>;
  listJobHistory(): Promise<JobInfo[]>;
  getJob(id: string): Promise<JobInfo>;
  cancelJob(id: string): Promise<void>;
  pushSession(request: SessionPushRequest): Promise<RedactedSiteSession>;
  listSessions(): Promise<RedactedSiteSession[]>;
  getAccessCapabilities(): Promise<AccessCapabilities>;
  listSessionsV2(): Promise<SiteSessionListV2Response>;
  pushSiteSessionV2(request: PushSiteSessionV2Request): Promise<SiteSessionStatusV2>;
  testSiteSessionV2(siteKey: string): Promise<SiteSessionStatusV2>;
  clearSiteSessionV2(siteKey: string): Promise<void>;
}

interface CallOptions {
  method?: string;
  json?: unknown;
  redirect?: RequestRedirect;
  timeoutMs?: number;
  maxResponseBytes?: number;
}

export function createCoveClient(connection: CoveConnection, fetchImpl: FetchLike = fetch): CoveClient {
  const baseUrl = connection.baseUrl.replace(/\/+$/, "");

  async function call<T>(path: string, init?: CallOptions): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (connection.token) headers.Authorization = `Bearer ${connection.token}`;
    let body: string | undefined;
    if (init?.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(init.json);
    }

    const fetchInit: RequestInit = {
      method: init?.method ?? "GET",
      headers,
      body,
    };
    if (init?.redirect) fetchInit.redirect = init.redirect;
    if (init?.timeoutMs !== undefined) {
      const signal = timeoutSignal(init.timeoutMs);
      if (signal) fetchInit.signal = signal;
    }

    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}/api${path}`, fetchInit);
    } catch (error) {
      // Never attach the serialized request body or credentials to network errors.
      const reason = error instanceof Error ? error.name : "NetworkError";
      throw new CoveApiError(`Could not reach Cove at ${baseUrl}.`, 0, { reason });
    }

    const text =
      init?.maxResponseBytes !== undefined
        ? await readBoundedText(response, init.maxResponseBytes)
        : await response.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    if (!response.ok) {
      const fallback = `Cove returned ${response.status} ${response.statusText}`.trim();
      const code = codeFromBody(parsed);
      throw new CoveApiError(messageFromBody(parsed, fallback), response.status, parsed, code);
    }
    return parsed as T;
  }

  const asList = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
  const v2CallDefaults = {
    redirect: "error" as const,
    timeoutMs: SESSION_CALL_TIMEOUT_MS,
    maxResponseBytes: MAX_SESSION_RESPONSE_BYTES,
  };

  return {
    baseUrl,
    status: () => call<SystemStatus>("/system/status"),
    listDownloaders: async () => asList<DownloaderDescriptor>(await call("/system/downloaders")),
    match: async (url) =>
      asList<DownloaderMatch>(await call("/system/downloaders/match", { method: "POST", json: { url } })),
    startDownload: (request) => call("/system/downloaders/download", { method: "POST", json: request }),
    startBatch: (request) => call("/system/downloaders/download-batch", { method: "POST", json: request }),
    listJobs: async () => asList<JobInfo>(await call("/jobs")),
    listJobHistory: async () => asList<JobInfo>(await call("/jobs/history")),
    getJob: (id) => call(`/jobs/${encodeURIComponent(id)}`),
    cancelJob: async (id) => {
      await call(`/jobs/${encodeURIComponent(id)}`, { method: "DELETE" });
    },
    pushSession: (request) =>
      call<RedactedSiteSession>("/ext/batch-downloader/sessions", {
        method: "POST",
        json: request,
        ...v2CallDefaults,
      }),
    listSessions: async () => {
      const res = await call<{ sessions?: RedactedSiteSession[] }>("/ext/batch-downloader/sessions", v2CallDefaults);
      return asList<RedactedSiteSession>(res?.sessions);
    },
    getAccessCapabilities: () => call<AccessCapabilities>("/ext/batch-downloader/access/capabilities", v2CallDefaults),
    listSessionsV2: async () => {
      const res = await call<SiteSessionListV2Response>("/ext/batch-downloader/sessions/v2", v2CallDefaults);
      return {
        storeState: typeof res?.storeState === "string" ? res.storeState : "READY",
        sessions: asList<SiteSessionStatusV2>(res?.sessions),
      };
    },
    pushSiteSessionV2: (request) =>
      call<SiteSessionStatusV2>("/ext/batch-downloader/sessions/v2", {
        method: "POST",
        json: request,
        ...v2CallDefaults,
      }),
    testSiteSessionV2: (siteKey) =>
      call<SiteSessionStatusV2>(`/ext/batch-downloader/sessions/v2/${encodeURIComponent(siteKey)}/test`, {
        method: "POST",
        ...v2CallDefaults,
      }),
    clearSiteSessionV2: async (siteKey) => {
      await call<void>(`/ext/batch-downloader/sessions/v2/${encodeURIComponent(siteKey)}`, {
        method: "DELETE",
        ...v2CallDefaults,
      });
    },
  };
}

/** Short, user-facing text for a failed Cove call. */
export function describeCoveError(error: unknown, baseUrl: string): string {
  if (error instanceof CoveApiError) {
    if (error.isUnreachable) return `Could not reach Cove at ${baseUrl}.`;
    if (error.isAuthFailure) return "Cove rejected the API token. Check the token in Settings.";
    return error.message.replace(/\s+/g, " ").slice(0, 200);
  }
  if (error instanceof Error) return error.message;
  return String(error);
}
