from __future__ import annotations

import asyncio
from collections.abc import Callable, Coroutine
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.requests import ClientDisconnect
from starlette.types import Message

from authstatus_api.authorizations.quality_alert_management import has_active_quality_alerts
from authstatus_api.errors import (
    request_validation_exception_handler,
    unhandled_exception_handler,
)
from authstatus_api.notes.registered_name_reviews import (
    RegisteredNameReviewList,
    dismiss_registered_name_review,
    has_pending_registered_name_reviews,
    list_registered_name_reviews,
)
from authstatus_api.notes.repository import (
    admin_delete_note,
    create_note,
    delete_note,
    get_note,
    list_note_reminders,
    list_notes,
    list_user_notes,
    update_note,
)
from authstatus_api.notes.schemas import (
    NoteContent,
    NoteDeleteResponse,
    NoteList,
    NoteRecord,
    NoteReminderList,
    NoteUpdate,
)
from authstatus_api.security.csrf import validate_csrf_request
from authstatus_api.security.dependencies import (
    CurrentUserDependency,
    extract_session_token,
    get_current_user,
    require_role,
)
from authstatus_api.security.users import get_user_for_session_token

MAX_NOTE_REQUEST_BYTES = 256 * 1024
NOTE_REQUEST_TIMEOUT_SECONDS = 15
NO_STORE_HEADERS = {
    "Cache-Control": "no-store, private",
    "Pragma": "no-cache",
    "Expires": "0",
}


async def _bounded_request(request: Request) -> Request:
    body = bytearray()
    try:
        async with asyncio.timeout(NOTE_REQUEST_TIMEOUT_SECONDS):
            async for chunk in request.stream():
                if len(body) + len(chunk) > MAX_NOTE_REQUEST_BYTES:
                    raise HTTPException(
                        status_code=413, detail="Note request is too large."
                    )
                body.extend(chunk)
    except TimeoutError as exc:
        raise HTTPException(status_code=408, detail="Note request timed out.") from exc
    except ClientDisconnect as exc:
        raise HTTPException(
            status_code=400, detail="Note request interrupted."
        ) from exc

    payload = bytes(body)
    body.clear()
    sent = False

    async def receive() -> Message:
        nonlocal sent
        if sent:
            return await request.receive()
        sent = True
        return {"type": "http.request", "body": payload, "more_body": False}

    return Request(request.scope, receive=receive)


class PersonalNoteRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()

        async def handle(request: Request) -> Response:
            try:
                if request.method in {"POST", "PATCH"}:
                    request = await _bounded_request(request)
                response = await handler(request)
            except StarletteHTTPException as error:
                error.headers = {**(error.headers or {}), **NO_STORE_HEADERS}
                raise
            except RequestValidationError as error:
                response = await request_validation_exception_handler(request, error)
            except Exception as error:
                response = await unhandled_exception_handler(request, error)
            response.headers.update(NO_STORE_HEADERS)
            return response

        return handle


router = APIRouter(prefix="/api/notes", tags=["notes"], route_class=PersonalNoteRoute)
NoteAdmin = Depends(require_role("Admin"))
NoteWriter = Depends(require_role("Admin", "UR", "Read Only"))
NoteId = Annotated[int, Path(ge=1, le=2**63 - 1)]
UserId = Annotated[int, Path(ge=1, le=2**63 - 1)]


@router.get("", response_model=NoteList)
def list_personal_notes(
    request: Request, current_user: dict = CurrentUserDependency
) -> NoteList:
    return NoteList(notes=list_notes(current_user, request))


@router.get("/reminders", response_model=NoteReminderList)
def list_personal_reminders(
    request: Request, current_user: dict = CurrentUserDependency
) -> NoteReminderList:
    return NoteReminderList(reminders=list_note_reminders(current_user, request))


@router.get("/registered-name-reviews/status")
def read_registered_name_review_status(request: Request) -> dict[str, bool]:
    user = get_user_for_session_token(extract_session_token(request), touch=False)
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required.")
    validate_csrf_request(request)
    current_user = get_current_user(user)
    return {"pending": (
        has_pending_registered_name_reviews(current_user) or has_active_quality_alerts(current_user)
    )}


@router.get("/registered-name-reviews", response_model=RegisteredNameReviewList)
def read_registered_name_reviews(
    request: Request,
    after_id: Annotated[int, Query(ge=0, le=2**63 - 1)] = 0,
    current_user: dict = NoteAdmin,
) -> RegisteredNameReviewList:
    return list_registered_name_reviews(current_user, request, after_id)


@router.delete("/registered-name-reviews/{review_id}", response_model=NoteDeleteResponse)
def delete_registered_name_review(
    review_id: NoteId, request: Request, current_user: dict = NoteAdmin
) -> NoteDeleteResponse:
    dismiss_registered_name_review(current_user, request, review_id)
    return NoteDeleteResponse(deleted=True)


@router.get("/{note_id}", response_model=NoteRecord)
def read_personal_note(
    note_id: NoteId, request: Request, current_user: dict = CurrentUserDependency
) -> NoteRecord:
    return get_note(current_user, request, note_id)


@router.get("/users/{user_id}", response_model=NoteList)
def inspect_user_notes(
    user_id: UserId,
    request: Request,
    current_user: dict = CurrentUserDependency,
) -> NoteList:
    return NoteList(notes=list_user_notes(current_user, request, user_id))


@router.post("", response_model=NoteRecord, status_code=201)
def create_personal_note(
    content: NoteContent, request: Request, current_user: dict = NoteWriter
) -> NoteRecord:
    return create_note(current_user, request, content)


@router.patch("/{note_id}", response_model=NoteRecord)
def update_personal_note(
    note_id: NoteId,
    content: NoteUpdate,
    request: Request,
    current_user: dict = NoteWriter,
) -> NoteRecord:
    return update_note(current_user, request, note_id, content)


@router.delete("/{note_id}", response_model=NoteDeleteResponse)
def delete_personal_note(
    note_id: NoteId,
    request: Request,
    revision: Annotated[int, Query(ge=1, le=2**63 - 1)],
    current_user: dict = NoteWriter,
) -> NoteDeleteResponse:
    delete_note(current_user, request, note_id, revision)
    return NoteDeleteResponse(deleted=True)

@router.delete("/users/{user_id}/{note_id}", response_model=NoteDeleteResponse)
def delete_inspected_note(
    user_id: UserId,
    note_id: NoteId,
    request: Request,
    revision: Annotated[int, Query(ge=1, le=2**63 - 1)],
    current_user: dict = NoteAdmin,
) -> NoteDeleteResponse:
    admin_delete_note(current_user, request, user_id, note_id, revision)
    return NoteDeleteResponse(deleted=True)
