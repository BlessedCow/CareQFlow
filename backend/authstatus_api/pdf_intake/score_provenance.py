from hashlib import sha256
from math import isfinite

from cryptography.fernet import InvalidToken
from pydantic import BaseModel, ConfigDict

from authstatus_api.crypto import get_fernet


class ImportedScore(BaseModel):
    instrument: str
    score: float

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class PreviewProof(ImportedScore):
    user_id: int
    document_digest: str
    purpose: str = "assessment-score"


def issue_score_proof(user_id: int, digest: str, instrument: str, value: str) -> str | None:
    try:
        score = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    if not isfinite(score):
        return None
    proof = PreviewProof(user_id=user_id, document_digest=digest, instrument=instrument, score=score)
    return get_fernet().encrypt(proof.model_dump_json().encode()).decode()


def verify_score_proof(token: str, user_id: int, pdf: bytes) -> ImportedScore:
    try:
        proof = PreviewProof.model_validate_json(get_fernet().decrypt(token.encode(), ttl=3600))
        if (
            proof.purpose != "assessment-score"
            or proof.user_id != user_id
            or proof.document_digest != sha256(pdf).hexdigest()
        ):
            raise ValueError
    except (InvalidToken, ValueError) as exc:
        raise ValueError("Invalid or expired assessment preview. Extract details again.") from exc
    return ImportedScore(instrument=proof.instrument, score=proof.score)
