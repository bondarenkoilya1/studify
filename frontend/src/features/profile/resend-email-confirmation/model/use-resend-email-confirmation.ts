import { useEffect, useState } from "react";
import { useResendConfirmationEmail } from "@/shared/api";
import { getRequestErrorMessage } from "@/shared/api/request-error-message";

const resendDelay = 60; // Minimum interval enforced by the confirmation service.

function readExpiry(key: string) {
  try {
    const value = Number(sessionStorage.getItem(key));
    return Number.isFinite(value) && value > Date.now() ? value : 0;
  } catch {
    return 0;
  }
}

// The timer is UX, not enforcement. The server independently checks both the
// account and request limits. Store only an expiry in this tab, scoped to user.
export function useResendEmailConfirmation(userId: number) {
  const key = `studify:confirm-cooldown:${userId}`;
  const [expires, setExpires] = useState(() => readExpiry(key));
  const [now, setNow] = useState(Date.now);
  const remaining = Math.max(0, Math.ceil((expires - now) / 1000));

  useEffect(() => {
    if (!expires) return;
    function tick() {
      const current = Date.now();
      setNow(current);
      if (current >= expires) setExpires(0);
    }
    const timer = window.setInterval(tick, 1000);
    tick();
    return () => window.clearInterval(timer);
  }, [expires]);

  function startCooldown(seconds: number) {
    const current = Date.now();
    const until = current + 1000 * seconds;
    setNow(current);
    setExpires(until);
    try {
      sessionStorage.setItem(key, String(until));
    } catch {
      /* The in-memory timer still works when storage is disabled. */
    }
  }

  const { mutate, isPending, isSuccess, error } = useResendConfirmationEmail({
    mutation: {
      meta: { inlineError: true },
      onSuccess: () => startCooldown(resendDelay),
      onError: (cause) => {
        if (cause.status === 429)
          startCooldown(cause.retryAfter || resendDelay);
      },
    },
  });
  const errorMessage =
    error && error.status !== 429
      ? getRequestErrorMessage(
          error,
          "Не удалось запросить письмо. Попробуйте ещё раз.",
        )
      : null;

  return {
    send: () => {
      if (!isPending && !remaining) mutate();
    },
    isPending,
    isSuccess,
    remaining,
    errorMessage,
  };
}
