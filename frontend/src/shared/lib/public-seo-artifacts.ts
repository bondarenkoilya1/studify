import { BRAND_NAME, LANDING_HEADLINE, LANDING_INTRO, LANDING_BENEFITS, SOCIAL_IMAGE, SOCIAL_IMAGE_ALT, publicOrigin, supportEmail } from "./site-seo.ts";

export type SeoEnv = { STUDIFY_PUBLIC_INDEX?: string; STUDIFY_PUBLIC_ORIGIN?: string; VITE_API_URL?: string; VITE_SUPPORT_EMAIL?: string };
const ROBOTS = '<meta name="robots" content="noindex, nofollow" />';
const ROOT = '<div id="root"></div>';
const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

// A compact HTML fallback for crawlers and visitors before JS starts. Same
// offer and example as the React landing; createRoot replaces it on startup.
function staticLanding(email?: string) {
  return `<div id="root"><main class="mx-auto w-full max-w-6xl px-4 sm:px-8 lg:px-10 py-10 sm:py-16">
    <a href="/" class="font-semibold text-lg">${escape(BRAND_NAME)}</a>
    <div class="grid gap-8 lg:grid-cols-2 py-10">
      <section><p class="text-sm font-semibold text-muted-foreground">Планировщик для студентов</p>
        <h1 class="mt-4 text-4xl font-semibold tracking-tight">${escape(LANDING_HEADLINE)}</h1>
        <p class="mt-5 max-w-lg text-base leading-relaxed text-studify-muted">${escape(LANDING_INTRO)}</p>
        <a class="mt-7 inline-flex min-h-12 items-center rounded-full bg-primary px-6 text-primary-foreground" href="/register">Составить свой план</a>
        <p class="mt-3 text-sm text-studify-muted">Пример доступен без аккаунта.</p>
      </section>
      <section id="example-week" class="rounded-2xl border border-border bg-card p-5">
        <h2 class="text-xl font-semibold">Пример учебной недели</h2><p class="text-sm text-muted-foreground">Вымышленные учебные данные</p>
        <h3 class="mt-5 font-semibold">Лабораторная работа · Физика</h3>
        <dl class="mt-4 grid grid-cols-2 gap-3"><div class="rounded-xl bg-background p-3"><dt>День работы</dt><dd class="font-semibold">Понедельник</dd></div><div class="rounded-xl bg-background p-3"><dt>Срок сдачи</dt><dd class="font-semibold">Среда</dd></div></dl>
        <p class="mt-4 text-sm text-studify-muted">Одно задание — две даты. В календаре видно, когда работать над заданием и к какому дню его сдавать.</p>
      </section>
    </div>
    <h2 class="text-2xl font-semibold">От записи задачи до сдачи</h2>
    <div class="mt-6 grid gap-4 sm:grid-cols-3">${LANDING_BENEFITS.map(({ title, description }) => `<article class="rounded-2xl border border-border bg-card p-5"><h3 class="font-semibold">${escape(title)}</h3><p class="mt-2 text-sm text-studify-muted">${escape(description)}</p></article>`).join("")}</div>
    ${email ? `<footer class="mt-10 border-t border-border pt-5 text-sm text-muted-foreground">Поддержка: <a class="text-studify-primary underline wrap-anywhere" href="mailto:${escape(email)}">${escape(email)}</a></footer>` : ""}
  </main></div>`;
}

export function publicSeoArtifacts(shell: string, env: SeoEnv): Record<string, string> {
  const email = supportEmail(env.VITE_SUPPORT_EMAIL);
  if (env.VITE_SUPPORT_EMAIL && !email) throw new Error("Invalid VITE_SUPPORT_EMAIL; provide an explicitly chosen support email or leave it empty.");
  // Refuse to promote an unexpected shell; only the private shell goes to /srv/index.html.
  if (!shell.includes(ROBOTS) || !shell.includes(ROOT)) throw new Error("Expected the noindex SPA shell and empty application root.");
  const flag = env.STUDIFY_PUBLIC_INDEX || "0";
  if (flag === "0") return {};
  if (flag !== "1") throw new Error("STUDIFY_PUBLIC_INDEX must be 0 or 1");
  const origin = publicOrigin(env.STUDIFY_PUBLIC_ORIGIN);
  if (!origin || env.VITE_API_URL !== origin) throw new Error("Public indexing requires a confirmed HTTPS DNS origin matching VITE_API_URL exactly.");
  const url = escape(origin);
  const meta = [
    `<meta name="robots" content="index, follow" />`,
    `<meta name="studify-public-origin" content="${url}" />`,
    `<link rel="canonical" href="${url}/" />`,
    `<meta property="og:url" content="${url}/" />`,
    `<meta property="og:image" content="${url}${SOCIAL_IMAGE}" />`,
    `<meta property="og:image:type" content="image/png" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${SOCIAL_IMAGE_ALT}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:image" content="${url}${SOCIAL_IMAGE}" />`,
  ].join("\n    ");
  const prefix = `_seo/${new URL(origin).hostname}`;
  return {
    [`${prefix}/index.html`]: shell.replace(ROBOTS, meta).replace(ROOT, staticLanding(email)),
    [`${prefix}/robots.txt`]: `User-agent: *\nAllow: /$\nAllow: /assets/\nAllow: /favicon.svg\nAllow: ${SOCIAL_IMAGE}\nAllow: /sitemap.xml\nDisallow: /\nSitemap: ${origin}/sitemap.xml\n`,
    [`${prefix}/sitemap.xml`]: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${url}/</loc></url></urlset>\n`,
  };
}
