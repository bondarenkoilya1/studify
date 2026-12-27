import { afterEach, expect, it, vi } from "vitest";
import { projectAvatar } from "./avatar-url";
import { publicEnv } from "@/shared/config";

const path = "/static/users/26c15f91-1756-4be7-b4b5-4ea6732dbe11.webp";
afterEach(() => {
  vi.unstubAllGlobals();
});

it("recognizes only canonical Studify photos for automatic display", () => {
  expect(projectAvatar(path)).toEqual({ local: path });
  expect(projectAvatar(publicEnv.apiBaseUrl + path)).toEqual({ local: path });
  expect(projectAvatar(publicEnv.apiBaseUrl + "/api/auth/session")).toEqual({});
  expect(projectAvatar(publicEnv.apiBaseUrl + path + "?track=1")).toEqual({});
});

it("keeps HTTPS hosts external and ignores unsafe or legacy photo sources", () => {
  vi.stubGlobal("window", {
    location: { origin: "https://study.example.test" },
  });
  const external = "https://images.example.test" + path;
  expect(projectAvatar(external)).toEqual({ external: new URL(external) });
  for (const raw of [
    "",
    "data:image/png;base64,abc",
    "javascript:void(0)",
    "//images.example.test/x",
    "http://images.example.test/x",
    "https://user@images.example.test/x",
    "/static/files/notes.pdf",
    "https://study.example.test/api/auth/session",
  ]) {
    expect(projectAvatar(raw)).toEqual({});
  }
});
