from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from io import BytesIO
from typing import Literal

from pypdf import PageObject, PdfReader
from pypdf.errors import PdfReadError

PDF_FILE_SIGNATURE = b"%PDF-"
DEFAULT_MAX_PDF_SIZE_BYTES = 10 * 1024 * 1024
MINIMUM_USABLE_TEXT_CHARACTERS = 20
MAX_PDF_PAGES = 500
MAX_EXTRACTED_TEXT_CHARACTERS = 1_000_000
MAX_FORM_FIELDS = 4096
MAX_FORM_FIELD_CHARACTERS = 16_384
MAX_IMAGE_RESOURCE_OBJECTS = 256
MAX_IMAGE_RESOURCE_DEPTH = 8
MIN_IMAGE_DIMENSION = 128
MIN_IMAGE_PIXELS = 65_536
PdfOcrStatus = Literal[
    "not_requested",
    "not_needed",
    "completed",
    "limited",
    "unavailable",
    "failed",
    "timed_out",
]


class PdfExtractionError(ValueError):
    pass


class InvalidPdfError(PdfExtractionError):
    pass


class EncryptedPdfError(PdfExtractionError):
    pass


class OversizedPdfError(PdfExtractionError):
    pass


@dataclass(frozen=True)
class PdfFormField:
    name: str
    value: str
    field_type: str
    page_number: int
    rectangle: tuple[float, float, float, float] | None


@dataclass(frozen=True)
class PdfMarkedResponse:
    item: int
    answer: str | None
    page_number: int
    ambiguous: bool = False


@dataclass(frozen=True)
class PdfTextExtractionResult:
    page_count: int
    page_texts: tuple[str, ...]
    combined_text: str
    has_usable_text: bool
    form_fields: tuple[PdfFormField, ...]
    ocr_page_texts: tuple[tuple[int, str], ...] = ()
    ocr_status: PdfOcrStatus = "not_requested"
    image_pages: tuple[int, ...] = ()
    marked_responses: tuple[PdfMarkedResponse, ...] = ()


def _normalize_page_text(text: str | None) -> str:
    if not text:
        return ""

    normalized_lines = [" ".join(line.split()) for line in text.splitlines()]

    return "\n".join(line for line in normalized_lines if line)


def _resolve_pdf_object(value: object) -> object:
    get_object = getattr(value, "get_object", None)

    if callable(get_object):
        return get_object()

    return value


def _large_image_dimensions(width: object, height: object) -> bool:
    width = _resolve_pdf_object(width)
    height = _resolve_pdf_object(height)
    if not isinstance(width, int | float) or not isinstance(height, int | float):
        return False
    return (
        min(width, height) >= MIN_IMAGE_DIMENSION and width * height >= MIN_IMAGE_PIXELS
    )


def _has_raster_image(page: PageObject) -> bool:
    try:
        resources = _resolve_pdf_object(page.get("/Resources"))
        pending = [(resources, 0)]
        seen: set[int] = set()
        inspected = 0
        while pending and inspected < MAX_IMAGE_RESOURCE_OBJECTS:
            resource, depth = pending.pop()
            if not isinstance(resource, Mapping) or id(resource) in seen:
                continue
            seen.add(id(resource))
            objects = _resolve_pdf_object(resource.get("/XObject"))
            if not isinstance(objects, Mapping):
                continue
            for reference in objects.values():
                inspected += 1
                if inspected > MAX_IMAGE_RESOURCE_OBJECTS:
                    break
                obj = _resolve_pdf_object(reference)
                if not isinstance(obj, Mapping):
                    continue
                subtype = obj.get("/Subtype")
                if subtype == "/Image" and _large_image_dimensions(
                    obj.get("/Width"), obj.get("/Height")
                ):
                    return True
                if subtype == "/Form" and depth < MAX_IMAGE_RESOURCE_DEPTH:
                    pending.append(
                        (_resolve_pdf_object(obj.get("/Resources")), depth + 1)
                    )
    except (AttributeError, KeyError, OSError, TypeError, ValueError, PdfReadError):
        return False
    return False


def _is_inline_raster_image(operands: object) -> bool:
    if not isinstance(operands, Mapping):
        return False
    settings = operands.get("settings")
    return isinstance(settings, Mapping) and _large_image_dimensions(
        settings.get("/W", settings.get("/Width")),
        settings.get("/H", settings.get("/Height")),
    )


def _pdf_value_to_text(value: object) -> str:
    if value is None:
        return ""

    resolved_value = _resolve_pdf_object(value)

    if isinstance(resolved_value, bytes):
        return resolved_value.decode(
            "utf-8",
            errors="replace",
        ).strip()

    if isinstance(resolved_value, list | tuple):
        values = [_pdf_value_to_text(item) for item in resolved_value]

        return ", ".join(item for item in values if item)

    text = str(resolved_value).strip()

    if text.startswith("/"):
        return text[1:]

    return text


def _field_property(
    widget: object,
    property_name: str,
) -> object | None:
    current_object: object | None = widget
    visited_object_ids: set[int] = set()

    for _ in range(20):
        if current_object is None:
            return None

        resolved_object = _resolve_pdf_object(current_object)
        object_id = id(resolved_object)

        if object_id in visited_object_ids:
            return None

        visited_object_ids.add(object_id)

        get_value = getattr(resolved_object, "get", None)

        if not callable(get_value):
            return None

        value = get_value(property_name)

        if value is not None:
            return value

        current_object = get_value("/Parent")

    return None


def _rectangle_from_widget(
    widget: object,
) -> tuple[float, float, float, float] | None:
    resolved_widget = _resolve_pdf_object(widget)
    get_value = getattr(resolved_widget, "get", None)

    if not callable(get_value):
        return None

    rectangle = get_value("/Rect")

    if rectangle is None:
        return None

    resolved_rectangle = _resolve_pdf_object(rectangle)

    if (
        not isinstance(resolved_rectangle, (list, tuple))
        or len(resolved_rectangle) != 4
    ):
        return None

    values: list[float] = []
    try:
        for value in resolved_rectangle:
            coordinate = _resolve_pdf_object(value)
            if not isinstance(coordinate, (int, float, str, bytes, bytearray)):
                return None
            values.append(float(coordinate))
    except (TypeError, ValueError, OverflowError):
        return None

    return values[0], values[1], values[2], values[3]


def _extract_form_fields(reader: PdfReader) -> tuple[PdfFormField, ...]:
    extracted_fields: list[PdfFormField] = []
    form_characters = 0
    seen_fields: set[
        tuple[
            str,
            int,
            tuple[float, float, float, float] | None,
        ]
    ] = set()

    for page_number, page in enumerate(reader.pages, start=1):
        try:
            annotations = page.get("/Annots", [])
            resolved_annotations = _resolve_pdf_object(annotations)
        except (AttributeError, KeyError, TypeError, ValueError):
            continue

        if not isinstance(resolved_annotations, (list, tuple)):
            continue

        for annotation_reference in resolved_annotations:
            try:
                widget = _resolve_pdf_object(annotation_reference)
                get_value = getattr(widget, "get", None)

                if not callable(get_value):
                    continue

                subtype = _pdf_value_to_text(get_value("/Subtype"))

                if subtype != "Widget":
                    continue

                name = _pdf_value_to_text(_field_property(widget, "/T"))

                if not name:
                    continue

                value = _pdf_value_to_text(_field_property(widget, "/V"))
                field_type = _pdf_value_to_text(_field_property(widget, "/FT"))
                rectangle = _rectangle_from_widget(widget)
                field_identity = (
                    name,
                    page_number,
                    rectangle,
                )

                if field_identity in seen_fields:
                    continue

                seen_fields.add(field_identity)
                extracted_fields.append(
                    PdfFormField(
                        name=name,
                        value=value,
                        field_type=field_type,
                        page_number=page_number,
                        rectangle=rectangle,
                    )
                )
            except (
                AttributeError,
                KeyError,
                TypeError,
                ValueError,
            ):
                continue

            if len(extracted_fields) > MAX_FORM_FIELDS:
                raise PdfExtractionError("PDF form field limit exceeded.")
            if max(len(name), len(value), len(field_type)) > MAX_FORM_FIELD_CHARACTERS:
                raise PdfExtractionError("PDF form field length limit exceeded.")
            form_characters += len(name) + len(value) + len(field_type)
            if form_characters > MAX_EXTRACTED_TEXT_CHARACTERS:
                raise PdfExtractionError("PDF form text limit exceeded.")

    return tuple(extracted_fields)


def _validate_pdf_bytes(
    pdf_bytes: bytes,
    *,
    max_size_bytes: int,
) -> None:
    if not pdf_bytes:
        raise InvalidPdfError("The uploaded PDF is empty.")

    if len(pdf_bytes) > max_size_bytes:
        raise OversizedPdfError("The uploaded PDF exceeds the allowed file size.")

    if not pdf_bytes.lstrip().startswith(PDF_FILE_SIGNATURE):
        raise InvalidPdfError("The uploaded file is not a valid PDF.")


def extract_pdf_text(
    pdf_bytes: bytes,
    *,
    max_size_bytes: int = DEFAULT_MAX_PDF_SIZE_BYTES,
    detect_images: bool = False,
) -> PdfTextExtractionResult:
    _validate_pdf_bytes(
        pdf_bytes,
        max_size_bytes=max_size_bytes,
    )

    try:
        reader = PdfReader(BytesIO(pdf_bytes))
    except (PdfReadError, OSError, ValueError) as error:
        raise InvalidPdfError("The uploaded PDF could not be read.") from error

    if reader.is_encrypted:
        raise EncryptedPdfError("Encrypted PDFs are not supported.")
    if len(reader.pages) > MAX_PDF_PAGES:
        raise PdfExtractionError("PDF page limit exceeded.")
    form_fields = _extract_form_fields(reader)

    page_texts: list[str] = []
    image_pages: list[int] = []
    extracted_characters = 0

    try:
        for page_number, page in enumerate(reader.pages, start=1):
            inline_image = False

            def detect_inline(
                operator: bytes, operands: object, _cm: object, _tm: object
            ) -> None:
                nonlocal inline_image
                if operator == b"INLINE IMAGE" and _is_inline_raster_image(operands):
                    inline_image = True

            text = (
                page.extract_text(visitor_operand_before=detect_inline)
                if detect_images
                else page.extract_text()
            ) or ""
            extracted_characters += len(text)
            if extracted_characters > MAX_EXTRACTED_TEXT_CHARACTERS:
                raise PdfExtractionError("PDF extracted text limit exceeded.")
            normalized = _normalize_page_text(text)
            page_texts.append(normalized)
            if detect_images and (inline_image or _has_raster_image(page)):
                image_pages.append(page_number)
    except PdfExtractionError:
        raise
    except (PdfReadError, OSError, ValueError, KeyError) as error:
        raise InvalidPdfError(
            "Text could not be extracted from the uploaded PDF."
        ) from error

    combined_text = "\n\n".join(page_text for page_text in page_texts if page_text)

    usable_character_count = sum(
        1 for character in combined_text if character.isalnum()
    )

    return PdfTextExtractionResult(
        page_count=len(reader.pages),
        page_texts=tuple(page_texts),
        combined_text=combined_text,
        has_usable_text=(usable_character_count >= MINIMUM_USABLE_TEXT_CHARACTERS),
        form_fields=form_fields,
        image_pages=tuple(image_pages),
    )
