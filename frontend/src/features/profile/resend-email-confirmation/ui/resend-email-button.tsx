import { Button } from "@/shared/ui/button";
import { useResendEmailConfirmation } from "../model/use-resend-email-confirmation";

export function ResendEmailButton({ userId }: { userId: number }) {
  const { send, isPending, isSuccess, remaining, errorMessage } =
    useResendEmailConfirmation(userId);

  return (
    <div className="max-w-xs">
      <Button
        variant="link"
        type="button"
        onClick={send}
        disabled={isPending || remaining > 0}
      >
        {isPending
          ? "Запрашиваем…"
          : remaining
            ? `Повторить через ${remaining} с`
            : "Отправить письмо ещё раз"}
      </Button>
      {isSuccess && (
        <p role="status" className="text-sm text-muted-foreground">
          Письмо запрошено. Проверьте входящие и папку «Спам».
        </p>
      )}
      {errorMessage && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage}
        </p>
      )}
    </div>
  );
}
