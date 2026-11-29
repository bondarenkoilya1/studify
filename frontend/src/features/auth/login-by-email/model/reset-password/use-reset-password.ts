import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { toast } from "@/shared/ui/sonner";
import {
  resetPasswordSchema,
  type ResetPasswordFormValues,
} from "./reset-password.schema";
import { ApiError, resetPassword } from "@/shared/api";
import { getRequestErrorMessage } from "@/shared/api/request-error-message";

export function isInvalidResetPasswordTokenError(error: unknown) {
  return (
    error instanceof ApiError && error.code === "invalid_password_reset_token"
  );
}

export function useResetPassword(
  token: string,
  {
    onSuccess,
    onInvalidToken,
  }: {
    onSuccess: () => void;
    onInvalidToken: () => void;
  },
) {
  const form = useForm<ResetPasswordFormValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: {
      new_password: "",
      new_password_confirmed: "",
    },
  });

  // handleSubmit swallows errors thrown here, so the result is handled inside.
  const submit = form.handleSubmit(async (values) => {
    try {
      await resetPassword({ ...values, password_reset_token: token });
    } catch (error) {
      if (isInvalidResetPasswordTokenError(error)) {
        onInvalidToken();
        return;
      }
      toast.error(getRequestErrorMessage(error, "Не удалось сменить пароль"));
      return;
    }
    onSuccess();
  });

  return {
    ...form,
    submit,
    isSubmitting: form.formState.isSubmitting,
  };
}
