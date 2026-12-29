import { forwardRef, useState, type ComponentProps } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "@/shared/ui/input";
import { cn } from "@/shared/lib/cn";

type AuthPasswordInputProps = Omit<
  ComponentProps<typeof Input>,
  "type" | "ref"
>;

// Kept within auth; displaying the password is always an explicit local action.
export const AuthPasswordInput = forwardRef<
  HTMLInputElement,
  AuthPasswordInputProps
>(({ id, className, ...props }, ref) => {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  const label = visible ? "Скрыть пароль" : "Показать пароль";

  return (
    <div className="relative">
      <Input
        {...props}
        id={id}
        ref={ref}
        type={visible ? "text" : "password"}
        className={cn("pr-14", className)}
        autoCapitalize="none"
        spellCheck={false}
      />
      <button
        type="button"
        className="absolute inset-y-0 right-1 my-auto inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        aria-label={label}
        aria-controls={id}
        title={label}
        onClick={() => setVisible((previous) => !previous)}
      >
        <Icon className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
});

AuthPasswordInput.displayName = "AuthPasswordInput";
