import { createFileRoute } from "@tanstack/react-router";
import { subjectTaskViewSchema } from "@/entities/task/model/filters";
import { AuthFrame } from "@/features/auth/ui/auth-frame";
import { LoginForm } from "@/features/auth/login-by-email";
import { z } from "zod";

export const Route = createFileRoute("/_guest/login")({
  validateSearch: z.object({
    ...subjectTaskViewSchema.shape,
    confirmToken: z.string().optional(),
    subject: z.number().int().positive().optional().catch(undefined),
    task: z.number().int().positive().optional().catch(undefined),
    event: z.boolean().optional().catch(undefined),
  }),
  component: LoginPage,
});

function LoginPage() {
  const { confirmToken, subject, task, event, type, sort } = Route.useSearch();

  return (
    <AuthFrame>
      <LoginForm
        confirmToken={confirmToken}
        subjectId={subject}
        taskId={task}
        subjectEvent={event}
        subjectView={{ type, sort }}
      />
    </AuthFrame>
  );
}
