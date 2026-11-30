import { lazy, Suspense, useState } from "react";
import { Plus } from "lucide-react";
import { useCurrentUser } from "@/entities/user";
import type { StudyPlanSubjectsItem } from "@/shared/api";
import { Button } from "@/shared/ui/button";
import { quickTaskDraftKey } from "../model/task-draft";

const loadTaskDialog = () => import("./create-task-dialog");
const CreateTaskDialog = lazy(() =>
  loadTaskDialog().then((module) => ({
    default: module.CreateTaskDialog,
  })),
);

const loadingForm = (
  <span role="status" className="sr-only">
    Открываем форму
  </span>
);

export function QuickTaskButton({
  subjects,
}: {
  subjects: StudyPlanSubjectsItem[];
}) {
  const { data: user } = useCurrentUser();
  const [open, setOpen] = useState<boolean>();

  if (!user) return null;

  return (
    <>
      <Button
        type="button"
        size="lg"
        onClick={() => {
          void loadTaskDialog().catch(() => undefined);
          setOpen(true);
        }}
      >
        <Plus aria-hidden="true" />
        Новая задача
      </Button>
      {open !== undefined && (
        <Suspense fallback={loadingForm}>
          <CreateTaskDialog
            key={user.id}
            open={open}
            onOpenChange={setOpen}
            draftKey={quickTaskDraftKey(user.id)}
            subjects={subjects}
          />
        </Suspense>
      )}
    </>
  );
}
