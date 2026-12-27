import type { SharedProject } from "@/shared/api";
import { Controller } from "react-hook-form";

import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { Button } from "@/shared/ui/button";
import { FormError, FormField } from "@/shared/ui/form-field";
import { Input } from "@/shared/ui/input";
import { Checkbox } from "@/shared/ui/checkbox";
import { Avatar } from "@/widgets/avatar";

import { useCreateSharedProjectForm } from "../model/use-create-shared-project-form";

export type CreateSharedProjectDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project?: SharedProject;
  ownProjects: SharedProject[];
  onEditExisting: (project: SharedProject) => void;
  onSaved?: () => void;
};

export function CreateSharedProjectDialog({
  open,
  onOpenChange,
  project,
  ownProjects,
  onEditExisting,
  onSaved,
}: CreateSharedProjectDialogProps) {
  const form = useCreateSharedProjectForm(project, () => {
    onOpenChange(false);
    onSaved?.();
  });

  const url = form.watch("url").trim();
  const duplicate =
    form.formState.errors.url?.type === "duplicate"
      ? ownProjects.find((item) => item.url === url && item.id !== project?.id)
      : undefined;
  const useProfileName = form.watch("use_profile_name");
  const useProfileAvatar = form.watch("use_profile_avatar");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogClose />

      <DialogHeader>
        <DialogTitle>
          {project ? "Редактирование общего предмета" : "Создать общий предмет"}
        </DialogTitle>
        <DialogDescription>
          Поделитесь учебным материалом, конспектами или полезным проектом.
        </DialogDescription>
      </DialogHeader>

      <DialogBody>
        <form noValidate onSubmit={form.submit} className="space-y-4">
          {form.formState.errors.root?.message && (
            <FormError variant="summary">
              {form.formState.errors.root.message}
            </FormError>
          )}

          <FormField htmlFor="shared-project-name" label="Название">
            <Input
              id="shared-project-name"
              placeholder="Например, «Конспекты по алгоритмам»"
              controlSize="large"
              aria-invalid={Boolean(form.formState.errors.name)}
              {...form.register("name")}
            />
            {form.formState.errors.name?.message && (
              <FormError>{form.formState.errors.name.message}</FormError>
            )}
          </FormField>

          <FormField
            htmlFor="shared-project-url"
            label="Ссылка на проект / материалы"
          >
            <Input
              id="shared-project-url"
              type="url"
              placeholder="https://github.com/..."
              controlSize="large"
              aria-invalid={Boolean(form.formState.errors.url)}
              {...form.register("url")}
            />
            {form.formState.errors.url?.message && (
              <FormError role="alert">
                {form.formState.errors.url.message}
              </FormError>
            )}
            {duplicate && (
              <div className="mt-2 space-y-2 rounded-xl border border-border bg-muted/40 p-3">
                <p className="text-sm font-medium wrap-anywhere">
                  {duplicate.name}
                </p>
                <p className="text-xs text-muted-foreground">
                  {duplicate.is_public ? "В каталоге" : "Только вам"} ·{" "}
                  {duplicate.author}
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <a
                    href={duplicate.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm font-medium underline underline-offset-4"
                  >
                    Открыть ссылку
                  </a>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => onEditExisting(duplicate)}
                  >
                    Редактировать сохранённое
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  При переходе к редактированию текущий черновик закроется.
                </p>
              </div>
            )}
          </FormField>

          {/* Карточка авторства: каноны UX с интерактивными опциями */}
          <div className="space-y-3.5 rounded-2xl border border-border/80 bg-muted/30 p-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Данные автора
            </div>

            {/* Опция 1: Имя профиля */}
            <div className="space-y-2">
              <label
                htmlFor="use-profile-name"
                className="flex cursor-pointer select-none items-start gap-3"
              >
                <Controller
                  control={form.control}
                  name="use_profile_name"
                  render={({ field }) => (
                    <Checkbox
                      id="use-profile-name"
                      disabled={!form.canUseProfileName}
                      checked={field.value}
                      onCheckedChange={(checked) =>
                        field.onChange(Boolean(checked))
                      }
                      className="mt-0.5"
                    />
                  )}
                />
                <div className="flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-foreground">
                      Использовать имя профиля
                    </span>
                    {form.canUseProfileName && (
                      <span className="rounded-md bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                        {form.profileName}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {useProfileName
                      ? "Имя автора будет автоматически взято из вашего профиля"
                      : "Вы можете указать любое другое имя или псевдоним ниже"}
                  </p>
                </div>
              </label>

              {!useProfileName && (
                <div className="pt-2 pl-8">
                  <FormField
                    htmlFor="custom-author"
                    label="Своё имя или псевдоним"
                  >
                    <Input
                      id="custom-author"
                      placeholder="Например, Иван Иванов или псевдоним"
                      controlSize="medium"
                      aria-invalid={Boolean(
                        form.formState.errors.custom_author,
                      )}
                      {...form.register("custom_author")}
                    />
                    {form.formState.errors.custom_author?.message && (
                      <FormError>
                        {form.formState.errors.custom_author.message}
                      </FormError>
                    )}
                  </FormField>
                </div>
              )}
            </div>

            <div className="h-px bg-border/60" />

            {/* Опция 2: Аватарка профиля */}
            <div className="space-y-2">
              <label
                htmlFor="use-profile-avatar"
                className="flex cursor-pointer select-none items-start gap-3"
              >
                <Controller
                  control={form.control}
                  name="use_profile_avatar"
                  render={({ field }) => (
                    <Checkbox
                      id="use-profile-avatar"
                      checked={field.value}
                      disabled={!form.hasProfileAvatar}
                      onCheckedChange={(checked) =>
                        field.onChange(Boolean(checked))
                      }
                      className="mt-0.5"
                    />
                  )}
                />
                <div className="flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-foreground">
                      Использовать аватарку профиля
                    </span>
                    {form.hasProfileAvatar && (
                      <Avatar
                        email={form.user?.email ?? "user"}
                        avatarUrl={form.user?.avatar_url}
                        size={22}
                      />
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {form.hasProfileAvatar
                      ? useProfileAvatar
                        ? "Текущая фотография из профиля будет прикреплена к предмету"
                        : "Аватарка профиля не будет прикреплена"
                      : "В вашем профиле ещё не установлена аватарка"}
                  </p>
                </div>
              </label>

              {!useProfileAvatar && (
                <div className="pt-2 pl-8">
                  <FormField
                    htmlFor="custom-avatar-url"
                    label="Ссылка на другую аватарку (необязательно)"
                  >
                    <Input
                      id="custom-avatar-url"
                      inputMode="url"
                      placeholder="https://avatars.githubusercontent.com/..."
                      controlSize="medium"
                      aria-invalid={Boolean(
                        form.formState.errors.custom_avatar_url,
                      )}
                      {...form.register("custom_avatar_url")}
                    />
                    {form.formState.errors.custom_avatar_url?.message && (
                      <FormError>
                        {form.formState.errors.custom_avatar_url.message}
                      </FormError>
                    )}
                    <p className="mt-1 text-xs text-muted-foreground">
                      Оставьте пустым, если не хотите прикреплять изображение
                    </p>
                  </FormField>
                </div>
              )}
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-4">
            <input
              type="checkbox"
              className="mt-1 size-4 accent-primary"
              {...form.register("is_public")}
            />
            <span>
              <span className="block text-sm font-medium">
                Опубликовать в каталоге
              </span>
              <span className="block text-sm text-muted-foreground">
                Другие пользователи Studify увидят ссылку и данные автора.
              </span>
            </span>
          </label>

          <DialogFooter>
            <Button
              type="submit"
              size="lg"
              disabled={
                form.isPending || (Boolean(project) && !form.formState.isDirty)
              }
              className="w-full cursor-pointer"
            >
              {form.isPending
                ? "Сохраняем…"
                : project
                  ? "Сохранить изменения"
                  : "Создать общий предмет"}
            </Button>
          </DialogFooter>
        </form>
      </DialogBody>
    </Dialog>
  );
}
