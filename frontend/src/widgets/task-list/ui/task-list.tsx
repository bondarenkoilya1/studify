import type { Task } from "@/shared/api";
import { TaskCard } from "@/entities/task/ui/task-card";
import { TaskActions } from "./task-actions";

interface TaskListProps {
  tasks?: Task[];
  focusedTaskId?: number;
  emptyMessage?: string;
}

export function TaskList({
  tasks,
  focusedTaskId,
  emptyMessage = "Создайте первую задачу для этого предмета.",
}: TaskListProps) {
  if (!tasks?.length) {
    return (
      <p
        className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground"
        role="status"
      >
        {emptyMessage}
      </p>
    );
  }

  const active = tasks.filter((task) => task.status !== "completed");
  const completed = tasks.filter((task) => task.status === "completed");

  return (
    <section aria-label="Задачи предмета" className="flex flex-col gap-7">
      {[
        { title: "Активные задачи", tasks: active },
        { title: "Выполненные задачи", tasks: completed },
      ]
        .filter((group) => group.tasks.length)
        .map((group) => (
          <section
            key={group.title}
            aria-label={group.title}
            className="space-y-3"
          >
            <h2 className="flex items-center gap-2 px-1 text-[19px] font-semibold tracking-[-0.035em] text-foreground">
              {group.title}
              <span className="text-sm font-medium tabular-nums text-muted-foreground">
                {group.tasks.length}
              </span>
            </h2>
            <div className="rounded-2xl bg-card overflow-hidden">
              {group.tasks.map((task) => (
                <TaskCard
                  key={task.id}
                  task={task}
                  highlighted={task.id === focusedTaskId}
                >
                  <TaskActions task={task} />
                </TaskCard>
              ))}
            </div>
          </section>
        ))}
    </section>
  );
}
