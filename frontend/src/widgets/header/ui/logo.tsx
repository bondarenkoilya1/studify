import { Link } from "@tanstack/react-router";
import { BRAND_NAME } from "@/shared/lib/site-seo";

export function HeaderLogo({ signedIn }: { signedIn: boolean }) {
  return (
    <Link
      to={signedIn ? "/dashboard" : "/"}
      className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg text-lg whitespace-nowrap font-semibold sm:gap-2 tracking-[-0.035em] text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studify-active sm:text-2xl"
    >
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 32 32"
        className="hidden size-7 shrink-0 min-[360px]:block sm:size-8"
      >
        <rect width="32" height="32" rx="9" fill="currentColor" />
        <path
          d="M7 9.5c4.1-1 6.8-.2 9 2.2v13c-2.6-2.6-5.8-3.1-9-2.5z"
          fill="#d2d2d7"
        />
        <path
          d="M25 7.5c-3.3-.1-6.1 1-8 3.2v13c2-2.1 4.7-3.2 8-3.3z"
          fill="#fff"
        />
        <path d="M20 6.3l3.2-1v6.2l-1.6-.7-1.6 1.8z" fill="#fff" />
      </svg>
      {BRAND_NAME}
    </Link>
  );
}
