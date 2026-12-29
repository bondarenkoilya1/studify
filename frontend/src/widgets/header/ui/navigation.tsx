import { Link } from "@tanstack/react-router";
import { BookOpen, CalendarDays, ListTodo, Search } from "lucide-react";
import { cn } from "@/shared/lib/cn";
import { BRAND_NAME } from "@/shared/lib/site-seo";

const sections = [
  { to: "/dashboard", label: "План", icon: ListTodo },
  { to: "/subjects", label: "Предметы", icon: BookOpen },
  { to: "/calendar", label: "Календарь", icon: CalendarDays },
  { to: "/search", label: "Поиск", icon: Search },
] as const;

export function HeaderNavigation({ mobile = false }: { mobile?: boolean }) {
  return (
    <nav
      aria-label={"Разделы «" + BRAND_NAME + "»"}
      className={cn(
        mobile
          ? "mx-auto grid w-full grid-cols-4 gap-1 px-2 pb-2 lg:hidden"
          : "mx-auto hidden min-w-0 items-center gap-2 lg:flex",
      )}
    >
      {sections.map(({ to, label, icon: Icon }) => (
        <Link
          key={to}
          to={to}
          className={cn(
            "flex min-w-0 items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-studify-active aria-[current=page]:bg-card aria-[current=page]:font-semibold aria-[current=page]:text-studify-active aria-[current=page]:underline aria-[current=page]:underline-offset-[6px] dark:aria-[current=page]:text-blue-300",
            mobile
              ? "min-h-12 flex-col gap-1 px-1 text-xs"
              : "min-h-11 px-3 text-sm",
          )}
        >
          <Icon aria-hidden="true" className="size-[18px] shrink-0" />
          {label}
        </Link>
      ))}
    </nav>
  );
}
