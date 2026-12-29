// Copy shared by the public React landing and the small static landing build.
export const BRAND_NAME = "По учёбе";
export const SITE_TITLE = `${BRAND_NAME} — учебный планировщик задач и дедлайнов`;
export const SITE_DESCRIPTION = `${BRAND_NAME} — учебный планировщик задач и дедлайнов по предметам. Планируйте день работы, срок сдачи и напоминания в одном учебном календаре.`;
export const SOCIAL_DESCRIPTION = "Когда поработать и когда сдать: учебные задачи, даты и напоминания в одном плане.";
export const LANDING_HEADLINE = "Что сдавать и когда готовиться — в одном учебном плане";
export const LANDING_INTRO = "Соберите задания и экзамены по предметам. Отдельно указывайте день работы и срок сдачи, чтобы понимать, что делать сегодня.";
export const LANDING_BENEFITS = [
  { title: "Понятный план недели", description: "Смотрите задачи на сегодня, ближайшие дни и просроченные задания. Открывайте нужную задачу прямо из плана." },
  { title: "Задачи по предметам", description: "Храните учебные задания, заметки и PDF-материалы рядом с предметами, а не в разных списках." },
  { title: "Напоминания о сдаче", description: "После подтверждения почты выберите, за сколько времени до дедлайна или экзамена нужно прислать напоминание." },
] as const;
export const SOCIAL_IMAGE = "/og-preview.png";
export const SOCIAL_IMAGE_ALT = `${BRAND_NAME}. Учебный план: день работы и срок сдачи — разные даты.`;

// Use generic names for parameterized routes so private subject names and
// recovery tokens never become document titles or share-preview metadata.
const PAGE_TITLES: Record<string, string> = {
  "/login": "Вход",
  "/register": "Создать аккаунт",
  "/confirm": "Подтверждение почты",
  "/reset-password": "Восстановление пароля",
  "/dashboard": "Учебный план",
  "/subjects": "Предметы",
  "/calendar": "Календарь",
  "/search": "Поиск",
  "/share": "Ссылки и материалы",
  "/settings": "Настройки",
  "/settings/profile": "Профиль",
  "/settings/security": "Безопасность",
  "/settings/sessions": "Устройства и сессии",
};

export function pageTitle(pathname: string): string {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return SITE_TITLE;
  const label = PAGE_TITLES[path] ?? (/^\/subjects\/[^/]+$/.test(path) ? "Предмет" : /^\/confirm\/[^/]+$/.test(path) ? "Подтверждение почты" : "Страница не найдена");
  return label + " — " + BRAND_NAME;
}

// A support address is public configuration, not an address inferred from the
// account owner, nor a new recipient. Disallow mailto parameters/HTML injection.
export function supportEmail(value: unknown): string | undefined {
  if (typeof value !== "string" || /\s/.test(value) || value.length > 254 || !/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)+$/.test(value) || /[?&#%]/.test(value)) return;
  return value;
}

// This validates syntax, not ownership/DNS/TLS. Those must be verified by the
// operator before the explicit build AND edge activation (see SEO_LAUNCH.md).
export function publicOrigin(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  try {
    const parsed = new URL(value);
    const host = parsed.hostname;
    if (parsed.protocol !== "https:" || parsed.port || parsed.origin !== value || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(host)) return;
    if (/(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion)$/.test(host) || /(?:^|\.)example\.(?:com|net|org)$/.test(host)) return;
    return value;
  } catch { return; }
}

// Only the edge-issued public HTML shell has this marker. The generic SPA
// shell never acquires it, and an origin mismatch fails closed. Remove landing
// canonical/preview tags when following a client navigation to a private page.
export function syncLandingMetadata(doc: Document, pathname: string, origin: string) {
  doc.title = pageTitle(pathname);
  const marker = publicOrigin(doc.querySelector('meta[name="studify-public-origin"]')?.getAttribute("content"));
  const indexable = pathname === "/" && marker === origin;
  doc.querySelector('meta[name="robots"]')?.setAttribute("content", indexable ? "index, follow" : "noindex, nofollow");
  const set = (selector: string, tag: "meta" | "link", attrs: Record<string, string>) => {
    const previous = doc.querySelector(selector);
    if (!indexable) { previous?.remove(); return; }
    const element = previous ?? doc.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
    if (!previous) doc.head.append(element);
  };
  set('link[rel="canonical"]', "link", { rel: "canonical", href: origin + "/" });
  for (const [property, content] of Object.entries({
    "og:url": origin + "/", "og:image": origin + SOCIAL_IMAGE,
    "og:image:type": "image/png", "og:image:width": "1200", "og:image:height": "630", "og:image:alt": SOCIAL_IMAGE_ALT,
    "twitter:card": "summary_large_image", "twitter:image": origin + SOCIAL_IMAGE,
  })) {
    const key = property.startsWith("twitter:") ? "name" : "property";
    set(`meta[${key}="${property}"]`, "meta", { [key]: property, content });
  }
}
