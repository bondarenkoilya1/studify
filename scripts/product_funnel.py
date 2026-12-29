#!/usr/bin/env python3
"""Offline, aggregate-only funnel measurement over explicitly provided pilot events."""
from __future__ import annotations

import argparse
import csv
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import io
import json
from pathlib import Path
import re
from statistics import median
import sys
from typing import Callable, Iterable

FIELDS = ("participant", "occurred_at", "event")
TASK_DATED = frozenset({
    "task_saved_planned_only", "task_saved_due_only", "task_saved_both_dates",
})
ACTIONS = TASK_DATED | frozenset({
    "task_saved_no_dates", "task_completed", "task_rescheduled", "subject_saved", "reminder_saved",
})
RETURN_EVENTS = ACTIONS | {"app_open", "plan_view", "reminder_task_opened"}
COVERAGE = "observation_through"
EVENTS = RETURN_EVENTS | {"landing_view", "signup_completed", COVERAGE}
CODE = re.compile(r"P[0-9]{4}")
STAMP = re.compile(r"20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z")
MAX_BYTES = 2_000_000
MAX_ROWS = 20_000
DAY = timedelta(days=1)


class InputError(ValueError):
    """Validation errors never include a raw input value or file path."""


@dataclass(frozen=True)
class Event:
    participant: str
    occurred_at: datetime
    event: str


def parse_timestamp(value: object, context: str) -> datetime:
    if not isinstance(value, str) or not STAMP.fullmatch(value):
        raise InputError(f"{context}: требуется UTC YYYY-MM-DDTHH:MM:SSZ.")
    try:
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(
            tzinfo=timezone.utc
        )
    except ValueError:
        raise InputError(f"{context}: некорректная дата или время UTC.") from None


def validate_row(
    row: object, line: int, start: datetime, as_of: datetime
) -> Event:
    at = f"Строка {line}"
    if not isinstance(row, dict) or set(row) != set(FIELDS):
        raise InputError(f"{at}: разрешены ровно три поля из контракта.")
    participant = row["participant"]
    if (
        not isinstance(participant, str)
        or not CODE.fullmatch(participant)
        or participant == "P0000"
    ):
        raise InputError(f"{at}: код участника должен быть P0001–P9999.")
    occurred = parse_timestamp(row["occurred_at"], f"{at}, occurred_at")
    if occurred < start or occurred > as_of:
        raise InputError(f"{at}: время вне явно заданного окна наблюдения.")
    event = row["event"]
    if not isinstance(event, str) or event not in EVENTS:
        raise InputError(f"{at}: событие не входит в разрешённый список.")
    return Event(participant, occurred, event)


def csv_rows(text: str) -> Iterable[tuple[int, object]]:
    reader = csv.reader(io.StringIO(text, newline=""), strict=True)
    try:
        header = next(reader, None)
        if header is None or len(header) != len(FIELDS) or set(header) != set(FIELDS):
            raise InputError("CSV: нужен заголовок ровно из трёх разрешённых полей.")
        for row in reader:
            if len(row) != len(FIELDS):
                raise InputError(f"CSV, строка {reader.line_num}: ожидалось три значения.")
            yield reader.line_num, dict(zip(header, row))
    except csv.Error:
        raise InputError(f"CSV, строка {reader.line_num}: неверный формат.") from None


def unique_object_pairs(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result: dict[str, object] = {}
    for key, value in pairs:
        if key in result:
            raise InputError("JSONL: повторяющиеся ключи запрещены.")
        result[key] = value
    return result


def jsonl_rows(text: str) -> Iterable[tuple[int, object]]:
    for line, raw in enumerate(text.splitlines(), start=1):
        try:
            row = json.loads(raw, object_pairs_hook=unique_object_pairs)
        except (ValueError, RecursionError):
            raise InputError(f"JSONL, строка {line}: неверный объект.") from None
        yield line, row


def load_events(path: Path, start: datetime, as_of: datetime) -> list[Event]:
    if start >= as_of:
        raise InputError("Начало окна должно предшествовать концу.")
    suffix = path.suffix.lower()
    if suffix not in (".csv", ".jsonl"):
        raise InputError("Поддерживаются только файлы .csv и .jsonl.")
    try:
        if not path.is_file():
            raise InputError("Вход должен быть обычным локальным файлом.")
        with path.open("rb") as source:
            data = source.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise InputError("Файл больше допустимых 2 000 000 байт.")
        text = data.decode("utf-8-sig")
    except (OSError, UnicodeError):
        raise InputError("Не удалось прочитать локальный UTF-8 файл.") from None

    reader = csv_rows if suffix == ".csv" else jsonl_rows
    events: list[Event] = []
    seen: set[Event] = set()
    signups: set[str] = set()
    for line, row in reader(text):
        if len(events) >= MAX_ROWS:
            raise InputError("Превышено допустимое число строк событий (20 000).")
        event = validate_row(row, line, start, as_of)
        if event in seen:
            raise InputError(f"Строка {line}: точный дубль события.")
        if event.event == "signup_completed":
            if event.participant in signups:
                raise InputError(f"Строка {line}: повторная регистрация одного кода.")
            signups.add(event.participant)
        seen.add(event)
        events.append(event)

    # A coverage checkpoint is not activity. It cannot create a participant
    # or start an observation history by itself.
    earliest: dict[str, datetime] = {}
    for event in events:
        if event.event != COVERAGE:
            earliest[event.participant] = min(
                earliest.get(event.participant, event.occurred_at), event.occurred_at
            )
    for event in events:
        if event.event == COVERAGE and (
            event.participant not in earliest
            or event.occurred_at < earliest[event.participant]
        ):
            raise InputError("Есть отметка покрытия без предшествующего события.")
    return sorted(events, key=lambda e: (e.participant, e.occurred_at, e.event))


def rate(numerator: int, denominator: int) -> float | None:
    return numerator / denominator if denominator else None


def ratio(numerator: int, denominator: int) -> dict:
    return {
        "numerator": numerator,
        "denominator": denominator,
        "rate": rate(numerator, denominator),
    }


def window_metric(
    rows: dict[str, list[Event]],
    anchors: dict[str, datetime],
    coverage: dict[str, datetime],
    as_of: datetime,
    match: Callable[[Event], bool],
    start_delta: timedelta,
    end_delta: timedelta,
) -> dict:
    """Rate among fully observed, mature intervals; unknowns never become zeros."""
    yes = no = unknown = insufficient = unknown_positive = insufficient_positive = 0
    for participant, anchor in anchors.items():
        begin = anchor + start_delta
        end = anchor + end_delta
        positive = any(
            begin <= event.occurred_at < end and match(event)
            for event in rows[participant]
        )
        if as_of < end:
            insufficient += 1
            insufficient_positive += int(positive)
        elif participant not in coverage or coverage[participant] < end:
            unknown += 1
            unknown_positive += int(positive)
        elif positive:
            yes += 1
        else:
            no += 1

    return {
        "cohort": len(anchors),
        "fully_observed": yes + no,
        "yes": yes,
        "no": no,
        "rate": rate(yes, yes + no),
        "insufficient_window": insufficient,
        "unknown_coverage": unknown,
        "positive_observed_in_insufficient_window": insufficient_positive,
        "positive_observed_with_unknown_coverage": unknown_positive,
    }


def report(events: list[Event], start: datetime, as_of: datetime) -> dict:
    rows: dict[str, list[Event]] = {}
    for event in events:
        rows.setdefault(event.participant, []).append(event)

    landings: dict[str, datetime] = {}
    signups: dict[str, datetime] = {}
    coverage: dict[str, datetime] = {}
    for participant, participant_rows in rows.items():
        for event in participant_rows:
            if event.event == "landing_view":
                landings[participant] = min(
                    landings.get(participant, event.occurred_at), event.occurred_at
                )
            elif event.event == "signup_completed":
                signups[participant] = event.occurred_at
            elif event.event == COVERAGE:
                coverage[participant] = max(
                    coverage.get(participant, event.occurred_at), event.occurred_at
                )
    # A landing seen only after the same participant registered is not
    # a new-visitor conversion opportunity.
    eligible_landings = {
        participant: anchor
        for participant, anchor in landings.items()
        if participant not in signups or anchor <= signups[participant]
    }
    landed_signups = {
        participant: signups[participant]
        for participant in eligible_landings
        if participant in signups
    }

    first_dated: dict[str, datetime] = {}
    both_dates: set[str] = set()
    activity_before_signup = 0
    for participant, signup in signups.items():
        participant_rows = rows[participant]
        if any(event.event in RETURN_EVENTS and event.occurred_at < signup for event in participant_rows):
            activity_before_signup += 1
        dated = [
            event for event in participant_rows
            if event.event in TASK_DATED and event.occurred_at >= signup
        ]
        if dated:
            first_dated[participant] = min(event.occurred_at for event in dated)
        if any(event.event == "task_saved_both_dates" for event in dated):
            both_dates.add(participant)

    durations = [
        (first - signups[participant]).total_seconds() / 60
        for participant, first in first_dated.items()
    ]
    # Positive observations only: optional new signals missing from an older
    # file must not be interpreted as non-use. The signup windows below keep
    # their existing semantics and coverage contract.
    def observed_after(anchors, names, begin=None, end=None):
        return sum(
            any(e.event in names and e.occurred_at >= anchor + (begin or timedelta(0))
                and (end is None or e.occurred_at < anchor + end)
                for e in rows[participant])
            for participant, anchor in anchors.items()
        )
    followed_plan = observed_after(first_dated, {"plan_view", "task_completed", "task_rescheduled"}, DAY, 8 * DAY)
    full_funnel_activations = len(set(landed_signups) & set(first_dated))

    metrics = {}
    for key, anchors, event_names, begin, end in (
        ("landing_to_signup_24h", eligible_landings, {"signup_completed"}, 0, 1),
        ("signup_to_dated_task_24h", signups, TASK_DATED, 0, 1),
        ("return_days_1_7", signups, RETURN_EVENTS, 1, 8),
        ("action_days_1_7", signups, ACTIONS, 1, 8),
        ("d7_return", signups, RETURN_EVENTS, 7, 8),
        ("d7_action", signups, ACTIONS, 7, 8),
    ):
        metrics[key] = window_metric(
            rows, anchors, coverage, as_of,
            lambda event, names=event_names: event.event in names,
            DAY * begin, DAY * end,
        )

    return {
        "window": {
            "from": start.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "as_of": as_of.strftime("%Y-%m-%dT%H:%M:%SZ"),
        },
        "input": {
            "participants": len(rows),
            "events_excluding_coverage": sum(event.event != COVERAGE for event in events),
            "coverage_checkpoints": sum(event.event == COVERAGE for event in events),
            "participants_with_activity_before_signup": activity_before_signup,
            "participants_without_observed_signup": len(rows) - len(signups),
        },
        # These are observed records, not estimates of population conversion.
        "observed_funnel": {
            "participants_with_landing": len(landings),
            "landings_after_signup_excluded": len(landings) - len(eligible_landings),
            "new_visitor_landings": len(eligible_landings),
            "landed_to_signup": ratio(len(landed_signups), len(eligible_landings)),
            "landed_signup_to_dated_task": ratio(full_funnel_activations, len(landed_signups)),
            "landing_to_dated_task": ratio(full_funnel_activations, len(eligible_landings)),
            "signups": len(signups),
            "signups_without_prior_observed_landing": len(signups) - len(landed_signups),
            "all_signup_to_dated_task": ratio(len(first_dated), len(signups)),
        },
        "time_to_first_observed_dated_task_minutes": {
            "sample": len(durations),
            "median": round(median(durations), 2) if durations else None,
            "p90": round(sorted(durations)[(9 * len(durations) + 9) // 10 - 1], 2) if durations else None,
        },
        "observed_both_dates_usage": ratio(len(both_dates), len(first_dated)),
        "observed_signals_participants": {
            "plan_followup_days_1_7_after_activation": followed_plan,
            "reminder_saved_after_signup": observed_after(signups, {"reminder_saved"}),
            "reminder_task_opened_after_signup": observed_after(signups, {"reminder_task_opened"}),
        },
        "completed_window_metrics": metrics,
    }


METRIC_LABELS = {
    "landing_to_signup_24h": "Лендинг → регистрация за 24 часа",
    "signup_to_dated_task_24h": "Регистрация → задача с датой за 24 часа",
    "return_days_1_7": "Возврат, дни 1–7 после регистрации",
    "action_days_1_7": "Значимое действие, дни 1–7",
    "d7_return": "D7: возврат",
    "d7_action": "D7: значимое действие",
}


def format_ratio(data: dict) -> str:
    fraction = data["rate"]
    percent = f"{fraction:.1%}" if fraction is not None else "нет знаменателя"
    return f'{data["numerator"]}/{data["denominator"]} ({percent})'


def render_text(data: dict) -> str:
    observed = data["observed_funnel"]
    duration = data["time_to_first_observed_dated_task_minutes"]
    lines = [
        "Studify: офлайн-отчёт по переданным событиям; не производственная аналитика.",
        f'Окно UTC: {data["window"]["from"]} — {data["window"]["as_of"]}',
        f'Участников: {data["input"]["participants"]}; событий (без отметок покрытия): {data["input"]["events_excluding_coverage"]}',
        "",
        "Наблюдавшиеся переходы (не оценка реальной конверсии при неполном сборе):",
        f'  Лендинг до регистрации/без неё: {observed["new_visitor_landings"]}',
        f'  Лендинг → регистрация: {format_ratio(observed["landed_to_signup"])}',
        f'  Регистрация после лендинга → задача с датой: {format_ratio(observed["landed_signup_to_dated_task"])}',
        f'  Полная цепочка лендинг → задача с датой: {format_ratio(observed["landing_to_dated_task"])}',
        f'  Все регистрации → задача с датой: {format_ratio(observed["all_signup_to_dated_task"])}',
        f'  Регистраций без предшествующего лендинга в данных: {observed["signups_without_prior_observed_landing"]}',
        f'  Лендингов после регистрации, исключено: {observed["landings_after_signup_excluded"]}',
        f'  Участников с сохранённой парой дат среди сохранявших задачу с датой: {format_ratio(data["observed_both_dates_usage"])}',
    ]
    minutes = duration["median"]
    ttv = f"{minutes:g} мин" if minutes is not None else "нет данных"
    p90 = duration["p90"]
    p90text = f"{p90:g} мин" if p90 is not None else "нет данных"
    signals = data["observed_signals_participants"]
    lines += [
        f'  P90 до первой наблюдавшейся задачи с датой: {p90text} (n={duration["sample"]}, nearest rank)',
        f'  Работа с планом в дни 1–7 после активации: зафиксировано у {signals["plan_followup_days_1_7_after_activation"]} участников',
        f'  После регистрации: сохранили напоминание — {signals["reminder_saved_after_signup"]}, открыли задачу из напоминания — {signals["reminder_task_opened_after_signup"]} (только наблюдавшиеся действия)',
        f'  Медиана до первой наблюдавшейся задачи с датой: {ttv} (n={duration["sample"]}, только активированные)',
        "",
        "Метрики по полным окнам (положительные / полностью наблюдавшиеся):",
    ]
    for key, metric in data["completed_window_metrics"].items():
        lines.append(
            f'  {METRIC_LABELS[key]}: {format_ratio(ratio(metric["yes"], metric["fully_observed"]))}; '
            f'без целевого события: {metric["no"]}; '
            f'не хватило времени: {metric["insufficient_window"]}; '
            f'неизвестно покрытие: {metric["unknown_coverage"]}'
        )
        lines.append(
            f'    Положительные события вне знаменателя: '
            f'неполное время {metric["positive_observed_in_insufficient_window"]}, '
            f'неизвестное покрытие {metric["positive_observed_with_unknown_coverage"]}.'
        )
    lines += [
        "",
        "Пустой знаменатель означает «нет данных», не 0%.",
        "Даже полное ручное наблюдение не является репрезентативной выборкой.",
    ]
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="Local CSV or JSONL input")
    parser.add_argument("--from", dest="window_start", required=True, help="UTC inclusive start")
    parser.add_argument("--as-of", required=True, help="UTC observation cutoff")
    parser.add_argument("--format", choices=("text", "json"), default="text")
    args = parser.parse_args(argv)
    try:
        start = parse_timestamp(args.window_start, "Начало окна")
        as_of = parse_timestamp(args.as_of, "Конец окна")
        events = load_events(args.input, start, as_of)
        result = report(events, start, as_of)
    except InputError as error:
        print(f"Ошибка ввода: {error}", file=sys.stderr)
        return 2
    print(
        json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False)
        if args.format == "json"
        else render_text(result)
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
