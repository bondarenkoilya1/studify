import { expect, it } from "vitest";
import { createSharedProjectSchema as schema } from "./schema";

const base = {
  name: "Конспекты",
  url: "https://example.test/курс?q=1#notes",
  is_public: false,
  use_profile_name: false,
  custom_author: "Автор",
  use_profile_avatar: false,
  custom_avatar_url: "",
};
const avatar = "/static/users/26c15f91-1756-4be7-b4b5-4ea6732dbe11.webp";
const prefix = "https://example.test/";
const boundary =
  prefix + "я".repeat(1000) + "a".repeat(2048 - prefix.length - 2000);

it("trims fields and counts Unicode code points and URL bytes", () => {
  const label = "📚".repeat(100);
  expect(
    schema.parse({
      ...base,
      name: " " + label + " ",
      custom_author: label,
      url: " " + boundary + " ",
      custom_avatar_url: boundary,
    }),
  ).toMatchObject({ name: label, url: boundary });
  for (const value of ["", "  ", avatar, "http://localhost:8080/a.webp"]) {
    expect(
      schema.safeParse({ ...base, custom_avatar_url: value }).success,
    ).toBe(true);
  }
});

it.each([
  { name: "  " },
  { name: "📚".repeat(101) },
  { name: "a\0b" },
  { custom_author: " " },
  { custom_author: "я".repeat(101) },
  { custom_author: "a\0b" },
  { url: "mailto:someone@example.test" },
  { url: "https:///notes" },
  { url: "https://example.test/a b" },
  { url: boundary + "a" },
  { url: "https://example.test/?q=%xx" },
  { url: "https://example.test/\0" },
  { custom_avatar_url: boundary + "a" },
  { custom_avatar_url: "data:image/png;base64,abc" },
  { custom_avatar_url: "//example.test/x" },
  { custom_avatar_url: avatar + "/.." },
  { custom_avatar_url: "https://example.test/\0" },
])("rejects invalid project fields (case %#)", (fields) => {
  expect(schema.safeParse({ ...base, ...fields }).success).toBe(false);
});
