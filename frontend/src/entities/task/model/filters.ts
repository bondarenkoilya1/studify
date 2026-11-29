import { z } from "zod";
import { TaskType, type Task } from "@/shared/api";

export type TaskTypeFilter = "all" | TaskType;

export const subjectTaskViewSchema = z.object({
  type: z.enum(TaskType).optional().catch(undefined),
  sort: z.literal("deadline").optional().catch(undefined),
});

export type SubjectTaskView = z.infer<typeof subjectTaskViewSchema>;

export function filterTasksByType(
  tasks: Task[],
  type: TaskTypeFilter,
  focusedTaskId?: number,
): Task[] {
  if (type === "all") {
    return tasks;
  }

  return tasks.filter(
    (task) => task.type === type || task.id === focusedTaskId,
  );
}
