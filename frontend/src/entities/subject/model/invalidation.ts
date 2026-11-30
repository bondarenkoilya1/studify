import type { QueryClient } from "@tanstack/react-query";
import {
  getGetCalendarQueryKey,
  invalidateGetAttachmentQuota,
  invalidateGetStudyPlan,
  invalidateGetDashboardStatus,
  invalidateGetSubject,
  invalidateGetUserSubjects,
} from "@/shared/api";

export function invalidateSubjectAttachments(
  queryClient: QueryClient,
  id: number,
) {
  return Promise.all([
    invalidateGetSubject(queryClient, id),
    invalidateGetAttachmentQuota(queryClient),
  ]);
}

export function invalidateSubjectData(queryClient: QueryClient, id?: number) {
  const requests = [
    invalidateGetUserSubjects(queryClient),
    invalidateGetDashboardStatus(queryClient),
    invalidateGetStudyPlan(queryClient),
    queryClient.invalidateQueries({ queryKey: getGetCalendarQueryKey() }),
  ];
  if (id !== undefined) {
    requests.push(invalidateGetSubject(queryClient, id));
  }
  return Promise.all(requests);
}
