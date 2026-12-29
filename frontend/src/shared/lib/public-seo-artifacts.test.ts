import { describe, expect, it } from "vitest";
import { publicOrigin, supportEmail, LANDING_HEADLINE, BRAND_NAME, SITE_TITLE, pageTitle } from "./site-seo";
import { publicSeoArtifacts } from "./public-seo-artifacts";

// A deliberately synthetic HTTPS origin for parsing tests only. Never resolve it.
const ORIGIN = "https://seo-contract-fixture.notrealru";
const SHELL = '<html><head><meta name="robots" content="noindex, nofollow" /></head><body><div id="root"></div></body></html>';
const enabled = { STUDIFY_PUBLIC_INDEX: "1", STUDIFY_PUBLIC_ORIGIN: ORIGIN, VITE_API_URL: ORIGIN };

describe("public landing build", () => {
  it("fails closed and never emits a sitemap without explicit opt-in", () => {
    expect(publicSeoArtifacts(SHELL, {})).toEqual({});
    expect(publicSeoArtifacts(SHELL, { STUDIFY_PUBLIC_ORIGIN: ORIGIN, VITE_API_URL: ORIGIN })).toEqual({});
    expect(publicSeoArtifacts(SHELL, { ...enabled, STUDIFY_PUBLIC_INDEX: "0" })).toEqual({});
    expect(() => publicSeoArtifacts(SHELL, { ...enabled, STUDIFY_PUBLIC_INDEX: "yes" })).toThrow();
  });
  it("requires exact HTTPS DNS origin, no credentials, port, path or reserved/temporary host", () => {
    expect(publicOrigin(ORIGIN)).toBe(ORIGIN);
    for (const bad of ["http://foo.ru", "https://foo.ru/", "https://foo.ru:8443", "https://foo.ru?q=1", "https://foo.ru#x", "https://user:pass@foo.ru", "https://127.0.0.1", "https://localhost", "https://foo.local", "https://example.com", "https://x.example.org", "https://foo.test", "https://foo.invalid", 'https://foo.ru"']) {
      expect(publicOrigin(bad), bad).toBeUndefined();
      expect(() => publicSeoArtifacts(SHELL, { ...enabled, STUDIFY_PUBLIC_ORIGIN: bad, VITE_API_URL: bad })).toThrow();
    }
    expect(() => publicSeoArtifacts(SHELL, { ...enabled, VITE_API_URL: "https://different.notrealru" })).toThrow();
    expect(() => publicSeoArtifacts(SHELL, { STUDIFY_PUBLIC_INDEX: "1" })).toThrow();
  });
  it("only emits a separate public root, absolute preview, root-only sitemap, and safe robots", () => {
    const files = publicSeoArtifacts(SHELL, enabled);
    const prefix = "_seo/seo-contract-fixture.notrealru";
    expect(Object.keys(files)).toEqual([`${prefix}/index.html`,`${prefix}/robots.txt`,`${prefix}/sitemap.xml`]);
    expect(Object.values(files)[0]).toContain(">По учёбе</a>");
    expect(Object.values(files)[0]).not.toContain(">Studify<");
    expect(files[`${prefix}/index.html`]).toContain(`<h1 class="mt-4 text-4xl font-semibold tracking-tight">${LANDING_HEADLINE}</h1>`);
    expect(files[`${prefix}/index.html`]).toContain(`<link rel="canonical" href="${ORIGIN}/" />`);
    expect(files[`${prefix}/index.html`]).toContain(`property="og:image" content="${ORIGIN}/og-preview.png"`);
    expect(files[`${prefix}/index.html`]).not.toContain("mailto:");
    expect(files[`${prefix}/robots.txt`]).toContain("Allow: /$\nAllow: /assets/");
    expect(files[`${prefix}/robots.txt`]).toContain("Disallow: /\n");
    expect(files[`${prefix}/sitemap.xml`]).toContain(`<loc>${ORIGIN}/</loc>`);
    expect(files[`${prefix}/sitemap.xml`]?.match(/<loc>/g)).toHaveLength(1);
    expect(SHELL).toContain("noindex, nofollow");
    expect(() => publicSeoArtifacts(SHELL.replace("noindex, nofollow", "index, follow"), enabled)).toThrow();
  });
  it("shows only configured support email and rejects injected mailto parameters", () => {
    const email = "support@fixture.notrealru";
    expect(supportEmail(email)).toEqual(email);
    expect(Object.values(publicSeoArtifacts(SHELL, { ...enabled, VITE_SUPPORT_EMAIL: email }))[0]).toContain(`href="mailto:${email}"`);
    for (const bad of ["not-email", "a@b", "a@b.ru?subject=spam", "a@b.ru\n", 'a@b.ru" onclick="x', " a@b.ru", "a%0Ab@b.ru"]) {
      expect(supportEmail(bad)).toBeUndefined();
      expect(() => publicSeoArtifacts(SHELL, { ...enabled, VITE_SUPPORT_EMAIL: bad })).toThrow();
    }
  });
});

describe("public branding and page titles", () => {
  it("uses the chosen spelling, and a distinct brand title for every route", () => {
    expect(BRAND_NAME).toBe("По учёбе");
    expect(SITE_TITLE).toBe("По учёбе — учебный планировщик задач и дедлайнов");
    expect(pageTitle("/")).toBe(SITE_TITLE);
    for (const [path, title] of Object.entries({
      "/login": "Вход", "/register": "Создать аккаунт", "/confirm": "Подтверждение почты",
      "/confirm/synthetic-token": "Подтверждение почты", "/reset-password": "Восстановление пароля",
      "/dashboard": "Учебный план", "/subjects/": "Предметы", "/subjects/fixture-id": "Предмет",
      "/calendar": "Календарь", "/search": "Поиск", "/share": "Ссылки и материалы",
      "/settings": "Настройки", "/settings/profile": "Профиль", "/settings/security": "Безопасность",
      "/settings/sessions": "Устройства и сессии", "/missing": "Страница не найдена",
    })) expect(pageTitle(path), path).toBe(title + " — По учёбе");
  });
});
