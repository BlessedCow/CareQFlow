from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

from authstatus_api.pdf_intake.extractor import PdfFormField, PdfMarkedResponse

ResponseStatus = Literal["not_detected", "incomplete", "ambiguous", "calculated", "mismatch"]


@dataclass(frozen=True)
class ResponseRule:
    item_count: int
    options: tuple[str, ...]
    reverse_items: tuple[int, ...] = ()
    sparse_items: tuple[int, ...] = ()


_FREQUENCY = ("not at all", "several days", "more than half the days", "nearly every day")
_PCL = ("not at all", "a little bit", "moderately", "quite a bit", "extremely")
_RULES = {
    "PHQ-2": ResponseRule(2, _FREQUENCY),
    "GAD-2": ResponseRule(2, _FREQUENCY),
    "CAGE": ResponseRule(4, ("no", "yes")),
    "CAGE-AID": ResponseRule(4, ("no", "yes")),
    "ISI": ResponseRule(7, ("0", "1", "2", "3", "4")),
    "PHQ-9": ResponseRule(9, _FREQUENCY),
    "GAD-7": ResponseRule(7, _FREQUENCY),
    "PCL-5": ResponseRule(20, _PCL),
    "DAST-10": ResponseRule(10, ("no", "yes"), (3,)),
    "PC-PTSD-5": ResponseRule(5, ("no", "yes")),
    "BDI-II": ResponseRule(21, ("0", "1", "2", "3")),
    "AUDIT": ResponseRule(10, ("0", "1", "2", "3", "4"), sparse_items=(9, 10)),
    "AUDIT-C": ResponseRule(3, ("0", "1", "2", "3", "4")),
}


@dataclass(frozen=True)
class ResponseCalculation:
    status: ResponseStatus = "not_detected"
    score: int | None = None
    form_pages: tuple[int, ...] = ()
    mark_pages: tuple[int, ...] = ()
    text_pages: tuple[int, ...] = ()
    ocr_pages: tuple[int, ...] = ()
    item_count: int = 0


def response_rule(instrument: str) -> ResponseRule | None:
    return _RULES.get(instrument)


def _key(value: str) -> str:
    return re.sub(r"[^a-z0-9]", "", value.casefold())


def response_value(rule: ResponseRule, raw: str) -> int | None:
    normalized = _key(raw)
    if re.fullmatch(r"[0-4]", raw.strip()):
        value = int(raw)
        return value if value < len(rule.options) else None
    return next((i for i, option in enumerate(rule.options) if _key(option) == normalized), None)

def _item_value(instrument: str, rule: ResponseRule, item: int, raw: str) -> int | None:
    value = response_value(rule, raw)
    if value is not None:
        return value
    key = _key(raw)
    if instrument == "BDI-II" and item in {16, 18} and re.fullmatch(r"[1-3][ab]", key):
        return int(key[0])
    if instrument not in {"AUDIT", "AUDIT-C"}:
        return None
    if item == 1:
        labels = (
            ("never",), ("monthly or less",), ("2 to 4 times a month", "2-4 times a month"),
            ("2 to 3 times a week", "2-3 times a week"), ("4 or more times a week",),
        )
    elif item == 2:
        labels = (
            ("1 or 2", "1-2"), ("3 or 4", "3-4"), ("5 or 6", "5-6"),
            ("7 to 9", "7-9"), ("10 or more",),
        )
    elif item in rule.sparse_items:
        labels = (("no",), (), ("yes but not in the last year",), (), ("yes during the last year",))
    else:
        labels = (("never",), ("less than monthly",), ("monthly",), ("weekly",), ("daily or almost daily",))
    return next((i for i, names in enumerate(labels) if any(_key(name) == key for name in names)), None)


def _form_item(instrument: str, name: str) -> tuple[int, str | None] | None:
    prefix = re.escape(instrument.casefold()).replace(r"\-", "[-_ ]?")
    prefixed = re.match(rf"^{prefix}[-_ .]+", name.casefold())
    name = name.casefold()[prefixed.end():] if prefixed else name.casefold()
    if prefixed and re.fullmatch(r"0?[1-9]|[1-9][0-9]", name):
        return int(name), None
    match = re.fullmatch(
        r"(?:question|item|response|answer|q|r)[-_. ]*(0?[1-9]|[1-9][0-9])(?:[-_. ]+(.+))?",
        name,
    )
    if match:
        return int(match[1]), match[2]
    if instrument == "PCL-5":
        match = re.fullmatch(r"t([1-5])[-_ ]r([1-9][0-9]?)", name)
        if match:
            return int(match[2]), str(int(match[1]) - 1)
    return None


def calculate_responses(
    instrument: str,
    fields: tuple[PdfFormField, ...],
    marks: tuple[PdfMarkedResponse, ...] = (),
    *,
    page_texts: tuple[str, ...] = (),
    ocr_page_texts: tuple[tuple[int, str], ...] = (),
) -> ResponseCalculation:
    rule = response_rule(instrument)
    if rule is None:
        return ResponseCalculation()

    answers: dict[int, set[int]] = {}
    form_pages: set[int] = set()
    mark_pages: set[int] = set()
    detected = False
    invalid = False
    form_selected: set[int] = set()
    mark_selected: set[int] = set()
    form_item_pages: dict[int, set[int]] = {}
    text_pages: set[int] = set()
    ocr_pages: set[int] = set()
    text_selected: set[int] = set()
    ocr_selected: set[int] = set()
    text_item_pages: dict[int, set[int]] = {}
    exposure: set[int] = set()
    exposure_labels = {"traumaexposure", "lifetimetraumaexposure", "traumaexposurehistory"}
    for field in fields:
        if field.field_type not in {"Btn", "Ch", "Tx"}:
            continue
        if instrument == "PC-PTSD-5" and _key(field.name) in exposure_labels:
            if field.value.strip() and field.value.casefold() != "off":
                gate = response_value(rule, field.value)
                if gate is None:
                    invalid = True
                else:
                    exposure.add(gate)
                    form_pages.add(field.page_number)
                detected = True
            continue
        identified = _form_item(instrument, field.name)
        if identified is None:
            continue
        item, option = identified
        if not 1 <= item <= rule.item_count:
            continue
        detected = True
        form_item_pages.setdefault(item, set()).add(field.page_number)
        raw = field.value.strip()
        if not raw or raw.casefold() in {"off", "unselected"}:
            continue
        value = _item_value(instrument, rule, item, raw)
        if option is not None:
            if field.field_type != "Btn":
                continue
            expected = _item_value(instrument, rule, item, option)
            if expected is None:
                invalid = True
                continue
            if raw.casefold() in {"on", "checked", "true"}:
                value = expected
            elif raw.casefold() == "yes" and rule.options == ("no", "yes"):
                value = expected
            elif value != expected:
                invalid = True
                continue
        if value is None or (item in rule.sparse_items and value not in {0, 2, 4}):
            invalid = True
            continue
        answers.setdefault(item, set()).add(value)
        form_pages.add(field.page_number)
        form_selected.add(item)

    for mark in marks:
        if not 1 <= mark.item <= rule.item_count:
            invalid = True
            continue
        detected = True
        if mark.ambiguous:
            invalid = True
        if mark.answer is None:
            continue
        value = _item_value(instrument, rule, mark.item, mark.answer)
        if value is None or (mark.item in rule.sparse_items and value not in {0, 2, 4}):
            invalid = True
            continue
        answers.setdefault(mark.item, set()).add(value)
        mark_pages.add(mark.page_number)
        mark_selected.add(mark.item)

    for source, pages in (
        ("text", tuple(enumerate(page_texts, 1))),
        ("ocr", ocr_page_texts),
    ):
        for page, text in pages:
            for line in text.splitlines():
                gate_label, sep, gate_value = line.partition(":")
                if instrument == "PC-PTSD-5" and sep and _key(gate_label) in exposure_labels:
                    gate = response_value(rule, gate_value.strip())
                    if gate is not None:
                        detected = True
                        exposure.add(gate)
                        (text_pages if source == "text" else ocr_pages).add(page)
                    continue
                match = re.fullmatch(
                    r"(?:question|item|response|answer|q)[-_ .]*(0?[1-9]|[1-9][0-9])"
                    r"\s*[:=]\s*(.{1,64})",
                    line.strip(),
                    re.IGNORECASE,
                )
                if not match:
                    continue
                item = int(match[1])
                if not 1 <= item <= rule.item_count:
                    continue
                value = _item_value(instrument, rule, item, match[2])
                if value is None:
                    if re.fullmatch(r"-?\d+(?:\.\d+)?", match[2].strip()):
                        detected = invalid = True
                    continue
                detected = True
                if item in rule.sparse_items and value not in {0, 2, 4}:
                    invalid = True
                    continue
                answers.setdefault(item, set()).add(value)
                text_item_pages.setdefault(item, set()).add(page)
                if source == "text":
                    text_pages.add(page)
                    text_selected.add(item)
                else:
                    ocr_pages.add(page)
                    ocr_selected.add(item)

    count = sum(len(values) == 1 for values in answers.values())
    if (
        invalid
        or len(exposure) > 1
        or (exposure == {0} and any(1 in values for values in answers.values()))
        or any(len(values) > 1 for values in answers.values())
        or any(len(pages) > 1 for pages in form_item_pages.values())
        or any(len(pages) > 1 for pages in text_item_pages.values())
    ):
        return ResponseCalculation("ambiguous", item_count=count)
    if not detected:
        return ResponseCalculation()
    if exposure == {0}:
        return ResponseCalculation(
            status="calculated", score=0, form_pages=tuple(sorted(form_pages)),
            mark_pages=tuple(sorted(mark_pages)), text_pages=tuple(sorted(text_pages)),
            ocr_pages=tuple(sorted(ocr_pages)), item_count=max(1, count),
        )
    if count != rule.item_count:
        return ResponseCalculation("incomplete", item_count=count)
    complete_count = max(len(form_selected), len(mark_selected), len(text_selected), len(ocr_selected))
    if complete_count != rule.item_count:
        return ResponseCalculation("incomplete", item_count=count)
    total = sum(
        len(rule.options) - 1 - value if item in rule.reverse_items else value
        for item, values in answers.items()
        for value in values
    )
    return ResponseCalculation(
        status="calculated",
        score=total,
        form_pages=tuple(sorted(form_pages)),
        mark_pages=tuple(sorted(mark_pages)),
        text_pages=tuple(sorted(text_pages)),
        ocr_pages=tuple(sorted(ocr_pages)),
        item_count=count,
    )
