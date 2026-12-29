import {
  createFileRoute,
  Link,
  Navigate,
  redirect,
} from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowRight,
  BellRing,
  BookOpen,
  CalendarDays,
  CalendarCheck,
  ListTodo,
} from "lucide-react";
import { currentUserQuery, useCurrentUser } from "@/entities/user";
import { buttonVariants } from "@/shared/ui/button";
import { cn } from "@/shared/lib/cn";
import { LANDING_HEADLINE, LANDING_INTRO, LANDING_BENEFITS, supportEmail } from "@/shared/lib/site-seo";

export const Route = createFileRoute("/")({
  beforeLoad: ({ context: { queryClient } }) => {
    // The public introduction should be available even when the API is slow.
    // Preserve the immediate redirect for a session already in the cache.
    if (queryClient.getQueryData(currentUserQuery.queryKey)) {
      throw redirect({ to: "/dashboard", replace: true });
    }
  },
  component: HomePage,
});

const primaryAction = cn(
  buttonVariants({ size: "lg" }),
  "min-h-12 gap-2 rounded-full bg-primary px-6 text-primary-foreground hover:bg-studify-hover focus-visible:ring-studify-focus/70",
);

const secondaryAction = cn(
  buttonVariants({ size: "lg", variant: "outline" }),
  "min-h-12 gap-2 rounded-full border-transparent bg-transparent px-5 text-studify-primary hover:bg-muted hover:text-studify-active focus-visible:ring-studify-focus/70",
);

const week = [
  {
    day: "Понедельник",
    title: "Лабораторная работа",
    subject: "Физика",
    kind: "День работы",
    color: "text-studify-active",
  },
  {
    day: "Среда",
    title: "Лабораторная работа",
    subject: "Физика",
    kind: "Срок сдачи",
    color: "text-muted-foreground",
  },
  {
    day: "Пятница",
    title: "Экзамен по математике",
    subject: "Математика",
    kind: "Экзамен",
    color: "text-muted-foreground",
  },
];

const benefits = [
  { icon: ListTodo, ...LANDING_BENEFITS[0] },
  { icon: BookOpen, ...LANDING_BENEFITS[1] },
  { icon: BellRing, ...LANDING_BENEFITS[2] },
];
const support = supportEmail(import.meta.env.VITE_SUPPORT_EMAIL);

function HomePage() {
  const { data: user, isError } = useCurrentUser();

  // A fresh tab queries the same session cache used by the header and protected
  // routes. Once authentication is confirmed, send the user to their plan.
  // An unavailable session is not an authenticated user and doesn't hide the
  // public example.
  if (user) return <Navigate to="/dashboard" replace />;

  return <StudyLanding sessionUnavailable={isError} />;
}

function StudyLanding({ sessionUnavailable }: { sessionUnavailable: boolean }) {
  return (
    <div className="flex-1 bg-background text-foreground">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-8 lg:px-10">
        <section
          aria-labelledby="landing-heading"
          className="grid items-center gap-8 py-10 sm:gap-12 sm:py-16 lg:grid-cols-[minmax(0,0.96fr)_minmax(0,1.04fr)] lg:gap-14 lg:py-20 xl:gap-20 xl:py-24"
        >
          <div className="min-w-0">
            <p className="inline-flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <CalendarCheck className="size-4 shrink-0" aria-hidden="true" />
              Планировщик для студентов
            </p>
            <h1
              id="landing-heading"
              className="mt-4 text-[clamp(2.15rem,4.1vw,3.75rem)] leading-[1.045] font-semibold tracking-[-0.044em] text-balance sm:mt-5"
            >
              {LANDING_HEADLINE}
            </h1>
            <p className="mt-5 max-w-lg text-base leading-relaxed text-studify-muted sm:text-lg">
              {LANDING_INTRO}
            </p>

            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Link to="/register" className={primaryAction}>
                Составить свой план
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>

              <a href="#example-week" className={secondaryAction}>
                Посмотреть пример
                <ArrowDown className="size-4" aria-hidden="true" />
              </a>
            </div>

            <p className="mt-3 text-sm leading-relaxed text-studify-muted">
              Пример доступен без аккаунта.
            </p>

            {sessionUnavailable && (
              <p
                role="status"
                className="mt-4 max-w-lg text-sm leading-relaxed text-studify-muted"
              >
                Не удалось проверить текущую сессию. Вы можете посмотреть пример
                или повторить вход.
              </p>
            )}
          </div>

          <StudyWeekExample />
        </section>

        <section
          aria-labelledby="landing-benefits"
          className="border-t border-border py-12 sm:py-16 lg:py-20"
        >
          <div className="max-w-2xl">
            <h2
              id="landing-benefits"
              className="text-2xl font-semibold tracking-[-0.025em] sm:text-3xl"
            >
              От записи задачи до сдачи
            </h2>
            <p className="mt-2 leading-relaxed text-studify-muted">
              Всё необходимое для организации учебных дел в одном месте.
            </p>
          </div>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-5">
            {benefits.map(({ icon: Icon, title, description }) => (
              <article
                key={title}
                className="min-w-0 rounded-[1.5rem] bg-card p-6 text-card-foreground sm:p-8"
              >
                <span className="grid size-10 place-items-center text-studify-active">
                  <Icon className="size-7 stroke-[1.7]" aria-hidden="true" />
                </span>
                <h3 className="mt-4 text-lg font-semibold">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-studify-muted sm:text-base">
                  {description}
                </p>
              </article>
            ))}
          </div>
        </section>

        <section
          aria-labelledby="landing-start"
          className="mb-10 flex flex-col items-start gap-5 rounded-[1.5rem] bg-card p-6 sm:mb-14 sm:flex-row sm:items-center sm:justify-between sm:p-8 lg:mb-16"
        >
          <div className="min-w-0">
            <h2
              id="landing-start"
              className="text-xl font-semibold tracking-tight sm:text-2xl"
            >
              Начните с ближайшей учебной задачи
            </h2>
            <p className="mt-2 leading-relaxed text-studify-muted">
              Добавьте предмет и срок сдачи — задача появится в вашем плане.
            </p>
          </div>
          <Link to="/register" className={primaryAction}>
            Перейти к регистрации
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </section>
        {support && (
          <footer className="border-t border-border pt-5 pb-8 text-sm text-muted-foreground">
            Поддержка: {" "}
            <a className="text-studify-primary underline wrap-anywhere" href={`mailto:${support}`}>
              {support}
            </a>
          </footer>
        )}
      </div>
    </div>
  );
}

function StudyWeekExample() {
  return (
    <section
      id="example-week"
      tabIndex={-1}
      aria-labelledby="example-week-title"
      className="min-w-0 scroll-mt-6 overflow-hidden rounded-[1.5rem] border border-border bg-card shadow-[0_12px_40px_-24px_rgba(0,0,0,0.25)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-studify-active"
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-4 text-card-foreground sm:px-6 sm:py-5">
        <span className="grid size-10 shrink-0 place-items-center text-studify-active">
          <CalendarDays className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2
            id="example-week-title"
            className="font-semibold tracking-tight sm:text-lg"
          >
            Пример учебной недели
          </h2>
          <p className="text-sm text-muted-foreground">
            Вымышленные учебные данные
          </p>
        </div>
      </div>

      <div className="p-3 sm:p-5">
        <div className="rounded-2xl bg-background p-4 sm:p-5">
          <p className="text-sm font-medium text-studify-muted">Физика</p>
          <h3 className="mt-1 text-lg font-semibold tracking-tight sm:text-xl">
            Лабораторная работа
          </h3>
          <dl className="mt-4 grid grid-cols-1 gap-2 min-[360px]:grid-cols-2 sm:gap-3">
            <div className="min-w-0 rounded-xl bg-card p-2.5 text-card-foreground sm:p-3">
              <dt className="text-xs font-medium leading-snug text-muted-foreground sm:text-sm">
                День работы
              </dt>
              <dd className="mt-1 font-semibold wrap-anywhere">Понедельник</dd>
            </div>
            <div className="min-w-0 rounded-xl bg-card p-2.5 text-card-foreground sm:p-3">
              <dt className="text-xs font-medium leading-snug text-muted-foreground sm:text-sm">
                Срок сдачи
              </dt>
              <dd className="mt-1 font-semibold wrap-anywhere">Среда</dd>
            </div>
          </dl>
          <p className="mt-4 text-sm leading-relaxed text-studify-muted">
            Одно задание — две даты. В календаре видно, когда работать над
            заданием и к какому дню его сдавать.
          </p>
        </div>

        <div className="mt-5 px-1 pb-1 sm:px-2">
          <h3 className="text-xs font-semibold tracking-wider text-studify-muted uppercase">
            Как выглядит неделя
          </h3>
          <ul className="mt-2 divide-y divide-studify-border/45">
            {week.map(({ day, title, subject, kind, color }) => (
              <li
                key={day}
                className="grid min-w-0 items-center gap-x-3 gap-y-1 py-3.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-y-1.5"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-studify-muted">
                    {day}
                  </p>
                  <p className="mt-1 text-sm font-semibold wrap-anywhere">
                    {title}
                  </p>
                  <p className="text-xs text-studify-muted">{subject}</p>
                </div>
                <span className={`w-fit text-xs font-medium ${color}`}>
                  {kind}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
