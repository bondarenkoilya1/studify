import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import { endSession } from "@/entities/user";
import { notifyAccountDeleted } from "@/entities/user/model/session";
import {
  clearTaskDraft,
  quickTaskDraftKey,
} from "@/features/task/create-task/model/task-draft";
import { exportCurrentUser, useDeleteCurrentUser } from "@/shared/api";
import { getRequestErrorMessage } from "@/shared/api/request-error-message";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { FormError, FormField } from "@/shared/ui/form-field";
import { Input } from "@/shared/ui/input";
import { toast } from "@/shared/ui/sonner";

function downloadAccountArchive(archive: Blob) {
  const url = URL.createObjectURL(archive);
  const link = document.createElement("a");
  link.href = url;
  link.download = "studify-data.zip";
  document.body.append(link);
  link.click();
  link.remove();
  // The browser may consume the URL asynchronously, especially in WebKit.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function AccountDataSection({ userId }: { userId: number }) {
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const exportMutation = useMutation({
    mutationFn: async () => downloadAccountArchive(await exportCurrentUser()),
    meta: { inlineError: true },
  });
  const exportError = exportMutation.error;

  return (
    <section className="space-y-5">
      <div className="space-y-2">
        <h3 className="font-semibold">Данные аккаунта</h3>
        <p className="text-sm text-muted-foreground">
          Скачайте ZIP с предметами, задачами, напоминаниями и вложениями.
        </p>
        <Button
          type="button"
          variant="outline"
          size="lg"
          disabled={exportMutation.isPending}
          onClick={() => exportMutation.mutate()}
        >
          {exportMutation.isPending ? "Собираем архив…" : "Скачать данные"}
        </Button>
        {exportError && (
          <FormError variant="summary">
            {getRequestErrorMessage(exportError, "Не удалось скачать данные.", {
              conflict:
                "Один из файлов недоступен. Попробуйте скачать архив ещё раз.",
            })}
          </FormError>
        )}
      </div>

      <div className="space-y-2 border-t pt-5">
        <h3 className="font-semibold">Удаление аккаунта</h3>
        <p className="text-sm text-muted-foreground">
          Предметы, задачи, вложения и напоминания будут удалены. Все активные
          сеансы завершатся. Резервные копии могут хранить удалённые данные до
          окончания своего срока хранения.
        </p>
        <Button
          type="button"
          variant="destructive"
          size="lg"
          onClick={() => setIsDeleteOpen(true)}
        >
          Удалить аккаунт
        </Button>
      </div>

      {isDeleteOpen && (
        <DeleteAccountDialog
          userId={userId}
          onClose={() => setIsDeleteOpen(false)}
        />
      )}
    </section>
  );
}

function DeleteAccountDialog({
  userId,
  onClose,
}: {
  userId: number;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const passwordId = useId();
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors },
  } = useForm({ defaultValues: { current_password: "" } });
  const { mutate, isPending } = useDeleteCurrentUser({
    mutation: {
      gcTime: 0,
      onSuccess: async () => {
        reset();
        clearTaskDraft(quickTaskDraftKey(userId));
        notifyAccountDeleted(userId);
        endSession(queryClient);
        toast.success("Аккаунт удалён.");
        await navigate({ to: "/login", replace: true });
      },
      onError: (error) => {
        if (error.code === "invalid_current_password") {
          setError("current_password", { message: "Неверный текущий пароль." });
        } else {
          setError("root", {
            message: getRequestErrorMessage(
              error,
              "Не удалось удалить аккаунт.",
            ),
          });
        }
      },
    },
  });

  return (
    <Dialog
      open
      className="max-w-md"
      onOpenChange={(open) => {
        if (!open && !isPending) onClose();
      }}
    >
      <DialogHeader>
        <DialogTitle>Удалить аккаунт?</DialogTitle>
        <DialogDescription>
          Введите текущий пароль. Восстановить аккаунт и учебные данные после
          удаления нельзя.
        </DialogDescription>
      </DialogHeader>

      <form
        onSubmit={handleSubmit((data) => mutate({ data }))}
        aria-busy={isPending}
      >
        <DialogBody className="space-y-3">
          <FormField label="Текущий пароль" htmlFor={passwordId}>
            <Input
              id={passwordId}
              type="password"
              autoComplete="current-password"
              readOnly={isPending}
              aria-invalid={Boolean(errors.current_password)}
              aria-describedby={
                errors.current_password ? `${passwordId}-error` : undefined
              }
              {...register("current_password", {
                required: "Введите текущий пароль.",
              })}
            />
            <FormError id={`${passwordId}-error`}>
              {errors.current_password?.message}
            </FormError>
          </FormField>
          <FormError variant="summary">{errors.root?.message}</FormError>
        </DialogBody>

        <DialogFooter className="sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            size="lg"
            disabled={isPending}
            onClick={onClose}
          >
            Отмена
          </Button>
          <Button
            type="submit"
            variant="destructive"
            size="lg"
            disabled={isPending}
          >
            {isPending ? "Удаляем…" : "Удалить навсегда"}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
