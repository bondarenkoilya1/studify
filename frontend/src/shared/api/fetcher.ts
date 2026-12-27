import { publicEnv } from "@/shared/config";
import type { AuthSession } from "./generated/model/authSession";

export class ApiError extends Error {
  readonly status: number;
  readonly retryAfter?: number;
  readonly code?: string;

  constructor(
    status: number,
    message: string,
    retryAfter?: number,
    code?: string,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.retryAfter = retryAfter;
    this.code = code;
  }
}

/** The request never got a response: offline, DNS, CORS or server down. */
export class NetworkError extends ApiError {
  constructor() {
    super(0, "Network error");
    this.name = "NetworkError";
  }
}

export class UnauthorizedError extends ApiError {
  constructor(message = "Unauthorized", code?: string) {
    super(401, message, undefined, code);
    this.name = "UnauthorizedError";
  }
}

export const isUnauthorizedError = (error: unknown) =>
  error instanceof ApiError && error.status === 401;

export class SessionRefreshError extends ApiError {
  readonly rotationConflict: boolean;

  constructor(cause: unknown) {
    super(
      cause instanceof ApiError ? cause.status : 0,
      "Не удалось обновить сессию. Попробуйте ещё раз.",
      cause instanceof ApiError ? cause.retryAfter : undefined,
    );
    this.rotationConflict =
      cause instanceof ApiError &&
      cause.status === 409 &&
      cause.code === "session_already_refreshed";
    this.name = "SessionRefreshError";
    this.cause = cause;
  }
}

const SESSION_URL = "/api/auth/session";
const ROTATION_RETRY_DELAYS = [100, 250, 500, 1_000];

// Public auth routes answer 401 for wrong credentials or expired challenges,
// not for an expired session, so they must not trigger a refresh.
const NO_REFRESH_PREFIXES = [
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/refresh",
  "/api/auth/logout",
  "/api/auth/reset-password",
  SESSION_URL,
];

let browserSessionRequest: Promise<AuthSession> | undefined;

function send(url: string, options?: RequestInit) {
  return fetch(`${publicEnv.apiBaseUrl}${url}`, {
    ...options,
    credentials: "include",
  }).catch((error: unknown) => {
    // A cancelled caller must not lose the original AbortError.
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new NetworkError();
  });
}

async function requestBrowserSession(attempt = 0): Promise<AuthSession> {
  const response = await send(SESSION_URL);
  if (!response.ok) {
    const error = await toError(response);
    const delay = ROTATION_RETRY_DELAYS[attempt];
    if (
      error.status === 409 &&
      error.code === "session_already_refreshed" &&
      delay !== undefined
    ) {
      // The winning tab may still be receiving the replacement cookies.
      await new Promise((resolve) => setTimeout(resolve, delay));
      return requestBrowserSession(attempt + 1);
    }
    throw error;
  }

  const session = (await readBody(response)) as AuthSession | undefined;
  if (session?.authenticated === false) return { authenticated: false };
  if (session?.authenticated === true && session.user) return session;
  throw new Error("Invalid browser session response");
}

export function getBrowserSession() {
  // The route guard and concurrent API requests share one session check.
  browserSessionRequest ??= requestBrowserSession()
    .catch((error: unknown) => {
      throw new SessionRefreshError(error);
    })
    .finally(() => {
      browserSessionRequest = undefined;
    });

  return browserSessionRequest;
}

async function readBody(response: Response): Promise<unknown> {
  const contentType = response.headers.get("Content-Type") ?? "";
  if (contentType.startsWith("application/zip")) return response.blob();

  const text = await response.text();

  if (!text) {
    return undefined;
  }

  return contentType.includes("application/json") ? JSON.parse(text) : text;
}

async function toError(response: Response): Promise<ApiError> {
  const text = (await response.text()).trim();
  let message = text || `Request failed with status ${response.status}`;
  let code: string | undefined;
  if (response.headers.get("Content-Type")?.includes("application/json")) {
    try {
      const body = JSON.parse(text);
      code = typeof body?.code === "string" ? body.code : undefined;
      message =
        typeof body?.message === "string"
          ? body.message
          : typeof body?.error === "string"
            ? body.error
            : message;
    } catch {
      // A broken error response still retains its HTTP status.
    }
  }
  const waitSeconds = Number(response.headers.get("Retry-After"));

  return response.status === 401
    ? new UnauthorizedError(message, code)
    : new ApiError(
        response.status,
        message,
        waitSeconds > 0 && Number.isFinite(waitSeconds)
          ? waitSeconds
          : undefined,
        code,
      );
}

/**
 * Mutator used by the orval-generated client. Sends cookies, refreshes the
 * session once on 401, and throws ApiError for every failed request.
 */
export async function fetcher<T>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await send(url, options);
  if (response.ok) return (await readBody(response)) as T;

  const error = await toError(response);
  const requiresSession =
    error.status === 401 && error.code === "session_required";
  if (
    !requiresSession ||
    NO_REFRESH_PREFIXES.some(
      (prefix) =>
        url === prefix ||
        url.startsWith(`${prefix}/`) ||
        url.startsWith(`${prefix}?`),
    )
  ) {
    throw error;
  }

  const session = await getBrowserSession();
  if (!session.authenticated) throw error;

  const retry = await send(url, options);
  if (retry.ok) return (await readBody(retry)) as T;

  const retryError = await toError(retry);
  if (retryError.status === 401 && retryError.code === "session_required") {
    throw new SessionRefreshError(retryError);
  }
  throw retryError;
}

// Every failed request is thrown as ApiError, whatever the spec declares.
export type ErrorType<_Error> = ApiError;
