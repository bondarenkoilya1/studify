import { CalendarDays, CheckCheck, Flag, MoveRight } from "lucide-react";
import type { ReactNode } from "react";

export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 items-center justify-center bg-background px-3 py-8 sm:px-6 sm:py-12">
      <div className="grid w-full max-w-[66rem] items-center justify-items-center gap-8 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
        <aside
          aria-label="Пример учебного плана"
          className="hidden w-full p-3 lg:block"
        >
          <span className="text-sm font-semibold text-muted-foreground">
            Учебный план
          </span>
          <h2 className="mt-4 max-w-md text-5xl leading-[1.08] font-semibold tracking-[-0.04em]">
            От первого черновика до сдачи.
          </h2>
          <p className="mt-5 max-w-sm text-base leading-relaxed text-muted-foreground">
            Назначайте день работы отдельно от дедлайна. Если планы поменяются,
            срок сдачи останется на месте.
          </p>
          <div className="mt-8 rounded-[1.5rem] border border-border bg-card p-6 text-card-foreground">
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <CalendarDays
                className="size-4 text-studify-active"
                aria-hidden="true"
              />{" "}
              Пример · Физика
            </p>
            <p className="mt-3 text-xl font-semibold tracking-tight">
              Лабораторная работа
            </p>
            <div className="mt-6 flex items-center justify-between gap-3 border-t border-border pt-5 text-sm">
              <div>
                <p className="text-muted-foreground">Поработать</p>
                <p className="mt-1 font-semibold">Вторник</p>
              </div>
              <MoveRight
                className="size-5 text-muted-foreground"
                aria-hidden="true"
              />
              <div>
                <p className="flex items-center gap-1 text-muted-foreground">
                  <Flag className="size-3" aria-hidden="true" />
                  Сдать
                </p>
                <p className="mt-1 font-semibold">Пятница</p>
              </div>
            </div>
            <p className="mt-6 flex items-center gap-2 border-t border-border pt-5 text-sm text-muted-foreground">
              <CheckCheck
                aria-hidden="true"
                className="size-4 text-emerald-700"
              />{" "}
              Готовое задание можно отметить в плане.
            </p>
          </div>
        </aside>
        {children}
      </div>
    </div>
  );
}
