import { useEffect, useState } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { CheckCircle2, XCircle } from "lucide-react";
import { z } from "zod";

import { currentUserQuery } from "@/entities/user";
import {
  isInvalidResetPasswordTokenError,
  useResetPassword,
} from "@/features/auth/login-by-email/model/reset-password/use-reset-password";
import { verifyResetPasswordToken } from "@/shared/api";
import { FormError, FormField } from "@/shared/ui/form-field";
import { Input } from "@/shared/ui/input";
import { Button } from "@/shared/ui/button";
import { RequestError } from "@/shared/ui/page-state";

const resetPasswordSearchSchema = z.object({
  token: z.string().optional(),
});

export const Route = createFileRoute("/reset-password")({
  validateSearch: resetPasswordSearchSchema,
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const navigate = useNavigate();
  const { token: linkToken } = Route.useSearch();
  const [savedToken, setSavedToken] = useState(linkToken);
  const token = linkToken ?? savedToken;

  useEffect(() => {
    if (linkToken !== undefined) {
      setSavedToken(linkToken);
      void navigate({
        to: "/reset-password",
        search: {},
        replace: true,
      });
    }
  }, [linkToken, navigate]);

  const verification = useQuery({
    queryKey: ["reset-password-token", token],
    queryFn: token
      ? async ({ signal }) => {
          await verifyResetPasswordToken(
            { password_reset_token: token },
            { signal },
          );
          return true;
        }
      : skipToken,
    networkMode: "always",
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
    gcTime: 0,
  });

  if (!token || isInvalidResetPasswordTokenError(verification.error)) {
    return <InvalidResetLink />;
  }

  if (verification.isPending || verification.isFetching) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-muted-foreground" role="status">
          Проверка ссылки...
        </p>
      </div>
    );
  }

  if (verification.isError) {
    return (
      <RequestError
        error={verification.error}
        onRetry={() => void verification.refetch()}
      />
    );
  }

  return <ResetPasswordForm key={token} token={token} />;
}

function InvalidResetLink() {
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="form-surface max-w-md w-full text-center space-y-4">
        <XCircle className="mx-auto h-12 w-12 text-destructive" />
        <h1 className="text-xl font-semibold">Ссылка недействительна</h1>
        <p className="text-sm text-muted-foreground">
          Запросите новую ссылку, чтобы сменить пароль.
        </p>
        <Link
          to="/login"
          className="inline-block text-studify-primary hover:underline"
        >
          Вернуться ко входу
        </Link>
      </div>
    </div>
  );
}

function ResetPasswordForm({ token }: { token: string }) {
  const [result, setResult] = useState<"success" | "invalid" | null>(null);
  const queryClient = useQueryClient();
  const {
    register,
    formState: { errors },
    submit,
    isSubmitting,
  } = useResetPassword(token, {
    onSuccess: () => {
      setResult("success");
      void queryClient.invalidateQueries(currentUserQuery);
    },
    onInvalidToken: () => setResult("invalid"),
  });

  if (result === "invalid") return <InvalidResetLink />;

  if (result === "success") {
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <div className="form-surface max-w-md w-full text-center space-y-4">
          <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
          <h1 className="text-xl font-semibold">Пароль изменён</h1>
          <p className="text-sm text-muted-foreground">
            Сессии на всех устройствах завершены.
          </p>
          <Link
            to="/login"
            reloadDocument
            className="inline-block text-studify-primary hover:underline"
          >
            Войти в аккаунт
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="form-surface max-w-md w-full space-y-4"
      >
        <FormField htmlFor="new_password" label="Новый пароль">
          <Input
            id="new_password"
            type="password"
            autoComplete="new-password"
            aria-invalid={Boolean(errors.new_password)}
            aria-describedby={
              errors.new_password ? "new_password-error" : undefined
            }
            {...register("new_password")}
          />
          {errors.new_password?.message && (
            <FormError id="new_password-error">
              {errors.new_password.message}
            </FormError>
          )}
        </FormField>
        <FormField htmlFor="new_password_confirmed" label="Повторите пароль">
          <Input
            id="new_password_confirmed"
            type="password"
            autoComplete="new-password"
            aria-invalid={Boolean(errors.new_password_confirmed)}
            aria-describedby={
              errors.new_password_confirmed
                ? "new_password_confirmed-error"
                : undefined
            }
            {...register("new_password_confirmed")}
          />
          {errors.new_password_confirmed?.message && (
            <FormError id="new_password_confirmed-error">
              {errors.new_password_confirmed.message}
            </FormError>
          )}
        </FormField>
        <Button type="submit" disabled={isSubmitting} className="w-full">
          {isSubmitting ? "Сохраняем..." : "Сменить пароль"}
        </Button>
      </form>
    </div>
  );
}
