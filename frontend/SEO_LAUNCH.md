# SEO и карточка публичной главной

По умолчанию ничего не индексируется: `index.html` — общий SPA shell с `noindex, nofollow`, `robots.txt` запрещает сканирование, sitemap не существует. Закрытый пилот продолжает использовать `deploy/staging/build.sh` и закрытую Compose-конфигурацию. Не открывайте пилот ради индексации. `noindex`/robots не являются авторизацией; API и приватные данные должны остаться защищены.

## Критерии включения публичной видимости

До смены режима проверить права на выбранное пользователем название «По учёбе» и реальный домен; проверить доступность публичного HTTPS по DNS с действующим TLS и рабочий публичный контакт поддержки. Оферта/политика и остальные условия продажи — отдельные задачи. Синтетически проверенный домен ничего не подтверждает; код валидирует синтаксис origin, а не владение доменом. Ссылок с вымышленным доменом в обычной сборке нет.

На **отдельной публичной** сборке явно задать `STUDIFY_PUBLIC_INDEX=1`, `STUDIFY_PUBLIC_ORIGIN` — подтверждённый `https://` origin без суффикса `/`, path, порта, query, fragment и credentials. Он должен строго совпасть с `VITE_API_URL` (в Docker это `STUDIFY_WEB_ORIGIN`). Сборка без этих двух ключей остаётся закрытой, ошибочно включённый режим с неподходящим origin завершается ошибкой. `VITE_SUPPORT_EMAIL` (`STUDIFY_SUPPORT_EMAIL` в Docker build args) — только реальный публичный email по решению владельца; пустое значение не показывает фиктивную поддержку.

Для отдельного образа публичного edge из зафиксированной Git-версии, **после** подтверждения домена:

```sh
# CONFIRMED_PUBLIC_ORIGIN и PUBLIC_SUPPORT_EMAIL задать самостоятельно.
deploy/staging/build-public-edge.sh "$RELEASE_SHA" "${CONFIRMED_PUBLIC_ORIGIN:?}" "${PUBLIC_SUPPORT_EMAIL:-}"
```

Скрипт собирает `studify/public-edge:<revision>-<config hash>` отдельно от staging image, помечает SHA, origin и режим, сверяет метки после сборки и ничего не выкатывает. На публичном хосте выбрать именно этот образ и Caddyfile той же версии. Обе стадии активации независимы: build и edge. Существующий `build.sh` передаёт `STUDIFY_PUBLIC_INDEX=0` и пустой public origin/support, даже если в оболочке заданы другие значения.

Обычная команда `bun run build` формирует `dist/index.html` без публичных canonical и preview, и не создаёт sitemap. При явном корректном public opt-in дополнительные артефакты кладутся в `dist/_seo/<hostname>/`; их нельзя открывать напрямую. Настройка публичного Caddy требует отдельного `STUDIFY_PUBLIC_INDEX=1` и совпадения `STUDIFY_WEB_ORIGIN` со значением `https://$STUDIFY_DOMAIN` и hostname сборки. Стейджинг-файл Compose намеренно не передаёт флаг. Не подменять generic SPA shell публичным HTML, не раздавать `_seo` обычным static server; публичный edge использует `deploy/staging/Caddyfile`.

- `/`: статический содержательный HTML по тому же офферу, canonical, Open Graph/Twitter, абсолютная ссылка на 1200×630 PNG-карточку (источник `seo/og-preview.svg`). Клиентское приложение заменяет fallback и сохраняет текущее оформление/сценарии.
- `/robots.txt`: разрешены главная и её статические ресурсы, остальное закрыто для сканирования; указан `/sitemap.xml`.
- `/sitemap.xml`: только абсолютная ссылка на главную, без приватных URL, логина и регистрации.
- Любой иной путь, включая fallback SPA, получает `X-Robots-Tag: noindex, nofollow` и generic HTML с метатегом noindex. На прямой `_seo` и при закрытом sitemap — 404. При переходе между страницами в клиенте canonical/preview снимаются вне публичной главной.

После реального размещения проверить `curl -I` и HTML главной, `/robots.txt`, `/sitemap.xml`, `/og-preview.png`, `/login`, `/dashboard`, неизвестный путь и `/_seo/.../index.html`; у последних двух групп закрытых адресов не должно быть `index, follow`. Проверить страницу и карточку в мобильном браузере и при ссылке без сессии, в том числе без выполнения JS. Подтверждение сайта для Яндекс Вебмастера, отправка sitemap, подключение производственных аналитики и продвижения выполняются только после этих проверок и соответствующих разрешений. Индексация/позиции в поиске не гарантируются.

## Воспроизводимая синтетическая проверка

В отдельной копии исходников, без рабочих `.env`, данных и сервера; тестовый origin ниже **не резолвить**, он нужен только для fixture. `check-browser.ts` перехватывает все запросы, `check-edge.sh` поднимает только одноразовые контейнеры с `--network none` и локальным TLS.

```sh
# frontend/ в изолированной копии (зависимости уже установлены)
bun run test src/shared/lib/public-seo-artifacts.test.ts
STUDIFY_PUBLIC_INDEX=0 VITE_API_URL=http://127.0.0.1:48202 bun run build
cp -R dist ../closed-dist
STUDIFY_PUBLIC_INDEX=1 STUDIFY_PUBLIC_ORIGIN=https://seo-contract-fixture.notrealru VITE_API_URL=https://seo-contract-fixture.notrealru VITE_SUPPORT_EMAIL=support@fixture.notrealru bun run build
bun run seo/check-browser.ts
# Только локально доступный Caddy image, ничего не скачивать и не публиковать.
seo/check-edge.sh "$LOCAL_CADDY_IMAGE" ../closed-dist dist ../deploy/staging/Caddyfile
```

Эти тесты не заменяют реальный HTTPS-домен и проверку соцсетей/поисковиков перед продвижением.
