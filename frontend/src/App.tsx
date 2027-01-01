import {
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type SubmitEvent,
} from "react";

// API
import {
  fetchAuthRequests,
  voidAuthRequest,
  restoreAuthRequest,
  requestAuthDeleteChallenge,
  updateAuthRequest,
  type UpdateAuthRequestPayload,
} from "./api/authStatus";
import {
  broadcastSessionLogout,
  subscribeToSessionExpiration,
  subscribeToSessionLogout,
} from "./api/client";

// Governance
import { fetchGovernanceStatus, type GovernanceStatus } from "./api/governance";
import { resolveGovernanceAccess } from "./governance/resolveGovernanceAccess";

// Security
import {
  completeWalkthrough,
  fetchCurrentUser,
  logoutUser,
  skipWalkthrough,
  updateWalkthroughStep,
  type AuthSession,
  type CurrentUser,
} from "./api/security";

// Components
import { LoginPage } from "./components/LoginPage";
import { GovernanceAttestationPage } from "./components/GovernanceAttestationPage";
import { RequiredPasswordChangePage } from "./components/RequiredPasswordChangePage";
import { SessionTimeoutManager } from "./components/SessionTimeoutManager";
import { Walkthrough } from "./components/walkthrough/Walkthrough";
import { useWalkthroughReplay } from "./components/walkthrough/useWalkthroughReplay";

// Pages
import type { WorkflowFocus } from "./components/upcomingWorkflow/workflowModels";
import { AuthorizationsPage } from "./pages/AuthorizationsPage";
import { VoidedAuthorizationsPage } from "./pages/VoidedAuthorizationsPage";
import { CalendarRoutePage } from "./pages/CalendarRoutePage";
import { NotesPage } from "./pages/NotesPage";
import type { NoteDraftState } from "./pages/notes/MyNotes";
import { Notice } from "./components/ui/Notice";
import { DenialsPipelinePage } from "./pages/DenialsPipelinePage";

// Hooks
import { useDashboardCardSettings } from "./hooks/useDashboardCardSettings";
import { useRegisteredOptions } from "./hooks/useRegisteredOptions";
import { useSystemAlertStatus } from "./hooks/useSystemAlertStatus";
import { useAuthorizationFilters } from "./hooks/useAuthorizationFilters";
import { useAuthorizationEvents } from "./hooks/useAuthorizationEvents";
import { useAuthorizationForm } from "./hooks/useAuthorizationForm";
import { useAuthorizationSelection } from "./hooks/useAuthorizationSelection";
import { useAuthorizationMutations } from "./hooks/useAuthorizationMutations";
import { useWorkflowViewMode } from "./hooks/useWorkflowViewMode";
import { useSessionTimerPreference } from "./hooks/useSessionTimerPreference";
import { useSessionActivity } from "./hooks/useSessionActivity";
import { useThemePreference } from "./hooks/useThemePreference";

// AppShell
import { AppShell } from "./components/layout/AppShell";
import { WorkspaceLoadBoundary } from "./components/layout/WorkspaceLoadBoundary";

// Types
import type { AppPage } from "./types/navigation";
import { useAuthorizationNavigation } from "./hooks/useAuthorizationNavigation";
import { AuthRequest } from "./types/auth";

const DashboardPage = lazy(() =>
  import("./pages/DashboardPage").then((module) => ({ default: module.DashboardPage }))
);

const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((module) => ({ default: module.SettingsPage }))
);

const AlertsPage = lazy(() =>
  import("./pages/AlertsPage").then((module) => ({ default: module.AlertsPage }))
);

const AdminUsersPage = lazy(() =>
  import("./pages/AdminUsersPage").then((module) => ({ default: module.AdminUsersPage }))
);

const AdminAuditPage = lazy(() =>
  import("./pages/AdminAuditPage").then((module) => ({ default: module.AdminAuditPage }))
);

const AdminSystemPage = lazy(() =>
  import("./pages/AdminSystemPage").then((module) => ({ default: module.AdminSystemPage }))
);

const ClinicalAssessmentsPage = lazy(() => import("./pages/ClinicalAssessmentsPage"));

const DenialInsightsPage = lazy(() =>
  import("./pages/DenialInsightsPage").then((module) => ({ default: module.DenialInsightsPage }))
);

function App() {
  const { darkMode, setDarkMode } = useThemePreference();
  const {
    activePage,
    detailsReturnPage,
    workspaceRef,
    setActivePage,
    openDetails,
    returnFromDetails,
    shouldMountWorkspace,
  } = useAuthorizationNavigation();
  const [selectedDenialFollowUpAuthId, setSelectedDenialFollowUpAuthId] =
    useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const sessionGeneration = useRef(0);
  const followUpMutation = useRef<object | null>(null);
  const followUpHasChanges = useRef(false);
  const notesDraftState = useRef<NoteDraftState>({ dirty: false, busy: false });
  const updateNotesDraftState = useCallback((state: NoteDraftState) => { notesDraftState.current = state; }, []);
  const [initialNoteId, setInitialNoteId] = useState<number | null>(null);
  const [notesClosing, setNotesClosing] = useState(false);
  const generation = sessionGeneration.current;
  const isCurrentSession = () => sessionGeneration.current === generation;
  const [sessionExpiresAt, setSessionExpiresAt] = useState<string | null>(null);
  const [sessionWarningVisible, setSessionWarningVisible] = useState(false);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [governanceStatus, setGovernanceStatus] =
    useState<GovernanceStatus | null>(null);
  const [governanceError, setGovernanceError] = useState<string | null>(null);

  useSessionActivity(currentUser !== null && !sessionWarningVisible);

  const {
    dashboardCardSettings,
    handleToggleDashboardCard,
    handleResetDashboardCards,
  } = useDashboardCardSettings();
  const [authRequests, setAuthRequests] = useState<AuthRequest[]>([]);
  const [initialRecordTab, setInitialRecordTab] = useState<"overview" | "assessments">("overview");
  const [qualityError, setQualityError] = useState<string | null>(null);
  const qualityRefresh = useRef(0);
  const activeAuthRequests = useMemo(
    () => authRequests.filter((record) => !record.isVoided),
    [authRequests]
  );
  const [pendingAction, setPendingAction] = useState<{
    type: "void" | "delete";
    auth: AuthRequest;
  } | null>(null);
  const [actionReason, setActionReason] = useState("");
  const [actionMfaCode, setActionMfaCode] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const {
    reloadRegisteredOptions,
    registeredFacilities,
    registeredInsurances,
    registeredWebPortals,
    newFacilityName,
    setNewFacilityName,
    newInsuranceName,
    setNewInsuranceName,
    newWebPortalName,
    setNewWebPortalName,
    facilityOptions,
    insuranceOptions,
    isLoadingRegisteredOptions,
    registeredOptionsError,
    savingCategory,
    deletingOptionId,
    isProtectedOption,
    handleAddFacility,
    handleRemoveFacility,
    handleAddInsurance,
    handleRemoveInsurance,
    handleAddWebPortal,
    handleRemoveWebPortal,
  } = useRegisteredOptions(
    authRequests,
    Boolean(
      currentUser &&
        !currentUser.must_change_password &&
        governanceStatus?.current
    )
  );

  const governanceAccessState = resolveGovernanceAccess({
    currentUser,
    governanceStatus,
    governanceError,
    isCheckingSession,
  });

  const systemAlertRefreshKey = useMemo(() => ({ activePage, authRequests }), [activePage, authRequests]);
  const systemAlerts = useSystemAlertStatus(
    governanceAccessState === "ready" && currentUser?.role === "Admin" && !sessionWarningVisible && !notesClosing,
    `${generation}:${currentUser?.id ?? ""}`,
    systemAlertRefreshKey
  );

  const { canReplay, isReplaying, startReplay, closeReplay } =
    useWalkthroughReplay(currentUser, governanceAccessState === "ready");

  const { workflowViewMode, setWorkflowViewMode } = useWorkflowViewMode();

  const { showSessionTimer, setShowSessionTimer } = useSessionTimerPreference();

  const {
    dateRange,
    setDateRange,
    selectedFacility,
    setSelectedFacility,
    selectedInsurance,
    setSelectedInsurance,
    selectedLoc,
    setSelectedLoc,
    selectedWorkQueue,
    setSelectedWorkQueue,
    filteredData,
    calendarData,
    comparisonFilteredData,
    comparisonPeriodLabel,
    handleClearFilters,
  } = useAuthorizationFilters({
    authRequests: activeAuthRequests,
    facilityOptions,
    insuranceOptions,
  });

  const [workflowFocus, setWorkflowFocus] = useState<WorkflowFocus | null>(
    null
  );

  const [isLoadingAuths, setIsLoadingAuths] = useState(true);
  const [authsError, setAuthsError] = useState<string | null>(null);
  const {
    isCreatingAuth,
    deletingAuthId,
    saveAuthorization,
    removeAuthorization,
    resetAuthorizationMutations,
  } = useAuthorizationMutations();

  const {
    authEvents,
    isLoadingAuthEvents,
    isSavingAuthEvent,
    authEventsError,
    editingAuthEventId,
    confirmingDeleteAuthEventId,
    timelineEventForm,
    resetTimelineEventForm,
    clearAuthEvents,
    loadAuthEvents,
    handleTimelineEventFieldChange,
    handleAddTimelineEvent,
    handleStartEditTimelineEvent,
    handleCancelEditTimelineEvent,
    handleUpdateTimelineEvent,
    handleStartDeleteTimelineEvent,
    handleCancelDeleteTimelineEvent,
    handleConfirmDeleteTimelineEvent,
    handleStartContinuedStay,
  } = useAuthorizationEvents();

  useEffect(() => {
    let isMounted = true;

    const restoreGeneration = sessionGeneration.current;
    const canRestore = () =>
      isMounted && sessionGeneration.current === restoreGeneration;

    async function restoreSession() {
      try {
        const authSession = await fetchCurrentUser();

        if (canRestore()) {
          setCurrentUser(authSession.user);
          setSessionExpiresAt(authSession.session.expires_at);
        }
      } catch {
        if (canRestore()) {
          setCurrentUser(null);
          setSessionExpiresAt(null);
        }
      } finally {
        if (canRestore()) {
          setIsCheckingSession(false);
        }
      }
    }

    void restoreSession();

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    let isMounted = true;

    if (!currentUser || currentUser.must_change_password) {
      setGovernanceStatus(null);
      setGovernanceError(null);

      return () => {
        isMounted = false;
      };
    }

    async function loadGovernanceStatus() {
      try {
        setGovernanceError(null);

        const status = await fetchGovernanceStatus();

        if (isMounted && isCurrentSession()) {
          setGovernanceStatus(status);
        }
      } catch (error) {
        if (isMounted && isCurrentSession()) {
          setGovernanceStatus(null);
          setGovernanceError(
            error instanceof Error
              ? error.message
              : "Unable to load governance status."
          );
        }
      }
    }

    void loadGovernanceStatus();

    return () => {
      isMounted = false;
    };
  }, [currentUser]);

  useEffect(() => {
    return subscribeToSessionExpiration((expiresAt) => {
      setSessionExpiresAt((currentExpiration) => {
        if (!currentExpiration) {
          return currentExpiration;
        }

        const currentTime = Date.parse(currentExpiration);
        const updatedTime = Date.parse(expiresAt);

        if (Number.isNaN(currentTime) || Number.isNaN(updatedTime)) {
          return currentExpiration;
        }

        return updatedTime > currentTime ? expiresAt : currentExpiration;
      });
    });
  }, []);
  const {
    newAuthForm,
    resetNewAuthForm,
    handleNewAuthFieldChange,
    loadAuthIntoForm,
    loadLocChangeAuthForm,
  } = useAuthorizationForm();

  useEffect(() => {
    let isMounted = true;

    if (
      !currentUser ||
      currentUser.must_change_password ||
      !governanceStatus?.current
    ) {
      setIsLoadingAuths(false);
      setAuthsError(null);

      return () => {
        isMounted = false;
      };
    }

    async function loadAuthRequests() {
      try {
        setIsLoadingAuths(true);
        setAuthsError(null);

        const records = await fetchAuthRequests();

        if (isMounted && isCurrentSession()) {
          setAuthRequests(records);
        }
      } catch (error) {
        if (isMounted && isCurrentSession()) {
          setAuthsError(
            error instanceof Error
              ? error.message
              : "Unable to load authorization records."
          );
        }
      } finally {
        if (isMounted && isCurrentSession()) {
          setIsLoadingAuths(false);
        }
      }
    }

    void loadAuthRequests();

    return () => {
      isMounted = false;
    };
  }, [currentUser, governanceStatus?.current]);

  const {
    showAddAuthForm,
    viewingAuth,
    editingAuthId,
    handleShowAddAuthForm,
    handleCancelAuthForm,
    handleStartViewAuth,
    handleCloseViewAuth,
    handleStartEditAuth,
    handleStartLocChangeAuthorization,
    handleAuthSaved,
    handleAuthDeleted,
    clearAuthorizationSelection,
  } = useAuthorizationSelection({
    resetNewAuthForm,
    loadAuthIntoForm,
    loadLocChangeAuthForm,
    resetTimelineEventForm,
    clearAuthEvents,
    loadAuthEvents,
  });

  const refreshAuthRequests = async (isCurrent: () => boolean = () => true) => {
    if (!isCurrentSession() || !isCurrent()) return;
    qualityRefresh.current += 1;
    const records = await fetchAuthRequests();
    if (!isCurrentSession() || !isCurrent()) return;
    setAuthRequests(records);
    setQualityError(null);

    if (editingAuthId) {
      const updatedAuth = records.find((auth) => auth.id === editingAuthId);

      if (updatedAuth) {
        loadAuthIntoForm(updatedAuth);
      }
    }
  };

  const refreshQualityAlerts = async (replaceRecords = false) => {
    if (!isCurrentSession() || sessionWarningVisible) return;
    const revision = ++qualityRefresh.current;
    try {
      const records = await fetchAuthRequests();
      if (!isCurrentSession() || revision !== qualityRefresh.current) return;
      setAuthRequests((current) => {
        if (replaceRecords) return records;
        const alerts = new Map(records.map((record) => [record.id, record.qualityAlerts]));
        return current.map((record) => alerts.has(record.id)
          ? { ...record, qualityAlerts: alerts.get(record.id) }
          : record);
      });
      setQualityError(null);
    } catch {
      if (isCurrentSession() && revision === qualityRefresh.current) {
        setQualityError("Unable to refresh data quality alerts. Refresh to verify current results.");
      }
    }
  };

  const openAuthorizationAction = (
    type: "void" | "delete",
    auth: AuthRequest
  ) => {
    if (!isCurrentSession() || sessionWarningVisible) return;
    if (type === "delete" && currentUser?.role !== "Admin") return;
    if (
      type === "void" &&
      (auth.isVoided || !["Admin", "UR"].includes(currentUser?.role ?? ""))
    )
      return;
    setPendingAction({ type, auth });
    setActionReason("");
    setActionMfaCode("");
    setActionError(null);
  };

  const handleAuthorizationAction = async (
    event: SubmitEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (
      !isCurrentSession() ||
      sessionWarningVisible ||
      !pendingAction ||
      actionBusy
    )
      return;
    if (pendingAction.type === "delete" && currentUser?.role !== "Admin")
      return;
    if (
      pendingAction.type === "void" &&
      (pendingAction.auth.isVoided ||
        !["Admin", "UR"].includes(currentUser?.role ?? ""))
    )
      return;
    const reason = actionReason.trim();
    if (reason.length < 3 || reason.length > 500) {
      setActionError("Reason must be 3 to 500 characters.");
      return;
    }
    setActionBusy(true);
    setActionError(null);
    try {
      if (pendingAction.type === "void") {
        await voidAuthRequest(pendingAction.auth.id, reason);
      } else {
        if (currentUser?.role !== "Admin")
          throw new Error("Admin access required.");
        if (!/^\d{6}$/.test(actionMfaCode))
          throw new Error("Enter a six-digit MFA code.");
        const challenge = await requestAuthDeleteChallenge(
          pendingAction.auth.id
        );
        if (!isCurrentSession()) return;
        await removeAuthorization(pendingAction.auth, {
          reason,
          code: actionMfaCode,
          challenge_token: challenge.challenge_token,
        });
        if (!isCurrentSession()) return;
        handleAuthDeleted(pendingAction.auth.id, authEvents);
      }
      if (!isCurrentSession()) return;
      await refreshAuthRequests();
      if (!isCurrentSession()) return;
      setPendingAction(null);
      setActionMfaCode("");
      setActionReason("");
    } catch (error) {
      if (!isCurrentSession()) return;
      setActionError(
        error instanceof Error ? error.message : "Authorization action failed."
      );
    } finally {
      if (isCurrentSession()) setActionBusy(false);
    }
  };

  const handleRestoreAuth = async (auth: AuthRequest) => {
    if (
      !isCurrentSession() ||
      sessionWarningVisible ||
      currentUser?.role !== "Admin"
    )
      return;
    setAuthsError(null);
    try {
      await restoreAuthRequest(auth.id);
      if (!isCurrentSession()) return;
      await refreshAuthRequests();
    } catch (error) {
      if (!isCurrentSession()) return;
      setAuthsError(
        error instanceof Error
          ? error.message
          : "Unable to restore authorization."
      );
    }
  };

  const handleOpenAuthDetails = async (auth: AuthRequest, tab: "overview" | "assessments" = "overview") => {
    if (!isCurrentSession() || sessionWarningVisible) return;
    if (activePage === "adminAlerts") {
      if (notesDraftState.current.busy) return;
      if (notesDraftState.current.dirty && !window.confirm("Discard unsaved note changes?")) return;
    }
    setInitialRecordTab(tab);
    openDetails();
    await handleStartViewAuth(auth);
  };

  const handleBackFromAuthDetails = () => {
    handleCloseViewAuth();
    returnFromDetails();
  };

  const handleOpenAuthorizationList = () => {
    handleCloseViewAuth();
    returnFromDetails("authorizations");
  };

  const handleWorkspaceNavigation = (page: AppPage) => {
    if (page === "adminAlerts" && currentUser?.role !== "Admin") return;
    if ((activePage === "notes" || activePage === "adminAlerts") && page !== activePage) {
      if (notesDraftState.current.busy) return;
      if (notesDraftState.current.dirty && !window.confirm("Discard unsaved note changes?")) return;
    }
    if (page === "notes" && activePage !== "notes") setInitialNoteId(null);
    if (activePage === "denials-pipeline" && page !== activePage) {
      if (followUpMutation.current) return;
      if (followUpHasChanges.current && !window.confirm("Discard unsaved follow-up changes?")) return;
    }
    if (viewingAuth) {
      handleCloseViewAuth();
      if (page === detailsReturnPage || page === "authorizations") {
        returnFromDetails(page);
        return;
      }
    } else if (page === activePage) {
      return;
    }

    setActivePage(page);
  };

  const handleWalkthroughPageChange = (page: AppPage) => {
    if (page !== activePage) {
      handleWorkspaceNavigation(page);
    }
  };

  const handleOpenWorkflowFocus = (focus: WorkflowFocus) => {
    if (showAddAuthForm) {
      if (
        !window.confirm(
          "Close the open authorization form and discard unsaved changes?"
        )
      ) {
        return;
      }
      handleCancelAuthForm();
    }
    handleCloseViewAuth();
    setWorkflowFocus(focus);
    setActivePage("authorizations");
  };

  const handleOpenDenialFollowUp = (auth: AuthRequest) => {
    setSelectedDenialFollowUpAuthId(auth.id);
    handleCloseViewAuth();
    setActivePage("denials-pipeline");
  };

  const canWriteAuthorization = (authId?: string | null) =>
    isCurrentSession() &&
    !sessionWarningVisible &&
    followUpMutation.current === null &&
    ["Admin", "UR"].includes(currentUser?.role ?? "") &&
    (authId == null || activeAuthRequests.some((auth) => auth.id === authId));

  const saveFollowUp = async (id: string, payload: UpdateAuthRequestPayload): Promise<AuthRequest> => {
    if (!canWriteAuthorization(id) || isCreatingAuth || isSavingAuthEvent || actionBusy) {
      throw new Error("Follow-up updates are unavailable.");
    }
    const request = {};
    followUpMutation.current = request;
    try {
      const updated = await updateAuthRequest(id, payload);
      if (!isCurrentSession() || updated.id !== id || updated.isVoided) {
        throw new Error("Unexpected authorization response.");
      }
      qualityRefresh.current += 1;
      setAuthRequests((current) => current.map((auth) => auth.id === id && !auth.isVoided ? updated : auth));
      return updated;
    } finally {
      if (followUpMutation.current === request) followUpMutation.current = null;
    }
  };

  const handleCreateAuth = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      !canWriteAuthorization(editingAuthId) ||
      isSavingAuthEvent ||
      isCreatingAuth ||
      newAuthForm.payerReviewRequired
    )
      return;
    setAuthsError(null);

    try {
      const savedAuth = await saveAuthorization({
        editingAuthId,
        form: newAuthForm,
      });

      if (!isCurrentSession()) return;
      qualityRefresh.current += 1;
      setAuthRequests((currentAuths) => {
        if (editingAuthId) {
          return currentAuths.map((auth) =>
            auth.id === savedAuth.id ? savedAuth : auth
          );
        }

        return [savedAuth, ...currentAuths];
      });

      handleAuthSaved();
    } catch (error) {
      if (!isCurrentSession()) return;
      const message =
        error instanceof Error
          ? error.message
          : "Unable to save authorization.";
      setAuthsError(message);
    }
  };

  const handleLogin = (authSession: AuthSession) => {
    sessionGeneration.current += 1;
    setCurrentUser(authSession.user);
    setNotesClosing(false);
    setInitialNoteId(null);
    setSessionExpiresAt(authSession.session.expires_at);
    setSessionWarningVisible(false);
    setGovernanceStatus(null);
    setGovernanceError(null);
    setActivePage("dashboard");
  };

  const clearAuthenticatedState = useCallback(() => {
    sessionGeneration.current += 1;
    followUpMutation.current = null;
    followUpHasChanges.current = false;
    notesDraftState.current = { dirty: false, busy: false };
    setInitialNoteId(null);
    setNotesClosing(false);
    setIsCheckingSession(false);
    setPendingAction(null);
    setActionReason("");
    setActionMfaCode("");
    setActionBusy(false);
    setActionError(null);
    resetAuthorizationMutations();
    setAuthsError(null);
    setCurrentUser(null);
    setSessionExpiresAt(null);
    setSessionWarningVisible(false);
    setGovernanceStatus(null);
    setGovernanceError(null);
    qualityRefresh.current += 1;
    setQualityError(null);
    setInitialRecordTab("overview");
    setAuthRequests([]);
    setWorkflowFocus(null);
    setSelectedDenialFollowUpAuthId(null);
    clearAuthorizationSelection();
    setActivePage("dashboard");
  }, [clearAuthorizationSelection, resetAuthorizationMutations, setActivePage]);

  useEffect(() => {
    return subscribeToSessionLogout(() => {
      clearAuthenticatedState();
    });
  }, [clearAuthenticatedState]);

  const handleRequiredPasswordChanged = async () => {
    try {
      await logoutUser();
    } finally {
      if (isCurrentSession()) {
        broadcastSessionLogout();
        clearAuthenticatedState();
      }
    }
  };

  const handleLogout = async () => {
    setNotesClosing(true);
    try {
      await logoutUser();
    } finally {
      if (isCurrentSession()) {
        broadcastSessionLogout();
        clearAuthenticatedState();
      }
    }
  };

  const handleSessionExpired = useCallback(() => {
    if (sessionGeneration.current === generation) clearAuthenticatedState();
  }, [clearAuthenticatedState, generation]);

  const handleSessionRenewed = useCallback(
    (expiresAt: string) => {
      if (sessionGeneration.current === generation)
        setSessionExpiresAt(expiresAt);
    },
    [generation]
  );

  const handleSessionWarningChange = useCallback(
    (visible: boolean) => {
      if (sessionGeneration.current === generation)
        setSessionWarningVisible(visible);
    },
    [generation]
  );

  const handleMfaEnabledChange = useCallback((enabled: boolean) => {
    setCurrentUser((currentValue) =>
      currentValue
        ? {
            ...currentValue,
            mfa_enabled: enabled,
          }
        : currentValue
    );
  }, []);

  const handleWalkthroughStepChange = useCallback(async (stepId: string) => {
    const result = await updateWalkthroughStep(stepId);

    setCurrentUser((currentValue) =>
      currentValue
        ? {
            ...currentValue,
            walkthrough_status: result.walkthrough_status,
            walkthrough_step: result.walkthrough_step,
          }
        : currentValue
    );
  }, []);

  const handleWalkthroughComplete = useCallback(async () => {
    const result = await completeWalkthrough();

    setCurrentUser((currentValue) =>
      currentValue
        ? {
            ...currentValue,
            walkthrough_status: result.walkthrough_status,
            walkthrough_step: result.walkthrough_step,
          }
        : currentValue
    );
  }, []);

  const handleWalkthroughSkip = useCallback(async () => {
    const result = await skipWalkthrough();

    setCurrentUser((currentValue) =>
      currentValue
        ? {
            ...currentValue,
            walkthrough_status: result.walkthrough_status,
            walkthrough_step: result.walkthrough_step,
          }
        : currentValue
    );
  }, []);

  if (governanceAccessState === "loading") {
    return (
      <div
        className={
          darkMode ? "min-h-screen bg-gray-950" : "min-h-screen bg-gray-50"
        }
      />
    );
  }

  if (governanceAccessState === "unauthenticated") {
    return <LoginPage darkMode={darkMode} onLogin={handleLogin} />;
  }

  if (governanceAccessState === "password_change_required" && currentUser) {
    return (
      <RequiredPasswordChangePage
        darkMode={darkMode}
        username={currentUser.username}
        onPasswordChanged={handleRequiredPasswordChanged}
        onLogout={handleLogout}
      />
    );
  }

  if (governanceAccessState === "error") {
    return (
      <main
        className={
          darkMode
            ? "flex min-h-screen items-center justify-center bg-gray-950 px-4 text-gray-100"
            : "flex min-h-screen items-center justify-center bg-gray-50 px-4 text-gray-900"
        }
      >
        <div className="w-full max-w-lg text-center">
          <h1 className="mb-2 text-xl font-semibold">
            Unable to load governance status
          </h1>

          <p className="mb-6 text-sm opacity-75">
            {governanceError ?? "Unable to load governance status."}
          </p>

          <button
            type="button"
            onClick={() => void handleLogout()}
            className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-700"
          >
            Sign out
          </button>
        </div>
      </main>
    );
  }

  if (
    governanceAccessState === "attestation_required" &&
    governanceStatus &&
    currentUser
  ) {
    return (
      <>
        <GovernanceAttestationPage
          darkMode={darkMode}
          username={currentUser.username}
          requiredVersion={governanceStatus.required_version}
          canAccept={currentUser.role === "Admin"}
          onAccepted={(attestation) => {
            setGovernanceStatus({
              required_version: governanceStatus.required_version,
              required_document_revision:
                governanceStatus.required_document_revision,
              current: true,
              attestation,
            });
          }}
          onLogout={handleLogout}
        />

        {sessionExpiresAt && (
          <SessionTimeoutManager
            darkMode={darkMode}
            expiresAt={sessionExpiresAt}
            showTimer={showSessionTimer}
            onSessionRenewed={handleSessionRenewed}
            onSessionExpired={handleSessionExpired}
            onWarningVisibilityChange={handleSessionWarningChange}
            onLogout={() => {
              void handleLogout();
            }}
          />
        )}
      </>
    );
  }

  const handlePasswordChanged = async () => {
    try {
      await logoutUser();
    } finally {
      if (isCurrentSession()) {
        broadcastSessionLogout();
        clearAuthenticatedState();
      }
    }
  };

  if (governanceAccessState !== "ready" || !currentUser) {
    return null;
  }

  const canManageAuthorizations =
    currentUser.role === "Admin" || currentUser.role === "UR";

  const canManageUsers = currentUser.role === "Admin";

  return (
    <>
      <AppShell
        activePage={activePage}
        darkMode={darkMode}
        currentUser={currentUser}
        canManageUsers={canManageUsers}
        hasSystemAlerts={systemAlerts.pending}
        walkthroughActive={currentUser.walkthrough_status === "pending" || isReplaying}
        onPageChange={handleWorkspaceNavigation}
        workspaceRef={workspaceRef}
        onToggleDarkMode={() => setDarkMode((currentValue) => !currentValue)}
        onReplayWalkthrough={
          canReplay && !isReplaying ? startReplay : undefined
        }
        onLogout={handleLogout}
        sessionControl={
          sessionExpiresAt ? (
            <SessionTimeoutManager
              darkMode={darkMode}
              expiresAt={sessionExpiresAt}
              showTimer={showSessionTimer}
              placement="header"
              onSessionRenewed={handleSessionRenewed}
              onSessionExpired={handleSessionExpired}
              onWarningVisibilityChange={handleSessionWarningChange}
              onLogout={() => {
                void handleLogout();
              }}
            />
          ) : null
        }
      >
        {shouldMountWorkspace("dashboard", viewingAuth !== null) && (
          <div hidden={activePage !== "dashboard"} className="space-y-4">
            <WorkspaceLoadBoundary>
              <DashboardPage
                darkMode={darkMode}
                workflowViewMode={workflowViewMode}
                isLoadingAuths={isLoadingAuths}
                authsError={authsError}
                dateRange={dateRange}
                setDateRange={setDateRange}
                selectedFacility={selectedFacility}
                setSelectedFacility={setSelectedFacility}
                facilities={facilityOptions}
                selectedInsurance={selectedInsurance}
                setSelectedInsurance={setSelectedInsurance}
                insurances={insuranceOptions}
                selectedLoc={selectedLoc}
                setSelectedLoc={setSelectedLoc}
                selectedWorkQueue={selectedWorkQueue}
                setSelectedWorkQueue={setSelectedWorkQueue}
                onClearFilters={handleClearFilters}
                dashboardCardSettings={dashboardCardSettings}
                filteredData={filteredData}
                comparisonFilteredData={comparisonFilteredData}
                comparisonPeriodLabel={comparisonPeriodLabel}
                onViewAuth={handleOpenAuthDetails}
                onOpenWorkflowFocus={handleOpenWorkflowFocus}
              />
            </WorkspaceLoadBoundary>
          </div>
        )}

        {shouldMountWorkspace("calendar", viewingAuth !== null) && (
          <div hidden={activePage !== "calendar"} className="space-y-4">
            <CalendarRoutePage
              key={`${generation}:${currentUser.id}:${currentUser.role}`}
              notesEnabled={activePage === "calendar" && !sessionWarningVisible && !notesClosing}
              darkMode={darkMode}
              isLoadingAuths={isLoadingAuths}
              authsError={authsError}
              selectedFacility={selectedFacility}
              setSelectedFacility={setSelectedFacility}
              facilities={facilityOptions}
              selectedInsurance={selectedInsurance}
              setSelectedInsurance={setSelectedInsurance}
              insurances={insuranceOptions}
              selectedLoc={selectedLoc}
              setSelectedLoc={setSelectedLoc}
              selectedWorkQueue={selectedWorkQueue}
              setSelectedWorkQueue={setSelectedWorkQueue}
              filteredData={calendarData}
              onSelectAuth={handleOpenAuthDetails}
            />
          </div>
        )}

        {activePage === "authorizations" && (
          <AuthorizationsPage
            darkMode={darkMode}
            pdfViewingAllowed={!sessionWarningVisible}
            isLoadingAuths={isLoadingAuths}
            authsError={authsError}
            dateRange={dateRange}
            setDateRange={setDateRange}
            selectedFacility={selectedFacility}
            setSelectedFacility={setSelectedFacility}
            facilities={facilityOptions}
            selectedInsurance={selectedInsurance}
            setSelectedInsurance={setSelectedInsurance}
            insurances={insuranceOptions}
            selectedLoc={selectedLoc}
            setSelectedLoc={setSelectedLoc}
            selectedWorkQueue={selectedWorkQueue}
            setSelectedWorkQueue={setSelectedWorkQueue}
            onClearFilters={() => {
              handleClearFilters();
              setWorkflowFocus(null);
            }}
            filteredData={filteredData}
            workflowFocus={workflowFocus}
            onClearWorkflowFocus={() => setWorkflowFocus(null)}
            showAddAuthForm={showAddAuthForm}
            viewingAuth={viewingAuth}
            initialRecordTab={initialRecordTab}
            qualityError={qualityError}
            onRefreshQuality={() => void refreshQualityAlerts(true)}
            onAssessmentRecordsChanged={() => void refreshQualityAlerts()}
            editingAuthId={editingAuthId}
            newAuthForm={newAuthForm}
            isCreatingAuth={isCreatingAuth}
            registeredFacilities={registeredFacilities}
            registeredInsurances={registeredInsurances}
            registeredWebPortals={registeredWebPortals}
            authEvents={authEvents}
            workflowViewMode={workflowViewMode}
            canManageAuthorizations={canManageAuthorizations}
            authEventsError={authEventsError}
            isLoadingAuthEvents={isLoadingAuthEvents}
            isSavingAuthEvent={isSavingAuthEvent}
            editingAuthEventId={editingAuthEventId}
            confirmingDeleteAuthEventId={confirmingDeleteAuthEventId}
            timelineEventForm={timelineEventForm}
            deletingAuthId={deletingAuthId}
            onShowAddAuthForm={() => {
              if (canWriteAuthorization()) handleShowAddAuthForm();
            }}
            onCancelAuthForm={handleCancelAuthForm}
            onCloseViewAuth={handleBackFromAuthDetails}
            detailsReturnPage={detailsReturnPage}
            onOpenAuthorizationList={handleOpenAuthorizationList}
            onStartLocChangeAuthorization={() => {
              if (editingAuthId && canWriteAuthorization(editingAuthId)) {
                handleStartLocChangeAuthorization();
              }
            }}
            onFieldChange={handleNewAuthFieldChange}
            onSubmitAuth={handleCreateAuth}
            onViewAuth={handleOpenAuthDetails}
            onOpenAssessment={(auth) => void handleOpenAuthDetails(auth, "assessments")}
            onEditAuth={(auth) => {
              if (!auth.isVoided && canWriteAuthorization(auth.id)) {
                void handleStartEditAuth(auth);
              }
            }}
            onManageDenialFollowUp={handleOpenDenialFollowUp}
            onDeleteAuth={(auth) => openAuthorizationAction("delete", auth)}
            onVoidAuth={(auth) => openAuthorizationAction("void", auth)}
            canDeleteAuthorizations={canManageUsers}
            onTimelineEventFieldChange={handleTimelineEventFieldChange}
            onAddTimelineEvent={async () => {
              if (!editingAuthId || !canWriteAuthorization(editingAuthId)) {
                return;
              }

              await handleAddTimelineEvent(editingAuthId, refreshAuthRequests);
            }}
            onAddTimelineEventAndReturn={async () => {
              if (!editingAuthId || !canWriteAuthorization(editingAuthId)) {
                return;
              }

              await handleAddTimelineEvent(editingAuthId, async (isCurrent) => {
                await refreshAuthRequests(isCurrent);
                if (isCurrentSession() && isCurrent()) handleCancelAuthForm();
              });
            }}
            onStartEditTimelineEvent={handleStartEditTimelineEvent}
            onCancelEditTimelineEvent={handleCancelEditTimelineEvent}
            onUpdateTimelineEvent={async (eventId, payload) => {
              if (!editingAuthId || !canWriteAuthorization(editingAuthId)) {
                return;
              }

              await handleUpdateTimelineEvent(
                editingAuthId,
                eventId,
                payload,
                refreshAuthRequests
              );
            }}
            onUpdateTimelineEventAndReturn={async (eventId, payload) => {
              if (!editingAuthId || !canWriteAuthorization(editingAuthId)) {
                return;
              }

              await handleUpdateTimelineEvent(
                editingAuthId,
                eventId,
                payload,
                async (isCurrent) => {
                  await refreshAuthRequests(isCurrent);
                  if (isCurrentSession() && isCurrent()) handleCancelAuthForm();
                }
              );
            }}
            onStartDeleteTimelineEvent={handleStartDeleteTimelineEvent}
            onCancelDeleteTimelineEvent={handleCancelDeleteTimelineEvent}
            onConfirmDeleteTimelineEvent={async (eventId) => {
              if (!editingAuthId || !canWriteAuthorization(editingAuthId)) {
                return;
              }

              await handleConfirmDeleteTimelineEvent(
                editingAuthId,
                eventId,
                refreshAuthRequests
              );
            }}
            onStartContinuedStay={() =>
              handleStartContinuedStay({
                programmingDays: newAuthForm.programmingDays,
                authEndDate: newAuthForm.endDate,
                requestedDays: newAuthForm.requestedDays,
                approvedDays: newAuthForm.approvedDays,
              })
            }
          />
        )}

        {activePage === "clinical-assessments" && !sessionWarningVisible && (
          <WorkspaceLoadBoundary>
            <ClinicalAssessmentsPage
              data={activeAuthRequests}
              loading={isLoadingAuths}
              error={authsError}
            />
          </WorkspaceLoadBoundary>
        )}

        {activePage === "denials-pipeline" && (
          <DenialsPipelinePage
            data={activeAuthRequests}
            darkMode={darkMode}
            selectedAuthId={selectedDenialFollowUpAuthId}
            canManageAuthorizations={canManageAuthorizations && !sessionWarningVisible}
            onSelectAuth={(auth) => {
              setSelectedDenialFollowUpAuthId(auth.id);
            }}
            onClearSelectedAuth={() => {
              setSelectedDenialFollowUpAuthId(null);
            }}
            saveFollowUp={saveFollowUp}
            onDraftStateChange={(dirty) => { followUpHasChanges.current = dirty; }}
          />
        )}

        {activePage === "notes" && (
          sessionWarningVisible || notesClosing
            ? <Notice tone="warning">Notes are hidden while the session is closing or awaiting renewal. Unsaved drafts were cleared. A save already sent may have completed; reload to verify.</Notice>
            : <NotesPage key={`${generation}:${currentUser.id}:${currentUser.role}`} user={currentUser}
                initialNoteId={initialNoteId} onDraftStateChange={updateNotesDraftState} />
        )}

        {activePage === "adminAlerts" && canManageUsers && (
          sessionWarningVisible || notesClosing
            ? <Notice tone="warning">Alerts are hidden while the session is closing or awaiting renewal. Reload to verify any action already submitted.</Notice>
            : <WorkspaceLoadBoundary>
                <AlertsPage
                  key={`${generation}:${currentUser.id}:${currentUser.role}`}
                  user={currentUser}
                  registeredInsurances={registeredInsurances}
                  hasSystemAlerts={systemAlerts.pending}
                  authorizations={activeAuthRequests}
                  onOpenAuthorization={(auth, assessment) => void handleOpenAuthDetails(auth, assessment ? "assessments" : "overview")}
                  onRefreshQuality={() => void refreshQualityAlerts(true)}
                  qualityError={qualityError ?? authsError}
                  onDraftStateChange={updateNotesDraftState}
                  onAlertsChanged={systemAlerts.refresh}
                  onRegisteredOptionsChanged={reloadRegisteredOptions}
                />
              </WorkspaceLoadBoundary>
        )}

        {activePage === "denial-insights" && canManageAuthorizations && (
          <WorkspaceLoadBoundary>
            <DenialInsightsPage
              darkMode={darkMode}
              canShowEvidenceCalculation={currentUser.role === "Admin"}
            />
          </WorkspaceLoadBoundary>
        )}

        {shouldMountWorkspace(
          "voided-authorizations",
          viewingAuth !== null
        ) && (
          <div hidden={activePage !== "voided-authorizations"}>
            <VoidedAuthorizationsPage
              records={authRequests}
              darkMode={darkMode}
              isAdmin={canManageUsers}
              onView={handleOpenAuthDetails}
              onRestore={(auth) => {
                void handleRestoreAuth(auth);
              }}
              onDelete={(auth) => openAuthorizationAction("delete", auth)}
            />
          </div>
        )}
        {activePage === "settings" && (
          <WorkspaceLoadBoundary>
            <SettingsPage
              darkMode={darkMode}
              currentUser={currentUser}
              onMfaEnabledChange={handleMfaEnabledChange}
              showSessionTimer={showSessionTimer}
              onShowSessionTimerChange={setShowSessionTimer}
              newFacilityName={newFacilityName}
              setNewFacilityName={setNewFacilityName}
              registeredFacilities={registeredFacilities}
              onAddFacility={handleAddFacility}
              onRemoveFacility={handleRemoveFacility}
              newInsuranceName={newInsuranceName}
              setNewInsuranceName={setNewInsuranceName}
              registeredInsurances={registeredInsurances}
              onAddInsurance={handleAddInsurance}
              onRemoveInsurance={handleRemoveInsurance}
              newWebPortalName={newWebPortalName}
              setNewWebPortalName={setNewWebPortalName}
              registeredWebPortals={registeredWebPortals}
              onAddWebPortal={handleAddWebPortal}
              onRemoveWebPortal={handleRemoveWebPortal}
              dashboardCardSettings={dashboardCardSettings}
              onToggleDashboardCard={handleToggleDashboardCard}
              onResetDashboardCards={handleResetDashboardCards}
              workflowViewMode={workflowViewMode}
              onWorkflowViewModeChange={setWorkflowViewMode}
              onPasswordChanged={handlePasswordChanged}
              isLoadingRegisteredOptions={isLoadingRegisteredOptions}
              registeredOptionsError={registeredOptionsError}
              savingCategory={savingCategory}
              deletingOptionId={deletingOptionId}
              isProtectedOption={isProtectedOption}
              canManageRegisteredOptions={canManageUsers}
            />
          </WorkspaceLoadBoundary>
        )}

        {activePage === "adminUsers" && canManageUsers && (
          <WorkspaceLoadBoundary>
            <AdminUsersPage darkMode={darkMode} currentUser={currentUser} />
          </WorkspaceLoadBoundary>
        )}

        {activePage === "adminAudit" && canManageUsers && (
          <WorkspaceLoadBoundary>
            <AdminAuditPage darkMode={darkMode} />
          </WorkspaceLoadBoundary>
        )}

        {activePage === "adminSystem" && canManageUsers && (
          <WorkspaceLoadBoundary>
            <AdminSystemPage darkMode={darkMode} />
          </WorkspaceLoadBoundary>
        )}
      </AppShell>

      {pendingAction && (
        <div
          role="presentation"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <form
            onSubmit={(event) => {
              void handleAuthorizationAction(event);
            }}
            role="dialog"
            aria-modal="true"
            aria-label={`${pendingAction.type} authorization`}
            className={`w-full max-w-md space-y-4 rounded-lg border p-6 shadow-xl ${
              darkMode
                ? "border-gray-700 bg-gray-900 text-white"
                : "border-gray-200 bg-white text-gray-900"
            }`}
          >
            <h2 className="text-xl font-semibold">
              {pendingAction.type === "void"
                ? "Void authorization"
                : "Permanently delete authorization"}
            </h2>
            <p className="text-sm">
              {pendingAction.auth.patientId} · {pendingAction.auth.facility}
            </p>
            {pendingAction.type === "delete" && (
              <p className="text-sm text-red-500">
                This permanently removes the record and its related data. This
                action cannot be undone.
              </p>
            )}
            <label className="block space-y-1 text-sm">
              Reason
              <textarea
                required
                minLength={3}
                maxLength={500}
                value={actionReason}
                disabled={actionBusy}
                onChange={(event) => setActionReason(event.target.value)}
                className="w-full rounded border border-gray-400 bg-transparent p-2"
                rows={3}
              />
            </label>
            {pendingAction.type === "delete" && (
              <label className="block space-y-1 text-sm">
                Six-digit authenticator code
                <input
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={actionMfaCode}
                  disabled={actionBusy}
                  onChange={(event) => setActionMfaCode(event.target.value)}
                  className="w-full rounded border border-gray-400 bg-transparent p-2"
                />
              </label>
            )}
            {actionError && (
              <p role="alert" className="text-sm text-red-500">
                {actionError}
              </p>
            )}
            <div className="flex justify-end gap-3">
              <button
                type="button"
                disabled={actionBusy}
                className="rounded border px-4 py-2"
                onClick={() => {
                  setPendingAction(null);
                  setActionReason("");
                  setActionMfaCode("");
                  setActionError(null);
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={actionBusy}
                className="rounded bg-red-700 px-4 py-2 text-white disabled:opacity-50"
              >
                {actionBusy
                  ? "Working..."
                  : pendingAction.type === "void"
                  ? "Confirm void"
                  : "Verify MFA and delete"}
              </button>
            </div>
          </form>
        </div>
      )}

      {currentUser.walkthrough_status === "pending" && (
        <Walkthrough
          darkMode={darkMode}
          role={currentUser.role}
          activePage={activePage}
          initialStepId={currentUser.walkthrough_step}
          onPageChange={handleWalkthroughPageChange}
          onStepChange={handleWalkthroughStepChange}
          onComplete={handleWalkthroughComplete}
          onSkip={handleWalkthroughSkip}
        />
      )}

      {isReplaying && (
        <Walkthrough
          isReplay
          darkMode={darkMode}
          role={currentUser.role}
          activePage={activePage}
          onPageChange={handleWalkthroughPageChange}
          onComplete={closeReplay}
          onSkip={closeReplay}
        />
      )}
    </>
  );
}

export default App;
