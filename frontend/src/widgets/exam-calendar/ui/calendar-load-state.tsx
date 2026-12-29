import { Button } from "@/shared/ui/button";

export function CalendarLoadState({
  pending,
  error,
  onRetry,
}: {
  pending: boolean;
  error: boolean;
  onRetry: () => void;
}) {
  if (pending) {
    return (
      <p className="mb-3 text-sm text-muted-foreground" role="status">
        Загружаем события…
      </p>
    );
  }
  if (error) {
    return (
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <p className="text-sm text-destructive" role="alert">
          Не удалось загрузить события.
        </p>
        <Button
          type="button"
          className="min-h-11"
          variant="outline"
          onClick={onRetry}
        >
          Повторить
        </Button>
      </div>
    );
  }
  return null;
}
