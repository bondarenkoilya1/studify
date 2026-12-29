import { defineConfig, devices } from "@playwright/test";

const webUrl = new URL(process.env.E2E_WEB_URL ?? "http://localhost:5173");
const apiUrl = process.env.E2E_API_URL ?? "http://localhost:8080";
const existingServer = process.env.E2E_EXISTING_SERVER === "1";
const ignoreHTTPSErrors = process.env.E2E_ALLOW_LOCAL_CA === "1";
if (
  ignoreHTTPSErrors &&
  (webUrl.protocol !== "https:" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(webUrl.hostname) ||
    new URL(apiUrl).origin !== webUrl.origin)
) {
  throw new Error("E2E_ALLOW_LOCAL_CA requires a single HTTPS loopback origin");
}

const browserName =
  process.env.E2E_BROWSER === "webkit" ? "webkit" : "chromium";
const mobileProfile =
  devices[browserName === "webkit" ? "iPhone 13" : "Pixel 5"];

export default defineConfig({
  testDir: "./e2e",
  timeout: 45_000,
  workers: 1,
  use: {
    baseURL: webUrl.origin,
    ...(process.env.E2E_MOBILE === "1" ? mobileProfile : {}),
    browserName,
    ignoreHTTPSErrors,
    timezoneId: "UTC",
    trace: "retain-on-failure",
  },
  webServer: existingServer
    ? undefined
    : {
        // The real release bundle is the E2E entry point, not Vite's source
        // module URLs (which may resemble API paths). Never reuse a user's
        // running app implicitly; opt in with E2E_EXISTING_SERVER=1.
        command: `bun run build && bun run preview --host 127.0.0.1 --port ${webUrl.port || 5173} --strictPort`,
        env: {
          VITE_API_URL: apiUrl,
          STUDIFY_PUBLIC_INDEX: "0",
          STUDIFY_PUBLIC_ORIGIN: "",
          VITE_SUPPORT_EMAIL: "",
        },
        url: webUrl.origin,
        timeout: 120_000,
        reuseExistingServer: false,
      },
});
