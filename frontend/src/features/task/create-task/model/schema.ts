import { z } from "zod";

export const createTaskSchema = z.object({
  subject_id: z.number().int().nonnegative(),
  new_subject_name: z.string().trim().max(100, "Название слишком длинное"),

  name: z
    .string()
    .trim()
    .min(1, "Укажите название задачи")
    .max(200, "Название слишком длинное"),

  type: z.enum(["exam", "credit", "coursework", "project", "other"], {
    message: "Укажите тип задачи",
  }),

  description: z.string().trim().max(2000, "Описание слишком длинное"),

  estimated_time: z
    .number()
    .int()
    .positive("Время должно быть больше 0")
    .max(2_147_483_647, "Укажите меньшее время")
    .nullable(),

  scheduled_date: z.date().nullable(),

  deadline_date: z.date().nullable(),

  status: z.enum(["not_completed", "ongoing", "completed"], {
    message: "Укажите статус задачи",
  }),

  difficulty: z.enum(["low", "medium", "high"], {
    message: "Укажите сложность задачи",
  }),

  priority: z.enum(["low", "medium", "high"], {
    message: "Укажите приоритет задачи",
  }),
});

export type CreateTaskFormValues = z.infer<typeof createTaskSchema>;
