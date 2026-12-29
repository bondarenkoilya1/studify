import {
  createRootRouteWithContext,
  Link,
  Outlet,
  useRouterState,
} from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import { Header } from "@/widgets/header";
import { ArrowLeft, Home, Search } from "lucide-react";
import { lazy, Suspense, useEffect } from "react";
import { BRAND_NAME, syncLandingMetadata } from "@/shared/lib/site-seo";

const RouterDevtools = import.meta.env.DEV
  ? lazy(() =>
      import("@tanstack/react-router-devtools").then((module) => ({
        default: module.TanStackRouterDevtools,
      })),
    )
  : null;

interface RouterContext {
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootComponent,
  notFoundComponent: NotFound,
});

function RootComponent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  useEffect(() => {
    syncLandingMetadata(document, pathname, window.location.origin);
  }, [pathname]);
  return (
    <div className="min-h-screen flex flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-3 focus:text-primary-foreground"
      >
        К основному содержимому
      </a>
      <Header />
      <main
        id="main-content"
        tabIndex={-1}
        className="flex min-w-0 flex-1 flex-col"
      >
        <Outlet />
      </main>
      {RouterDevtools && (
        <Suspense fallback={null}>
          <RouterDevtools position="bottom-left" />
        </Suspense>
      )}
    </div>
  );
}

function NotFound() {
  return (
    <div className="flex flex-1 items-center justify-center bg-background px-6 py-12">
      <div className="mx-auto flex max-w-xl flex-col items-center text-center">
        <div className="mb-6 rounded-full border bg-muted/40 p-5 shadow-sm">
          <Search className="h-10 w-10 text-muted-foreground" />
        </div>

        <h1 className="text-7xl font-extrabold tracking-tight">404</h1>

        <h2 className="mt-4 text-2xl font-semibold">Страница не найдена</h2>

        <p className="mt-3 max-w-md text-muted-foreground">
          Возможно, ссылка устарела, страница была удалена или адрес введён
          неверно.
        </p>

        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-90"
          >
            <Home className="h-4 w-4" />
            На главную
          </Link>

          <button
            onClick={() => history.back()}
            className="inline-flex items-center gap-2 rounded-lg border px-5 py-2.5 text-sm font-medium transition hover:bg-muted"
          >
            <ArrowLeft className="h-4 w-4" />
            Назад
          </button>
        </div>

        <div className="mt-12 h-px w-full bg-border" />

        <p className="mt-6 text-xs text-muted-foreground">
          {BRAND_NAME} • Учись эффективнее
        </p>
      </div>
    </div>
  );
}
