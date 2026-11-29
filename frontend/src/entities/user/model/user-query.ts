import { queryOptions } from "@tanstack/react-query";
import { getBrowserSession, getGetCurrentUserQueryKey } from "@/shared/api";

export const currentUserQuery = queryOptions({
  // Keep the current-user cache key used by profile mutations.
  queryKey: getGetCurrentUserQueryKey(),
  queryFn: async () => (await getBrowserSession()).user ?? null,
});
