// Fixture-only: no real server, DNS or account. Run after a public build using
// the synthetic contract origin below and optional synthetic support contact.
import { chromium, webkit, devices, expect, type BrowserContext } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
const origin = "https://seo-contract-fixture.notrealru";
const host = new URL(origin).hostname;
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const publicHtml = await readFile(join(dist, `_seo/${host}/index.html`));
const shell = await readFile(join(dist, "index.html"));
const image = await readFile(join(dist, "og-preview.png"));
expect(image.readUInt32BE(16)).toBe(1200);
expect(image.readUInt32BE(20)).toBe(630);
const mime: Record<string, string> = { ".css": "text/css", ".js": "text/javascript", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png" };
async function intercept(context: BrowserContext) {
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/auth/session") return route.fulfill({ json: { authenticated: false } });
    if (url.pathname.startsWith("/api/")) return route.abort();
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html; charset=utf-8", body: publicHtml });
    if (url.pathname.startsWith("/assets/") || ["/favicon.svg", "/og-preview.png"].includes(url.pathname)) {
      return route.fulfill({ contentType: mime[extname(url.pathname)], body: await readFile(join(dist, url.pathname)) });
    }
    return route.fulfill({ contentType: "text/html; charset=utf-8", headers: { "X-Robots-Tag": "noindex, nofollow" }, body: shell });
  });
}
for (const [browserType, profile] of [[chromium, devices["Pixel 5"]], [webkit, devices["iPhone 13"]]] as const) {
  const browser = await browserType.launch({ headless: true });
  try {
    for (const javaScriptEnabled of [false, true]) {
      const context = await browser.newContext({ ...profile, javaScriptEnabled });
      try {
        await intercept(context);
        const page = await context.newPage();
        await page.goto(origin);
        if (javaScriptEnabled) await page.locator("#main-content").waitFor();
        await expect(page).toHaveTitle("По учёбе — учебный планировщик задач и дедлайнов");
        await expect(page.getByRole("link", { name: "По учёбе", exact: true })).toBeVisible();
        await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /^По учёбе —/);
        await expect(page.getByRole("heading", { level: 1, name: "Что сдавать и когда готовиться — в одном учебном плане" })).toBeVisible();
        await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "index, follow");
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", origin + "/");
        await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", origin + "/og-preview.png");
        const start = page.getByRole("link", { name: "Составить свой план" });
        await expect(start).toHaveAttribute("href", "/register");
        if (publicHtml.toString().includes("mailto:support@fixture.notrealru")) await expect(page.getByRole("link", { name: "support@fixture.notrealru" })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
        await start.click();
        await expect(page).toHaveURL(origin + "/register");
        await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
        await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
        await expect(page.locator('meta[property="og:image"]')).toHaveCount(0);
        if (javaScriptEnabled) {
          await expect(page.getByRole("heading", { name: "Создать аккаунт" })).toBeVisible();
          await expect(page).toHaveTitle("Создать аккаунт — По учёбе");
          await page.goBack();
          await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", origin + "/");
        }
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
  console.log(`${browserType.name()}: public landing/CTA/mobile and private-route metadata, JS both on/off — passed`);
}
