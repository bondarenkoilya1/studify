import { localAvatar } from "../../avatar-url";
import { z } from "zod";

const encoder = new TextEncoder();
const maxURLBytes = 2048;

export function validLabel(value: string) {
  return value.length > 0 && !value.includes("\0") && [...value].length <= 100;
}

function validWebURL(value: string) {
  if (
    !/^https?:\/\/[^/?#]/i.test(value) ||
    /[\p{White_Space}\p{Cc}\\]|%(?![\da-f]{2})/iu.test(value) ||
    encoder.encode(value).length > maxURLBytes
  )
    return false;
  return URL.canParse(value);
}

const text = z
  .string()
  .transform((value) =>
    value.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, ""),
  );

export const createSharedProjectSchema = z
  .object({
    name: text.refine(validLabel, "Введите название от 1 до 100 символов."),
    url: text.refine(
      validWebURL,
      "Введите ссылку HTTP или HTTPS до 2048 байт.",
    ),
    is_public: z.boolean(),
    use_profile_name: z.boolean(),
    custom_author: text.optional(),
    use_profile_avatar: z.boolean(),
    custom_avatar_url: text.optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.use_profile_name && !validLabel(data.custom_author ?? "")) {
      ctx.addIssue({
        code: "custom",
        path: ["custom_author"],
        message: "Введите имя или псевдоним от 1 до 100 символов.",
      });
    }
    const avatar = data.custom_avatar_url;
    if (
      !data.use_profile_avatar &&
      avatar &&
      !localAvatar.test(avatar) &&
      !validWebURL(avatar)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["custom_avatar_url"],
        message:
          "Укажите адрес аватара в сервисе «По учёбе» или ссылку HTTP(S) до 2048 байт.",
      });
    }
  });

export type CreateSharedProjectFormValues = z.infer<
  typeof createSharedProjectSchema
>;
