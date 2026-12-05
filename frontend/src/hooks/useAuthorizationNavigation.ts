import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { AppPage } from "../types/navigation";

export type AuthorizationOrigin =
  | "dashboard"
  | "authorizations"
  | "voided-authorizations"
  | "calendar";

export const authorizationWorkspaceLabels: Record<AuthorizationOrigin, string> =
  {
    dashboard: "Dashboard",
    authorizations: "Authorizations",
    "voided-authorizations": "Voided Authorizations",
    calendar: "Calendar",
  };

export function resolveAuthorizationOrigin(page: AppPage): AuthorizationOrigin {
  switch (page) {
    case "dashboard":
    case "calendar":
    case "voided-authorizations":
    case "authorizations":
      return page;
    default:
      return "authorizations";
  }
}

export function useAuthorizationNavigation() {
  const [activePage, setPage] = useState<AppPage>("dashboard");
  const [detailsReturnPage, setDetailsReturnPage] =
    useState<AuthorizationOrigin>("authorizations");
  const workspaceRef = useRef<HTMLElement>(null);
  const originScroll = useRef(0);
  const [scrollRequest, setScrollRequest] = useState<{ top: number }>({
    top: 0,
  });

  useLayoutEffect(() => {
    if (workspaceRef.current) {
      workspaceRef.current.scrollTop = scrollRequest.top;
    }
  }, [scrollRequest]);

  const setActivePage = useCallback((page: AppPage) => {
    originScroll.current = 0;
    setDetailsReturnPage("authorizations");
    setPage(page);
    setScrollRequest({ top: 0 });
  }, []);

  const openDetails = () => {
    originScroll.current = workspaceRef.current?.scrollTop ?? 0;
    setDetailsReturnPage(resolveAuthorizationOrigin(activePage));
    setPage("authorizations");
    setScrollRequest({ top: 0 });
  };

  const returnFromDetails = (
    destination: AuthorizationOrigin = detailsReturnPage
  ) => {
    const top = destination === detailsReturnPage ? originScroll.current : 0;
    originScroll.current = 0;
    setDetailsReturnPage("authorizations");
    setPage(destination);
    setScrollRequest({ top });
  };

  const shouldMountWorkspace = (
    page: AuthorizationOrigin,
    hasRecord: boolean
  ) =>
    activePage === page ||
    (activePage === "authorizations" &&
      hasRecord &&
      detailsReturnPage === page);

  return {
    activePage,
    detailsReturnPage,
    workspaceRef,
    setActivePage,
    openDetails,
    returnFromDetails,
    shouldMountWorkspace,
  };
}
