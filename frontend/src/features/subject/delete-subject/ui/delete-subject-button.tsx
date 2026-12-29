import { useRef, useState } from "react";
import { Menu } from "@base-ui/react/menu";
import { Ellipsis, Trash2 } from "lucide-react";

import { useDeleteSubject } from "../model/use-delete-subject";
import { ConfirmDeleteDialog } from "@/shared/ui/confirm-delete-dialog";

export function DeleteSubjectButton({
  id,
  subjectName,
}: {
  id: number;
  subjectName?: string;
}) {
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const openingConfirmation = useRef(false);
  const { mutate, isPending } = useDeleteSubject();
  const menuLabel = subjectName
    ? `Действия предмета «${subjectName}»`
    : "Действия предмета";

  function closeConfirmation(open: boolean) {
    if (isPending) return;
    setIsConfirmOpen(open);
    if (!open) {
      openingConfirmation.current = false;
      requestAnimationFrame(() => trigger.current?.focus());
    }
  }

  function handleConfirmDelete() {
    mutate(
      { id },
      {
        onSuccess: () => setIsConfirmOpen(false),
      },
    );
  }

  return (
    <>
      <Menu.Root>
        <Menu.Trigger
          ref={trigger}
          type="button"
          disabled={isPending}
          aria-label={menuLabel}
          title={menuLabel}
          className="flex size-11 cursor-pointer items-center justify-center rounded-lg border border-transparent text-muted-foreground transition-colors hover:border-studify-border hover:bg-studify-wash hover:text-studify-active focus-visible:outline-2 focus-visible:outline-studify-active disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Ellipsis className="size-5" aria-hidden="true" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner
            side="bottom"
            align="end"
            sideOffset={4}
            className="z-50"
          >
            <Menu.Popup
              aria-label={menuLabel}
              finalFocus={() => !openingConfirmation.current}
              className="min-w-44 max-w-[calc(100vw-2rem)] rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-sm"
            >
              <Menu.Item
                onClick={() => {
                  openingConfirmation.current = true;
                  setIsConfirmOpen(true);
                }}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm font-medium text-destructive outline-none data-highlighted:bg-destructive/10"
              >
                <Trash2 className="size-4" aria-hidden="true" />
                Удалить предмет
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>

      <ConfirmDeleteDialog
        open={isConfirmOpen}
        onOpenChange={closeConfirmation}
        title="Удалить предмет?"
        description={
          subjectName
            ? `Вы собираетесь удалить предмет «${subjectName}». Все связанные с ним задачи и файлы также будут удалены без возможности восстановления.`
            : "Все связанные с ним задачи и файлы также будут удалены без возможности восстановления."
        }
        onConfirm={handleConfirmDelete}
        isPending={isPending}
      />
    </>
  );
}
