import { useCallback, useRef, useState } from "react";

import {
  createAuthRequest,
  deleteAuthRequest,
  updateAuthRequest,
  type CreateAuthRequestPayload,
} from "../api/authStatus";
import type { AuthRequest } from "../types/auth";
import type { NewAuthFormState } from "./useAuthorizationForm";
import { serializeCareManagerDetails } from "../utils/authorizationContacts";

function buildAuthorizationPayload(
  form: NewAuthFormState
): CreateAuthRequestPayload {
  return {
    client_name: form.clientName,
    member_id: form.memberId,
    auth_number: form.authNumber,
    group_number: form.groupNumber,
    date_of_birth: form.dateOfBirth,
    admission_date: form.admissionDate,
    facility: form.facility,
    loc: form.loc,
    status: form.status,
    auth_start_date: form.startDate,
    auth_end_date: form.endDate,
    programming_days: form.programmingDays,
    review_due_date: form.reviewDueDate,
    requested_days: Number(form.requestedDays) || 0,
    approved_days: Number(form.approvedDays) || 0,
    insurance: form.insurance,
    insurance_plan: form.insurancePlan,
    auth_type: form.authType,
    submission_methods: form.submissionMethod,
    insurance_phone: form.phoneExtension
      ? `${form.phoneNumber} ext. ${form.phoneExtension}`
      : form.phoneNumber,
    insurance_fax: form.faxNumber,
    fax_numbers: form.faxNumbers,
    portal_name: form.webPortal,
    care_manager_enabled: form.hasCareManager,
    care_manager_details: serializeCareManagerDetails(form),
    denial_reason_category: form.denialReasonCategory,
    denial_reason_notes: form.denialReasonNotes,
    denial_prevention_notes: form.denialPreventionNotes,
    denied_days: Number(form.deniedDays) || 0,
    denial_date: form.denialDate,
    denial_level_of_care: form.denialLevelOfCare,
    denial_source: form.denialSource,
    p2p_requested: form.p2pRequested,
    p2p_scheduled_at: form.p2pScheduledAt,
    p2p_deadline: form.p2pDeadline,
    p2p_outcome: form.p2pOutcome,
    p2p_reviewer: form.p2pReviewer,
    p2p_notes: form.p2pNotes,
    appeal_submitted: form.appealSubmitted,
    appeal_deadline: form.appealDeadline,
    appeal_outcome: form.appealOutcome,
    appeal_notes: form.appealNotes,
    retro_requested: form.retroRequested,
    retro_deadline: form.retroDeadline,
    retro_outcome: form.retroOutcome,
    retro_notes: form.retroNotes,
  };
}

interface SaveAuthorizationArgs {
  editingAuthId: string | null;
  form: NewAuthFormState;
}

export function useAuthorizationMutations() {
  const generation = useRef(0);
  const [isCreatingAuth, setIsCreatingAuth] = useState(false);
  const [deletingAuthId, setDeletingAuthId] = useState<string | null>(null);

  const resetAuthorizationMutations = useCallback(() => {
    generation.current += 1;
    setIsCreatingAuth(false);
    setDeletingAuthId(null);
  }, []);

  const saveAuthorization = async ({
    editingAuthId,
    form,
  }: SaveAuthorizationArgs): Promise<AuthRequest> => {
    const requestGeneration = generation.current;
    setIsCreatingAuth(true);

    try {
      const payload = buildAuthorizationPayload(form);

      if (editingAuthId) {
        return await updateAuthRequest(editingAuthId, payload);
      }

      return await createAuthRequest(payload);
    } finally {
      if (requestGeneration === generation.current) setIsCreatingAuth(false);
    }
  };

  const removeAuthorization = async (
    auth: AuthRequest,
    payload: { reason: string; code: string; challenge_token: string }
  ) => {
    const requestGeneration = generation.current;
    setDeletingAuthId(auth.id);

    try {
      await deleteAuthRequest(auth.id, payload);
    } finally {
      if (requestGeneration === generation.current) setDeletingAuthId(null);
    }
  };

  return {
    isCreatingAuth,
    deletingAuthId,
    saveAuthorization,
    removeAuthorization,
    resetAuthorizationMutations,
  };
}
