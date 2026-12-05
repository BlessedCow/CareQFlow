from __future__ import annotations

from datetime import date

from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator

MAX_NOTES_PER_USER = 100
MAX_NOTE_TITLE_LENGTH = 160
MAX_NOTE_BODY_LENGTH = 16_000


class NoteContent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=MAX_NOTE_TITLE_LENGTH)
    body: str = Field(max_length=MAX_NOTE_BODY_LENGTH)
    reminder_date: date | None = None
    pinned: StrictBool = False
    completed: StrictBool = False

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("A note title is required.")
        return value

    @field_validator("reminder_date", mode="before")
    @classmethod
    def validate_reminder_date(cls, value: object) -> object:
        if value is None or type(value) is date:
            return value
        if not isinstance(value, str):
            raise ValueError("Use an ISO calendar date.")
        parsed = date.fromisoformat(value)
        if parsed.isoformat() != value:
            raise ValueError("Use an ISO calendar date.")
        return parsed


class NoteUpdate(NoteContent):
    revision: int = Field(ge=1, le=2**63 - 1, strict=True)


class NoteRecord(NoteContent):
    id: int
    revision: int
    created_at: str
    updated_at: str


class NoteList(BaseModel):
    notes: list[NoteRecord]
    limit: int = MAX_NOTES_PER_USER


class NoteDeleteResponse(BaseModel):
    deleted: bool

class NoteReminder(BaseModel):
    id: int
    title: str
    reminder_date: date


class NoteReminderList(BaseModel):
    reminders: list[NoteReminder]
