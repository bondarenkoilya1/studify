import { createFileRoute } from "@tanstack/react-router";
import { AuthFrame } from "@/features/auth/ui/auth-frame";
import { RegisterForm } from "@/features/auth/register-by-email";

export const Route = createFileRoute("/_guest/register")({
  component: RegisterPage,
});

function RegisterPage() {
  return (
    <AuthFrame>
      <RegisterForm />
    </AuthFrame>
  );
}
