import { createFileRoute, redirect, Outlet } from "@tanstack/react-router";
import { SessionRefreshError } from "@/shared/api";
import { currentUserQuery } from "@/entities/user";

export const Route = createFileRoute("/_guest")({
  beforeLoad: async function ({ context, location }) {
    const user = await context.queryClient
      .ensureQueryData(currentUserQuery)
      .catch((error: unknown) => {
        // The replacement cookie may have been lost after commit. Allow
        // fresh credentials without treating the old cookie as a session.
        if (
          location.pathname.replace(/\/$/, "") === "/login" &&
          error instanceof SessionRefreshError &&
          error.rotationConflict
        ) {
          return null;
        }
        throw error;
      });

    if (user) {
      throw redirect({
        to: "/",
      });
    }
  },

  component: () => <Outlet />,
});
