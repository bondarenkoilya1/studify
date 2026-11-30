import { createRouter } from "@tanstack/react-router";
import { routeTree } from "@/routeTree.gen";
import { queryClient, type User } from "@/shared/api";
import { currentUserQuery, endSession } from "@/entities/user";
import { onAccountDeleted } from "@/entities/user/model/session";
import {
  clearTaskDraft,
  quickTaskDraftKey,
} from "@/features/task/create-task/model/task-draft";
import { setSessionRequiredHandler } from "@/shared/api/query-client";
import { toast } from "@/shared/ui/sonner";
import { PageError, PageLoader } from "@/shared/ui/page-state";

export const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPendingComponent: PageLoader,
  defaultErrorComponent: PageError,
});

setSessionRequiredHandler(() => {
  if (!queryClient.getQueryData<User | null>(currentUserQuery.queryKey)) return;
  endSession(queryClient);
  toast.info("Сессия завершилась. Войдите снова.", { id: "session-required" });
  void router.navigate({ to: "/login", replace: true });
});

onAccountDeleted((userId) => {
  clearTaskDraft(quickTaskDraftKey(userId));
  const current = queryClient.getQueryData<User | null>(
    currentUserQuery.queryKey,
  );
  if (current?.id !== userId) return;
  endSession(queryClient);
  void router.navigate({ to: "/login", replace: true });
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
