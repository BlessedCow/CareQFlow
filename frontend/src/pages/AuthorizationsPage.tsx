import type { SubmitEvent } from "react";
import type { AuthEvent, UpdateAuthEventPayload } from "../api/authEvents";
import { AddAuthorizationForm } from "../components/AddAuthorizationForm";
import {
  AuthTimelineSection,
  type TimelineEventFormState,
} from "../components/AuthTimelineSection";
import { AuthorizationReadOnlyView } from "../components/AuthorizationReadOnlyView";
import { AuthorizationTimelineHistory } from "../components/authorizations/AuthorizationTimelineHistory";
import type { RecordTab } from "../components/authorizations/AuthorizationRecordTabs";
import { DataTable } from "../components/DataTable";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import { AuthorizationReturnActions } from "../components/authorizations/AuthorizationReturnActions";
import {
  getWorkflowFocusResult,
  type WorkflowFocus,
} from "../components/upcomingWorkflow/workflowModels";
import { WorkflowFocusNotice } from "../components/authorizations/WorkflowFocusNotice";
import {
  authorizationWorkspaceLabels,
  type AuthorizationOrigin,
} from "../hooks/useAuthorizationNavigation";
import Filters, {
  type LocFilter,
  type WorkQueueFilter,
} from "../components/Filters";
import type { NewAuthFormState } from "../hooks/useAuthorizationForm";
import type { WorkflowViewMode } from "../hooks/useWorkflowViewMode";
import type { AuthRequest } from "../types/auth";
import { cn } from "../utils/cn";

import type { DateRange } from "../utils/dateRanges";

interface AuthorizationsPageProps {
  darkMode: boolean;
  pdfViewingAllowed?: boolean;
  isLoadingAuths: boolean;
  authsError: string | null;
  dateRange: DateRange;
  setDateRange: (value: DateRange) => void;
  selectedFacility: string;
  setSelectedFacility: (value: string) => void;
  facilities: string[];
  selectedInsurance: string;
  setSelectedInsurance: (value: string) => void;
  insurances: string[];
  selectedWorkQueue: WorkQueueFilter;
  setSelectedWorkQueue: (value: WorkQueueFilter) => void;
  onClearFilters: () => void;
  workflowViewMode: WorkflowViewMode;
  canManageAuthorizations: boolean;
  filteredData: AuthRequest[];
  workflowFocus: WorkflowFocus | null;
  onClearWorkflowFocus: () => void;
  showAddAuthForm: boolean;
  viewingAuth: AuthRequest | null;
  editingAuthId: string | null;
  newAuthForm: NewAuthFormState;
  isCreatingAuth: boolean;
  registeredFacilities: string[];
  registeredInsurances: string[];
  selectedLoc: LocFilter;
  setSelectedLoc: (value: LocFilter) => void;
  registeredWebPortals: string[];
  authEvents: AuthEvent[];
  authEventsError: string | null;
  isLoadingAuthEvents: boolean;
  isSavingAuthEvent: boolean;
  editingAuthEventId: number | null;
  confirmingDeleteAuthEventId: number | null;
  timelineEventForm: TimelineEventFormState;
  deletingAuthId: string | null;
  onShowAddAuthForm: () => void;
  onCancelAuthForm: () => void;
  onCloseViewAuth: () => void;
  detailsReturnPage: AuthorizationOrigin;
  onOpenAuthorizationList: () => void;
  onStartLocChangeAuthorization: () => void;
  onFieldChange: (
    field: keyof NewAuthFormState,
    value: string | boolean
  ) => void;
  onSubmitAuth: (event: SubmitEvent<HTMLFormElement>) => void;
  onViewAuth: (auth: AuthRequest) => void;
  onOpenAssessment?: (auth: AuthRequest) => void;
  initialRecordTab?: RecordTab;
  qualityError?: string | null;
  onRefreshQuality?: () => void;
  onAssessmentRecordsChanged?: () => void;
  onEditAuth: (auth: AuthRequest) => void;
  onManageDenialFollowUp: (auth: AuthRequest) => void;
  onDeleteAuth: (auth: AuthRequest) => void;
  onVoidAuth: (auth: AuthRequest) => void;
  canDeleteAuthorizations: boolean;
  onTimelineEventFieldChange: (
    field: keyof TimelineEventFormState,
    value: string
  ) => void;
  onAddTimelineEvent: () => void;
  onAddTimelineEventAndReturn: () => void;
  onStartEditTimelineEvent: (event: AuthEvent) => void;
  onCancelEditTimelineEvent: () => void;
  onUpdateTimelineEvent: (
    eventId: number,
    payload: UpdateAuthEventPayload
  ) => void;
  onUpdateTimelineEventAndReturn: (
    eventId: number,
    payload: UpdateAuthEventPayload
  ) => void;
  onStartDeleteTimelineEvent: (eventId: number) => void;
  onCancelDeleteTimelineEvent: () => void;
  onConfirmDeleteTimelineEvent: (eventId: number) => void;
  onStartContinuedStay: () => void;
}

export function AuthorizationsPage({
  darkMode,
  pdfViewingAllowed = true,
  isLoadingAuths,
  authsError,
  dateRange,
  setDateRange,
  selectedFacility,
  setSelectedFacility,
  facilities,
  selectedInsurance,
  setSelectedInsurance,
  insurances,
  selectedLoc,
  setSelectedLoc,
  selectedWorkQueue,
  setSelectedWorkQueue,
  onClearFilters,
  canManageAuthorizations,
  filteredData,
  workflowFocus,
  onClearWorkflowFocus,
  showAddAuthForm,
  viewingAuth,
  editingAuthId,
  newAuthForm,
  isCreatingAuth,
  registeredFacilities,
  registeredInsurances,
  registeredWebPortals,
  authEvents,
  authEventsError,
  isLoadingAuthEvents,
  isSavingAuthEvent,
  editingAuthEventId,
  confirmingDeleteAuthEventId,
  timelineEventForm,
  deletingAuthId,
  workflowViewMode,
  onShowAddAuthForm,
  onCancelAuthForm,
  onCloseViewAuth,
  detailsReturnPage,
  onOpenAuthorizationList,
  onStartLocChangeAuthorization,
  onFieldChange,
  onSubmitAuth,
  onViewAuth,
  onOpenAssessment,
  initialRecordTab,
  qualityError,
  onRefreshQuality,
  onAssessmentRecordsChanged,
  onEditAuth,
  onManageDenialFollowUp,
  onDeleteAuth,
  onVoidAuth,
  canDeleteAuthorizations,
  onTimelineEventFieldChange,
  onAddTimelineEvent,
  onAddTimelineEventAndReturn,
  onStartEditTimelineEvent,
  onCancelEditTimelineEvent,
  onUpdateTimelineEvent,
  onUpdateTimelineEventAndReturn,
  onStartDeleteTimelineEvent,
  onCancelDeleteTimelineEvent,
  onConfirmDeleteTimelineEvent,
  onStartContinuedStay,
}: AuthorizationsPageProps) {
  const focusResult = workflowFocus
    ? getWorkflowFocusResult(filteredData, workflowFocus)
    : null;

  const editingAuth = editingAuthId
    ? filteredData.find((auth) => auth.id === editingAuthId) ?? null
    : null;

  return (
    <>
      {isLoadingAuths && <Notice>Loading authorization records...</Notice>}

      {authsError && <Notice tone="danger">{authsError}</Notice>}

      {!showAddAuthForm && !viewingAuth && (
        <Filters
          dateRange={dateRange}
          setDateRange={setDateRange}
          selectedFacility={selectedFacility}
          setSelectedFacility={setSelectedFacility}
          facilities={facilities}
          selectedInsurance={selectedInsurance}
          setSelectedInsurance={setSelectedInsurance}
          insurances={insurances}
          selectedLoc={selectedLoc}
          setSelectedLoc={setSelectedLoc}
          selectedWorkQueue={selectedWorkQueue}
          setSelectedWorkQueue={setSelectedWorkQueue}
          darkMode={darkMode}
          onClearFilters={onClearFilters}
          hasExtraFilters={workflowFocus !== null}
        />
      )}

      {viewingAuth && (
        <p className="text-xs text-[color:var(--cqf-text-secondary)]">
          {authorizationWorkspaceLabels[detailsReturnPage]}{" "}
          <span aria-hidden="true">/</span>{" "}
          <span className="text-[color:var(--cqf-text)]">
            Authorization Details
          </span>
        </p>
      )}

      <div className="flex min-w-0 flex-col rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border)] bg-[var(--cqf-surface)] p-4">
        <div
          data-walkthrough={!showAddAuthForm && !viewingAuth ? "authorization-work-queue" : undefined}
          className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--cqf-border)] pb-3"
        >
          <div>
            <h3 className="text-base font-semibold">
              {showAddAuthForm
                ? editingAuthId
                  ? "Edit Authorization"
                  : newAuthForm.authType === "Concurrent"
                  ? "Add LOC Change"
                  : "Add Authorization"
                : viewingAuth
                ? "Authorization Details"
                : "Authorization Work Queue"}
            </h3>
            <p className="mt-1 text-[13px] text-[color:var(--cqf-text-secondary)]">
              {showAddAuthForm
                ? editingAuthId
                  ? "Update authorization details and timeline events."
                  : newAuthForm.authType === "Concurrent"
                  ? "Create a new authorization record for a level of care change."
                  : "Create a new authorization record."
                : viewingAuth
                ? "Review authorization details and timeline history."
                : "View authorization records by facility and date range."}
            </p>
          </div>

          <div className="flex flex-wrap justify-end gap-2">
            {canManageAuthorizations && showAddAuthForm && editingAuthId && (
              <Button disabled={isSavingAuthEvent} onClick={onStartLocChangeAuthorization}>
                Start LOC Change
              </Button>
            )}

            {viewingAuth ? (
              <AuthorizationReturnActions
                origin={detailsReturnPage}
                onBack={onCloseViewAuth}
                onOpenAuthorizationList={onOpenAuthorizationList}
              />
            ) : (
              (canManageAuthorizations || showAddAuthForm) && (
                <Button
                  variant={showAddAuthForm ? "secondary" : "primary"}
                  data-walkthrough={showAddAuthForm ? "close-authorization-form" : "add-authorization"}
                  onClick={
                    showAddAuthForm ? onCancelAuthForm : onShowAddAuthForm
                  }
                >
                  {showAddAuthForm
                    ? editingAuthId
                      ? "Close Edit"
                      : "Close Form"
                    : "Add Authorization"}
                </Button>
              )
            )}
          </div>
        </div>

        {canManageAuthorizations && showAddAuthForm && (
          <>
            <AddAuthorizationForm
              form={newAuthForm}
              darkMode={darkMode}
              isCreatingAuth={isCreatingAuth || isSavingAuthEvent}
              submitLabel={
                editingAuthId
                  ? "Save Changes"
                  : newAuthForm.authType === "Concurrent"
                  ? "Add LOC Change"
                  : "Add Authorization"
              }
              allowPdfIntake={
                pdfViewingAllowed && !editingAuthId && newAuthForm.authType !== "Concurrent"
              }
              registeredFacilities={registeredFacilities}
              registeredInsurances={registeredInsurances}
              registeredWebPortals={registeredWebPortals}
              onFieldChange={onFieldChange}
              onSubmit={onSubmitAuth}
              onCancel={onCancelAuthForm}
            />

            {!editingAuthId &&
              newAuthForm.authType === "Concurrent" &&
              authEvents.length > 0 && (
                <div className="mt-4 rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border)] bg-[var(--cqf-surface)] p-4">
                  <div className="mb-3">
                    <h4 className="text-sm font-semibold">
                      Previous LOC Timeline
                    </h4>
                    <p className="mt-1 text-xs text-[color:var(--cqf-text-secondary)]">
                      Reference the prior authorization dates while creating
                      this LOC change.
                    </p>
                  </div>

                  <AuthorizationTimelineHistory events={authEvents} />
                </div>
              )}

            {editingAuthId && (
              <div className="mt-4">
                {authEventsError && (
                  <div
                    className={cn(
                      "mb-3 rounded-xl border px-4 py-3 text-sm",
                      darkMode
                        ? "border-red-900/70 bg-red-950/40 text-red-200"
                        : "border-red-200 bg-red-50 text-red-700"
                    )}
                  >
                    {authEventsError}
                  </div>
                )}

                {isLoadingAuthEvents ? (
                  <div
                    className={cn(
                      "rounded-2xl border p-4 text-sm",
                      darkMode
                        ? "border-gray-700 bg-gray-900 text-gray-300"
                        : "border-gray-200 bg-white text-gray-600"
                    )}
                  >
                    Loading authorization timeline...
                  </div>
                ) : (
                  <AuthTimelineSection
                    darkMode={darkMode}
                    events={authEvents}
                    authorizationLoc={editingAuth?.loc}
                    eventForm={timelineEventForm}
                    isSavingEvent={isSavingAuthEvent || isCreatingAuth}
                    editingEventId={editingAuthEventId}
                    confirmingDeleteEventId={confirmingDeleteAuthEventId}
                    onEventFieldChange={onTimelineEventFieldChange}
                    onAddEvent={onAddTimelineEvent}
                    onAddEventAndReturn={onAddTimelineEventAndReturn}
                    onStartEditEvent={onStartEditTimelineEvent}
                    onCancelEditEvent={onCancelEditTimelineEvent}
                    onUpdateEvent={onUpdateTimelineEvent}
                    onUpdateEventAndReturn={onUpdateTimelineEventAndReturn}
                    onStartDeleteEvent={onStartDeleteTimelineEvent}
                    onCancelDeleteEvent={onCancelDeleteTimelineEvent}
                    onConfirmDeleteEvent={onConfirmDeleteTimelineEvent}
                    onStartContinuedStay={onStartContinuedStay}
                    onManageDenialFollowUp={
                      editingAuth
                        ? () => onManageDenialFollowUp(editingAuth)
                        : undefined
                    }
                  />
                )}
              </div>
            )}
          </>
        )}

        {viewingAuth && (
          <div className="mt-4">
            <AuthorizationReadOnlyView
              auth={viewingAuth}
              initialTab={initialRecordTab}
              onAssessmentRecordsChanged={onAssessmentRecordsChanged}
              darkMode={darkMode}
              workflowViewMode={workflowViewMode}
              pdfViewingAllowed={pdfViewingAllowed}
              events={authEvents}
              isLoadingEvents={isLoadingAuthEvents}
              eventsError={authEventsError}
              canEdit={canManageAuthorizations && !viewingAuth.isVoided}
              onEdit={onEditAuth}
              onManageDenialFollowUp={onManageDenialFollowUp}
            />
          </div>
        )}

        <div
          hidden={showAddAuthForm || viewingAuth !== null}
          data-walkthrough="authorization-record-list"
        >
          {qualityError && (
            <Notice tone="warning">
              {qualityError}
              {onRefreshQuality && <Button onClick={onRefreshQuality}>Refresh data quality</Button>}
            </Notice>
          )}
          {workflowFocus && focusResult && (
            <WorkflowFocusNotice
              focus={workflowFocus}
              recordCount={focusResult.records.length}
              itemCount={focusResult.itemCount}
              onClear={onClearWorkflowFocus}
            />
          )}
          <DataTable
            key={
              workflowFocus
                ? `${workflowFocus.tone}:${workflowFocus.reviewDue}:${workflowFocus.lcd}`
                : "all"
            }
            data={focusResult?.records ?? filteredData}
            darkMode={darkMode}
            onView={onViewAuth}
            onAssessment={canManageAuthorizations ? onOpenAssessment : undefined}
            onEdit={canManageAuthorizations ? onEditAuth : undefined}
            onVoid={canManageAuthorizations ? onVoidAuth : undefined}
            onDelete={canDeleteAuthorizations ? onDeleteAuth : undefined}
            deletingId={deletingAuthId}
            workflowViewMode={workflowViewMode}
          />
        </div>
      </div>
    </>
  );
}
