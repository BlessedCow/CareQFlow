from __future__ import annotations

import hashlib
import math
from collections.abc import Callable
from contextlib import closing
from pathlib import Path
from typing import TYPE_CHECKING, Protocol, cast

from authstatus_api.pdf_intake.extractor import (
    DEFAULT_MAX_PDF_SIZE_BYTES,
    MAX_PDF_PAGES,
    PdfExtractionError,
    _normalize_page_text,
    _validate_pdf_bytes,
)

if TYPE_CHECKING:
    from pypdfium2 import PdfBitmap


class _PdfPageRenderer(Protocol):
    def __call__(
        self,
        *,
        scale: float,
        grayscale: bool,
        limit_image_cache: bool,
    ) -> PdfBitmap: ...


DEFAULT_OCR_TESSDATA_PATH = Path(__file__).resolve().parent / "tessdata"
OCR_LANGUAGE_DATA_SHA256 = "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2"
OCR_DPI = 200
MAX_OCR_PAGES = 4
MAX_OCR_PAGE_PIXELS = 5_000_000
MAX_OCR_PAGE_DIMENSION = 4096
MAX_OCR_TEXT_CHARACTERS = 40_000


class PdfOcrUnavailableError(PdfExtractionError):
    pass


class PdfOcrError(PdfExtractionError):
    pass


def recognize_pdf_pages(
    pdf_bytes: bytes,
    page_numbers: tuple[int, ...],
    *,
    tessdata_path: Path,
) -> dict[int, str]:
    if not page_numbers:
        return {}

    _validate_pdf_bytes(pdf_bytes, max_size_bytes=DEFAULT_MAX_PDF_SIZE_BYTES)
    if (
        len(page_numbers) > MAX_OCR_PAGES
        or len(set(page_numbers)) != len(page_numbers)
        or any(not 1 <= number <= MAX_PDF_PAGES for number in page_numbers)
    ):
        raise PdfOcrError("Invalid OCR page selection.")
    if not (tessdata_path / "eng.traineddata").is_file():
        raise PdfOcrUnavailableError("Local OCR language data is unavailable.")

    try:
        from pypdfium2 import PdfDocument
        from tesserocr import OEM, PSM, PyTessBaseAPI
    except (ImportError, OSError):
        raise PdfOcrUnavailableError("Local OCR dependencies are unavailable.") from None

    scale = OCR_DPI / 72
    texts: dict[int, str] = {}
    character_count = 0
    try:
        with closing(PdfDocument(pdf_bytes)) as document:
            if len(document) > MAX_PDF_PAGES or max(page_numbers) > len(document):
                raise PdfOcrError("Invalid OCR page selection.")
            with PyTessBaseAPI(
                path=str(tessdata_path),
                lang="eng",
                oem=OEM.LSTM_ONLY,
                psm=PSM.AUTO,
            ) as api:
                for page_number in page_numbers:
                    with closing(document[page_number - 1]) as page:
                        width, height = (math.ceil(value * scale) for value in page.get_size())
                        if (
                            min(width, height) < 1
                            or max(width, height) > MAX_OCR_PAGE_DIMENSION
                            or width * height > MAX_OCR_PAGE_PIXELS
                        ):
                            raise PdfOcrError("OCR page dimensions exceed the allowed limit.")
                        render_page = cast(_PdfPageRenderer, page.render)
                        with closing(
                            render_page(scale=scale, grayscale=True, limit_image_cache=True)
                        ) as bitmap:
                            pixels = bytes(bitmap.buffer)
                            set_image_bytes = cast(
                                Callable[[bytes, int, int, int, int], None],
                                api.SetImageBytes,
                            )
                            set_image_bytes(pixels, bitmap.width, bitmap.height, 1, bitmap.stride)
                            api.SetSourceResolution(OCR_DPI)
                            text = api.GetUTF8Text()
                            api.Clear()
                        character_count += len(text)
                        if character_count > MAX_OCR_TEXT_CHARACTERS:
                            raise PdfOcrError("OCR text limit exceeded.")
                        texts[page_number] = _normalize_page_text(text)
    except PdfOcrError:
        raise
    except Exception:
        raise PdfOcrError("The uploaded PDF could not be processed by local OCR.") from None

    return texts


def validate_ocr_runtime() -> None:
    from pypdfium2 import PdfDocument
    from tesserocr import OEM, PyTessBaseAPI

    model = DEFAULT_OCR_TESSDATA_PATH / "eng.traineddata"
    if not model.is_file():
        raise PdfOcrUnavailableError("Local OCR language data is unavailable.")
    with model.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != OCR_LANGUAGE_DATA_SHA256:
            raise PdfOcrUnavailableError("Local OCR language data failed integrity validation.")
    with PyTessBaseAPI(path=str(DEFAULT_OCR_TESSDATA_PATH), lang="eng", oem=OEM.LSTM_ONLY):
        pass
    with closing(PdfDocument.new()):
        pass
