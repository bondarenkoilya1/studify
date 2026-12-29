import { useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { useDeleteSharedProject } from "../model/use-delete-shared-project";
import { ConfirmDeleteDialog } from "@/shared/ui/confirm-delete-dialog";

export function DeleteSharedProjectButton({
  id,
  projectName,
}: {
  id: number;
  projectName?: string;
}) {
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const { mutate, isPending } = useDeleteSharedProject();

  const handleOpenConfirm = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsConfirmOpen(true);
  };

  const handleConfirmDelete = () => {
    mutate(
      { id },
      {
        onSuccess: () => {
          setIsConfirmOpen(false);
        },
      },
    );
  };

  return (
    <>
      <button
        type="button"
        disabled={isPending}
        onClick={handleOpenConfirm}
        aria-label={
          projectName ? `Удалить ссылку «${projectName}»` : "Удалить ссылку"
        }
        title="Удалить ссылку"
        className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-destructive/20 bg-destructive/10 text-destructive transition-all hover:bg-destructive/20 hover:border-destructive/40 focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isPending ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <Trash2 className="size-4" />
        )}
      </button>

      <ConfirmDeleteDialog
        open={isConfirmOpen}
        onOpenChange={setIsConfirmOpen}
        title="Удалить сохранённую ссылку?"
        description={
          projectName
            ? `Ваша сохранённая запись «${projectName}» будет удалена вместе с вашей публикацией, если она есть. Внешний ресурс и сохранённые записи других пользователей не удаляются.`
            : "Ваша сохранённая запись будет удалена вместе с вашей публикацией, если она есть. Внешний ресурс и сохранённые записи других пользователей не удаляются."
        }
        onConfirm={handleConfirmDelete}
        isPending={isPending}
      />
    </>
  );
}
