from __future__ import annotations

import math
import re
from collections.abc import Callable
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, cast

from authstatus_api.pdf_intake.assessment_responses import ResponseRule, response_rule
from authstatus_api.pdf_intake.extractor import PdfMarkedResponse
from authstatus_api.pdf_intake.ocr import (
    MAX_OCR_PAGE_DIMENSION,
    MAX_OCR_PAGE_PIXELS,
    MAX_OCR_PAGES,
    OCR_DPI,
    _PdfPageRenderer,
)

if TYPE_CHECKING:
    from pypdfium2 import PdfPage

_MAX_WORDS = 4000
_MAX_CHARACTERS = 24000


@dataclass(frozen=True)
class _Word:
    text: str
    left: float
    top: float
    right: float
    bottom: float

    @property
    def x(self) -> float:
        return (self.left + self.right) / 2

    @property
    def y(self) -> float:
        return (self.top + self.bottom) / 2


@dataclass(frozen=True)
class _Image:
    pixels: bytes
    width: int
    height: int
    stride: int
    scale: float

    def darkness(
        self,
        bounds: tuple[float, float, float, float],
        exclude: tuple[float, float, float, float] | None = None,
        *,
        ignore_grid: bool = False,
    ) -> float:
        left, top, right, bottom = (round(v * self.scale) for v in bounds)
        ignored = tuple(round(v * self.scale) for v in exclude) if exclude else None
        rows: set[int] = set()
        columns: set[int] = set()
        if ignore_grid:
            radius = round(18 * self.scale)
            cx, cy = (left + right) // 2, (top + bottom) // 2
            xs = range(max(0, cx - radius), min(self.width, cx + radius), 2)
            ys = range(max(0, cy - radius), min(self.height, cy + radius), 2)
            for y in range(max(0, top), min(self.height, bottom)):
                if (
                    sum(self.pixels[y * self.stride + x] < 150 for x in xs)
                    > len(xs) * 0.8
                ):
                    rows.add(y)
            for x in range(max(0, left), min(self.width, right)):
                if (
                    sum(self.pixels[y * self.stride + x] < 150 for y in ys)
                    > len(ys) * 0.8
                ):
                    columns.add(x)
        count = 0
        for y in range(max(0, top), min(self.height, bottom)):
            if y in rows:
                continue
            for x in range(max(0, left), min(self.width, right)):
                if x in columns:
                    continue
                if (
                    ignored
                    and ignored[0] <= x < ignored[2]
                    and ignored[1] <= y < ignored[3]
                ):
                    continue
                count += self.pixels[y * self.stride + x] < 120
        return count / self.scale**2


def _native_words(page: PdfPage) -> list[_Word]:
    height = page.get_height()
    with closing(page.get_textpage()) as text_page:
        length = text_page.count_chars()
        if not 0 < length <= _MAX_CHARACTERS:
            return []
        text = text_page.get_text_range()
        if len(text) != length:
            return []
        words = []
        for match in re.finditer(r"\S+", text):
            boxes = [
                text_page.get_charbox(i) for i in range(match.start(), match.end())
            ]
            left = min(b[0] for b in boxes)
            right = max(b[2] for b in boxes)
            top = height - max(b[3] for b in boxes)
            bottom = height - min(b[1] for b in boxes)
            if right > left and bottom > top:
                words.append(_Word(match[0], left, top, right, bottom))
        return words if len(words) <= _MAX_WORDS else []


def _ocr_words(image: _Image, tessdata_path: Path) -> list[_Word]:
    from tesserocr import OEM, PSM, RIL, PyTessBaseAPI

    with PyTessBaseAPI(
        path=str(tessdata_path), lang="eng", oem=OEM.LSTM_ONLY, psm=PSM.SINGLE_BLOCK
    ) as api:
        set_image = cast(Callable[[bytes, int, int, int, int], None], api.SetImageBytes)
        set_image(image.pixels, image.width, image.height, 1, image.stride)
        api.SetSourceResolution(OCR_DPI)
        api.Recognize()
        iterator = api.GetIterator()
        if iterator is None:
            return []
        words = []
        while len(words) < _MAX_WORDS:
            text = iterator.GetUTF8Text(RIL.WORD)
            box = iterator.BoundingBox(RIL.WORD)
            if text and box and iterator.Confidence(RIL.WORD) >= 70:
                left, top, right, bottom = (value / image.scale for value in box)
                if right > left and bottom > top:
                    words.append(_Word(text.strip(), left, top, right, bottom))
            if not iterator.Next(RIL.WORD):
                return words
        return []


def _lines(words: list[_Word]) -> list[list[_Word]]:
    lines: list[list[_Word]] = []
    for word in sorted(words, key=lambda w: (w.y, w.x)):
        if lines and abs(word.y - lines[-1][0].y) <= 4:
            lines[-1].append(word)
        else:
            lines.append([word])
    return [sorted(line, key=lambda w: w.x) for line in lines]


def _choice_tokens(rule: ResponseRule) -> tuple[str, ...]:
    if rule.options == ("no", "yes"):
        return rule.options
    return tuple(str(i) for i in range(len(rule.options)))


def _option_words(line: list[_Word], choices: tuple[str, ...]) -> dict[str, _Word]:
    options: dict[str, _Word] = {}
    tokens = [word.text.casefold().strip(".,:;()[]") for word in line]
    for choice in choices:
        parts = choice.split()
        for index in range(len(tokens) - len(parts) + 1):
            if tokens[index : index + len(parts)] != parts:
                continue
            if choice in options:
                return {}
            group = line[index : index + len(parts)]
            options[choice] = _Word(
                choice,
                min(w.left for w in group),
                min(w.top for w in group),
                max(w.right for w in group),
                max(w.bottom for w in group),
            )
    return options if options.keys() == set(choices) else {}


def _semantic_options(line: list[_Word], rule: ResponseRule) -> dict[str, _Word]:
    if rule.options == _choice_tokens(rule):
        return {}
    options = _option_words(line, rule.options)
    return {str(rule.options.index(label)): word for label, word in options.items()}


def _anchors(lines: list[list[_Word]], count: int) -> list[tuple[int, int, _Word]]:
    anchors = []
    for i, line in enumerate(lines):
        match = re.fullmatch(r"(?:q)?([1-9][0-9]?)[.)]?", line[0].text.casefold())
        if (
            match
            and len(line) >= 2
            and int(match[1]) <= count
            and any(re.search(r"[a-zA-Z]{2}", word.text) for word in line[1:])
        ):
            anchors.append((int(match[1]), i, line[0]))
    return anchors


def _outside_ink(image: _Image, word: _Word, peers: list[_Word]) -> float:
    left, right = word.left - 6, word.right + 6
    top, bottom = word.top - 5, word.bottom + 5
    for peer in peers:
        if abs(peer.y - word.y) <= 5:
            if peer.x < word.x:
                left = max(left, (word.left + peer.right) / 2)
            elif peer.x > word.x:
                right = min(right, (word.right + peer.left) / 2)
        elif abs(peer.x - word.x) <= 30:
            if peer.y < word.y:
                top = max(top, (word.top + peer.bottom) / 2)
            else:
                bottom = min(bottom, (word.bottom + peer.top) / 2)
    return image.darkness(
        (left, top, right, bottom),
        (word.left - 0.8, word.top - 0.8, word.right + 0.8, word.bottom + 0.8),
        ignore_grid=True,
    )


def _bubble_ink(image: _Image, x: float, y: float) -> float | None:
    sides = (
        (x - 5.5, y - 2.5, x - 2.7, y + 2.5),
        (x + 2.7, y - 2.5, x + 5.5, y + 2.5),
        (x - 2.5, y - 5.5, x + 2.5, y - 2.7),
        (x - 2.5, y + 2.7, x + 2.5, y + 5.5),
    )
    if min(image.darkness(side, ignore_grid=True) for side in sides) < 1.2:
        return None
    return image.darkness((x - 2.4, y - 2.4, x + 2.4, y + 2.4), ignore_grid=True)


def _adjacent_bubbles(
    image: _Image, options: dict[str, _Word]
) -> tuple[str | None, bool] | None:
    detected = []
    for offset in (6, 8, 10, 12):
        for side in ("left", "right"):
            measured = {
                key: _bubble_ink(
                    image,
                    word.left - offset if side == "left" else word.right + offset,
                    word.y,
                )
                for key, word in options.items()
            }
            if all(value is not None for value in measured.values()):
                detected.append(
                    _marked_item(
                        {
                            key: value
                            for key, value in measured.items()
                            if value is not None
                        },
                        threshold=6,
                        margin=3,
                    )
                )
    if not detected:
        return None
    return (
        detected[0] if all(item == detected[0] for item in detected) else (None, True)
    )


def _marked_item(
    scores: dict[str, float], *, threshold: float, margin: float
) -> tuple[str | None, bool]:
    ranked = sorted(scores.items(), key=lambda item: item[1], reverse=True)
    if not ranked or ranked[0][1] < threshold:
        return None, False
    if len(ranked) > 1 and ranked[1][1] >= threshold:
        return None, True
    if len(ranked) > 1 and ranked[0][1] - ranked[1][1] < margin:
        return None, True
    return ranked[0][0], False


def _page_marks(
    image: _Image,
    words: list[_Word],
    rule: ResponseRule,
    page_number: int,
) -> list[PdfMarkedResponse]:
    lines = _lines(words)
    anchors = _anchors(lines, rule.item_count)
    choices = _choice_tokens(rule)
    if not anchors:
        return []
    columns: dict[str, _Word] = {}
    for line in lines[: anchors[0][1]]:
        if options := (_option_words(line, choices) or _semantic_options(line, rule)):
            if (
                max(w.x for w in options.values()) - min(w.x for w in options.values())
                >= 15
            ):
                columns = options
    results = []
    for index, (item, line_index, anchor) in enumerate(anchors):
        end = (
            anchors[index + 1][1]
            if index + 1 < len(anchors)
            else min(len(lines), line_index + 8)
        )
        item_choices = ("0", "2", "4") if item in rule.sparse_items else choices
        candidate_options = []
        for i in range(line_index, end):
            row = lines[i][1:] if i == line_index else lines[i]
            possible = _option_words(row, item_choices)
            if item not in rule.sparse_items:
                possible = possible or _semantic_options(row, rule)
            if possible:
                candidate_options.append(possible)
        if not candidate_options and not columns:
            region = [
                word
                for i in range(line_index, end)
                for word in (lines[i][1:] if i == line_index else lines[i])
            ]
            possible = _option_words(region, item_choices)
            if item not in rule.sparse_items:
                possible = possible or _semantic_options(region, rule)
            if possible:
                candidate_options.append(possible)
        if len(candidate_options) == 1:
            options = candidate_options[0]
            peers = list(options.values())
            if any(
                not (
                    3 <= word.bottom - word.top <= 24
                    and 0 < word.right - word.left <= 180
                )
                for word in peers
            ):
                continue
            horizontal = max(w.y for w in peers) - min(w.y for w in peers) <= 5
            vertical = max(w.x for w in peers) - min(w.x for w in peers) <= 30
            if horizontal:
                ordered = sorted(peers, key=lambda word: word.x)
                if any(
                    a.right >= b.left
                    for a, b in zip(ordered, ordered[1:], strict=False)
                ):
                    continue
            elif vertical:
                ordered = sorted(peers, key=lambda word: word.y)
                if any(
                    a.bottom >= b.top
                    for a, b in zip(ordered, ordered[1:], strict=False)
                ):
                    continue
            else:
                continue
            adjacent = _adjacent_bubbles(image, options)
            if adjacent is not None:
                answer, ambiguous = adjacent
            else:
                scores = {
                    key: _outside_ink(image, word, peers)
                    for key, word in options.items()
                }
                answer, ambiguous = _marked_item(scores, threshold=7, margin=4)
            results.append(PdfMarkedResponse(item, answer, page_number, ambiguous))
        elif not candidate_options and columns:
            measured = {
                key: _bubble_ink(image, word.x, anchor.y)
                for key, word in columns.items()
                if key in item_choices
            }
            if measured.keys() != set(item_choices) or any(
                value is None for value in measured.values()
            ):
                continue
            answer, ambiguous = _marked_item(
                {key: value for key, value in measured.items() if value is not None},
                threshold=6,
                margin=3,
            )
            results.append(PdfMarkedResponse(item, answer, page_number, ambiguous))
    return results


def recognize_assessment_marks(
    pdf_bytes: bytes,
    instrument: str,
    tessdata_path: Path,
    raster_pages: tuple[int, ...] = (),
) -> tuple[PdfMarkedResponse, ...]:
    from pypdfium2 import PdfDocument

    rule = response_rule(instrument)
    if rule is None:
        return ()
    scale = OCR_DPI / 72
    observations: list[PdfMarkedResponse] = []
    with closing(PdfDocument(pdf_bytes)) as document:
        if len(document) > MAX_OCR_PAGES:
            return ()
        for page_number in range(1, len(document) + 1):
            with closing(document[page_number - 1]) as page:
                width, height = (math.ceil(value * scale) for value in page.get_size())
                if (
                    min(width, height) < 1
                    or max(width, height) > MAX_OCR_PAGE_DIMENSION
                    or width * height > MAX_OCR_PAGE_PIXELS
                ):
                    return ()
                render = cast(_PdfPageRenderer, page.render)
                with closing(
                    render(scale=scale, grayscale=True, limit_image_cache=True)
                ) as bitmap:
                    image = _Image(
                        bytes(bitmap.buffer),
                        bitmap.width,
                        bitmap.height,
                        bitmap.stride,
                        scale,
                    )
                    words = _native_words(page) if page.get_rotation() == 0 else []
                    page_marks = (
                        _page_marks(image, words, rule, page_number) if words else []
                    )
                    if not page_marks and (not words or page_number in raster_pages):
                        page_marks = _page_marks(
                            image, _ocr_words(image, tessdata_path), rule, page_number
                        )
                    observations.extend(page_marks)
    # Numbered questions must be unique and complete before interpreting marks.
    if sorted(mark.item for mark in observations) != list(
        range(1, rule.item_count + 1)
    ):
        return ()
    return tuple(sorted(observations, key=lambda mark: mark.item))
