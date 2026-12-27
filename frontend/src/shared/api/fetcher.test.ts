import { afterEach, expect, it, vi } from "vitest";
import { fetcher, getBrowserSession, SessionRefreshError } from "./fetcher";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function sessionRequired() {
  return Response.json({ code: "session_required" }, { status: 401 });
}

function sessionAlreadyRefreshed() {
  return Response.json({ code: "session_already_refreshed" }, { status: 409 });
}

const activeSession = { authenticated: true, user: { id: 1 } };

it("shares one refresh across simultaneous 401s", async () => {
  let signedIn = false;
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith("/api/auth/session")) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      signedIn = true;
      return Response.json(activeSession);
    }
    return signedIn ? Response.json({ loaded: true }) : sessionRequired();
  });
  vi.stubGlobal("fetch", fetch);

  await expect(
    Promise.all([
      fetcher("/api/subjects"),
      fetcher("/api/tasks"),
      getBrowserSession(),
    ]),
  ).resolves.toEqual([{ loaded: true }, { loaded: true }, activeSession]);
  expect(
    fetch.mock.calls.filter(([url]) => url.endsWith("/api/auth/session")),
  ).toHaveLength(1);
});

it("rechecks the current cookies after another tab rotates them", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(sessionRequired())
    .mockResolvedValueOnce(sessionAlreadyRefreshed())
    .mockResolvedValueOnce(Response.json(activeSession))
    .mockResolvedValueOnce(Response.json({ loaded: true }));
  vi.stubGlobal("fetch", fetch);

  await expect(fetcher("/api/subjects")).resolves.toEqual({ loaded: true });
  expect(fetch.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    "/api/subjects",
    "/api/auth/session",
    "/api/auth/session",
    "/api/subjects",
  ]);
});

it("keeps a persistent rotation conflict retryable", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn(async () => sessionAlreadyRefreshed());
  vi.stubGlobal("fetch", fetch);

  const rejected = expect(getBrowserSession()).rejects.toMatchObject({
    name: "SessionRefreshError",
    status: 409,
    rotationConflict: true,
  });
  await vi.runAllTimersAsync();
  await rejected;
  expect(fetch).toHaveBeenCalledTimes(5);
});

it.each(["network", "503"])(
  "keeps a failed session check (%s) distinct from expiration",
  async (failure) => {
    const fetch = vi.fn().mockResolvedValueOnce(sessionRequired());
    if (failure === "network") {
      fetch.mockRejectedValueOnce(new TypeError("offline"));
    } else {
      fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
    }
    fetch
      .mockResolvedValueOnce(sessionRequired())
      .mockResolvedValueOnce(Response.json(activeSession))
      .mockResolvedValueOnce(Response.json({ id: 1 }));
    vi.stubGlobal("fetch", fetch);
    const options = { method: "POST", body: JSON.stringify({ name: "Task" }) };

    await expect(fetcher("/api/tasks", options)).rejects.toBeInstanceOf(
      SessionRefreshError,
    );
    expect(fetch).toHaveBeenCalledTimes(2);
    await expect(fetcher("/api/tasks", options)).resolves.toEqual({ id: 1 });
    expect(fetch).toHaveBeenLastCalledWith(
      expect.stringMatching(/\/api\/tasks$/),
      expect.objectContaining(options),
    );
  },
);

it("reports expiration when the server confirms there is no active session", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(sessionRequired())
    .mockResolvedValueOnce(Response.json({ authenticated: false }));
  vi.stubGlobal("fetch", fetch);

  await expect(fetcher("/api/subjects")).rejects.toMatchObject({
    name: "UnauthorizedError",
    code: "session_required",
  });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("returns an anonymous session without attempting refresh", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(Response.json({ authenticated: false }));
  vi.stubGlobal("fetch", fetch);
  await expect(fetcher("/api/auth/session")).resolves.toEqual({
    authenticated: false,
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("preserves Retry-After on authentication quotas", async () => {
  const fetch = vi.fn().mockResolvedValue(
    new Response("too many requests", {
      status: 429,
      headers: { "Retry-After": "23" },
    }),
  );
  vi.stubGlobal("fetch", fetch);
  await expect(fetcher("/api/auth/login")).rejects.toMatchObject({
    status: 429,
    retryAfter: 23,
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("decodes stable error codes and preserves the status and retry window", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      Response.json(
        { code: "rate_limited", message: "try later" },
        { status: 429, headers: { "Retry-After": "45" } },
      ),
    );
  vi.stubGlobal("fetch", fetch);
  await expect(fetcher("/api/auth/login")).rejects.toMatchObject({
    status: 429,
    code: "rate_limited",
    message: "try later",
    retryAfter: 45,
  });
});

it("keeps public credential errors distinct from an expired session", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      Response.json(
        { code: "invalid_credentials", message: "invalid email or password" },
        { status: 401 },
      ),
    );
  vi.stubGlobal("fetch", fetch);
  await expect(fetcher("/api/auth/login")).rejects.toMatchObject({
    status: 401,
    code: "invalid_credentials",
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});
