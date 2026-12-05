"""Fetch -> extract -> parse -> validate -> write. Run by hand about once per term:

uv run ualberta-fetch [--subjects ACCTG,MATH [--refresh]]

Hand-written rules in integrations/ualberta/data/fixes.json ({"CODE 101": rule}, git-ignored)
override the parser for those course codes. Pages are cached in integrations/ualberta/data/cache/ forever: use --refresh for fresh pages.
After writing, prints prerequisite course codes missing from the dataset (no extra requests).
"""

import argparse
import inspect
import json
import sys
from collections.abc import Callable, Iterable
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory

from jsonschema import Draft202012Validator

from coursewise_ualberta import catalogue, cross_refs
from coursewise_ualberta.fetch import Disallowed, PoliteFetcher
from coursewise_ualberta.prerequisites import parse_prerequisite

SOURCE = "https://apps.ualberta.ca/catalogue"
CALENDAR_YEAR = "2026-27"
SCHEMA_VERSION = 1  # bump when packages/core/schema/course.schema.json changes shape
REUSE_TERMS = (
    "University of Alberta course data. Reuse terms unconfirmed: local use only, "
    "not for redistribution (docs/adr/0003-data-policy.md)."
)
INTEGRATION = Path(__file__).resolve().parents[2]
SCHEMA_PATH = INTEGRATION.parents[1] / "packages/core/schema/course.schema.json"


def no_rule(wording: str) -> dict | None:
    """Default parse step: keep the wording, leave the rule unparsed."""
    return None


def run(
    fetcher,
    out_dir: Path,
    *,
    today: date,
    subjects: Iterable[str] | None = None,
    parse: Callable[..., dict | None] = no_rule,
    follow_missing: bool = False,
) -> list[dict]:
    out_dir.mkdir(parents=True, exist_ok=True)
    lock = out_dir / ".import.lock"
    try:
        lock.touch(exist_ok=False)
    except FileExistsError as error:
        raise RuntimeError(
            f"Import already locked: {lock}. If an import was interrupted, "
            "remove the lock after confirming no other import is running."
        ) from error
    try:
        _finish_snapshot(out_dir)
        return _run(
            fetcher,
            out_dir,
            today=today,
            subjects=subjects,
            parse=parse,
            follow_missing=follow_missing,
        )
    finally:
        lock.unlink()


def _call_parse(
    parse: Callable[..., dict | None], wording: str, subject: str
) -> dict | None:
    params = inspect.signature(parse).parameters
    if "subject" in params:
        return parse(wording, subject=subject)
    return parse(wording)


def _run(fetcher, out_dir, *, today, subjects, parse, follow_missing=False):
    schema = json.loads(SCHEMA_PATH.read_text())
    validator = Draft202012Validator(schema)
    fixes = load_fixes(out_dir / "fixes.json", schema)
    wanted = (
        {s.strip().upper().replace("_", " ") for s in subjects}
        if subjects is not None
        else None
    )
    courses = []
    previous = []
    covered = set()
    incomplete = set()
    if wanted is not None and any(
        (out_dir / name).exists() for name in ("courses.json", "manifest.json")
    ):
        previous, covered, incomplete = _previous_snapshot(out_dir, validator)

    index = catalogue.subject_urls(fetcher.get(f"{SOURCE}/course"), SOURCE)
    available = {_subject(url): url for url in index}
    if not available:
        raise ValueError("Catalogue index contains no subjects")
    if wanted is not None and (not wanted or wanted - available.keys()):
        raise ValueError(
            f"Unknown or empty subject selection: {sorted(wanted - available.keys())}"
        )

    discovered = blocked = invalid = without_undergrad = 0
    selected = set(available.keys()) if wanted is None else set(wanted)
    queue = [s for s in available if s in selected]
    processed: set[str] = set()

    def crawl_queue() -> None:
        nonlocal discovered, blocked, invalid, without_undergrad
        while queue:
            subject = queue.pop(0)
            if subject in processed:
                continue
            processed.add(subject)
            incomplete.discard(subject)
            subject_url = available[subject]
            urls = catalogue.course_urls(_get(fetcher, subject_url) or "", SOURCE)
            if not urls:
                incomplete.add(subject)
                print(
                    f"skipped {subject_url}: no course links available",
                    file=sys.stderr,
                )
            for url in urls:
                discovered += 1
                html = _get(fetcher, url)
                if html is None:
                    incomplete.add(subject)
                    blocked += 1
                    continue
                if not html.strip():
                    incomplete.add(subject)
                    invalid += 1
                    print(f"skipped {url}: empty course page", file=sys.stderr)
                    continue
                try:
                    course = catalogue.course_page(html, url, CALENDAR_YEAR)
                except (KeyError, ValueError) as error:
                    incomplete.add(subject)
                    invalid += 1
                    print(
                        f"skipped {url}: invalid course metadata ({error})",
                        file=sys.stderr,
                    )
                    continue
                if course is None:
                    without_undergrad += 1
                    continue
                # Parse step (#16/#17): wording -> rule, then the manual fix list wins by code.
                if course["prerequisiteWording"]:
                    course["rule"] = _call_parse(
                        parse, course["prerequisiteWording"], subject
                    )
                if course["code"] in fixes:
                    course["rule"] = fixes[course["code"]]
                errors = [e.message for e in validator.iter_errors(course)]
                if errors:
                    incomplete.add(subject)
                    invalid += 1
                    print(f"skipped {url}: {errors[0]}", file=sys.stderr)
                    continue
                courses.append(course)

    crawl_queue()
    while follow_missing and wanted is not None:
        merged_so_far = {
            c["code"]: c
            for c in previous
            if _course_subject(c) not in selected or _course_subject(c) in incomplete
        }
        merged_so_far.update((c["code"], c) for c in courses)
        known_subjects = (covered | selected) - incomplete
        unloaded, loaded_missing = cross_refs.missing_references(
            list(merged_so_far.values()), known_subjects
        )
        retryable = set(unloaded) | (set(loaded_missing) & incomplete)
        next_subjects = sorted((retryable & set(available)) - selected)
        if not next_subjects:
            break
        selected.update(next_subjects)
        queue.extend(next_subjects)
        crawl_queue()

    if wanted is None and incomplete and (out_dir / "courses.json").exists():
        raise ValueError(
            f"Full crawl incomplete for {sorted(incomplete)}; kept existing snapshot"
        )
    written = len(courses)
    # Replace complete subjects, but keep old records for pages a partial crawl missed.
    by_code = {
        c["code"]: c
        for c in previous
        if _course_subject(c) not in selected or _course_subject(c) in incomplete
    }
    by_code.update((c["code"], c) for c in courses)
    courses = sorted(by_code.values(), key=lambda c: c["code"])
    covered.update(selected - incomplete)
    covered.update(_course_subject(c) for c in courses)
    manifest = {
        "schemaVersion": SCHEMA_VERSION,
        "source": SOURCE,
        "calendarYear": CALENDAR_YEAR,
        "fetchedAt": today.isoformat(),
        "reuseTerms": REUSE_TERMS,
        "courseCount": len(courses),
        "subjects": sorted(covered),
        "incompleteSubjects": sorted(incomplete),
    }
    with TemporaryDirectory(dir=out_dir) as staging:
        staged = Path(staging)
        (staged / "courses.json").write_text(
            json.dumps(courses, indent=2, ensure_ascii=False)
        )
        (staged / "manifest.json").write_text(json.dumps(manifest, indent=2))
        staged.rename(out_dir / ".pending-snapshot")
    _finish_snapshot(out_dir)
    print(
        f"Discovered {discovered} course pages: {written} written, "
        f"{without_undergrad} without undergraduate designation, "
        f"{blocked} blocked by robots.txt, {invalid} invalid.",
        file=sys.stderr,
    )
    return courses


def _finish_snapshot(out_dir: Path) -> None:
    """Finish publishing a staged pair, including after an interrupted rename."""
    pending = out_dir / ".pending-snapshot"
    if pending.exists():
        for name in ("courses.json", "manifest.json"):
            staged = pending / name
            if staged.exists():
                staged.replace(out_dir / name)
        pending.rmdir()


def _subject(url: str) -> str:
    return url.rsplit("/", 1)[-1].upper().replace("_", " ")


def _course_subject(course: dict) -> str:
    return _subject(course["officialUrls"]["catalogue"].rsplit("/", 1)[0])


def _previous_snapshot(out_dir, validator):
    manifest = json.loads((out_dir / "manifest.json").read_text())
    courses = json.loads((out_dir / "courses.json").read_text())
    if (
        manifest.get("source") != SOURCE
        or manifest.get("calendarYear") != CALENDAR_YEAR
        or manifest.get("schemaVersion") != SCHEMA_VERSION
        or not isinstance(courses, list)
        or manifest.get("courseCount") != len(courses)
    ):
        raise ValueError("Existing snapshot is incompatible with this subject import")
    for course in courses:
        validator.validate(course)
        if course["calendarYear"] != CALENDAR_YEAR:
            raise ValueError("Existing course belongs to a different calendar year")
    subjects = {_course_subject(course) for course in courses}
    subjects.update(manifest.get("subjects", []))
    return courses, subjects, set(manifest.get("incompleteSubjects", []))


def load_fixes(path: Path, schema: dict) -> dict[str, dict]:
    """Read the manual fix list, refusing any entry that isn't a valid rule."""
    if not path.exists():
        return {}
    fixes = json.loads(path.read_text())
    rule = Draft202012Validator(
        {"$ref": "#/$defs/PrereqRule", "$defs": schema["$defs"]}
    )
    for code, fix in fixes.items():
        if errors := [e.message for e in rule.iter_errors(fix)]:
            raise ValueError(f"{path}: fix for {code} is not a valid rule: {errors[0]}")
    return fixes


def _get(fetcher, url: str) -> str | None:
    try:
        return fetcher.get(url)
    except Disallowed:
        print(f"robots.txt disallows {url}, skipped", file=sys.stderr)
        return None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--subjects", help="comma-separated subject codes, e.g. ACCTG,MATH"
    )
    parser.add_argument(
        "--refresh",
        action="store_true",
        help="download fresh catalogue pages for this import, including cached pages",
    )
    parser.add_argument(
        "--follow-missing",
        action="store_true",
        help="also fetch unloaded subjects referenced by parsed prerequisites",
    )
    args = parser.parse_args()
    courses = run(
        PoliteFetcher(INTEGRATION / "data/cache", refresh=args.refresh),
        INTEGRATION / "data",
        today=date.today(),
        subjects=args.subjects.split(",") if args.subjects else None,
        parse=parse_prerequisite,
        follow_missing=args.follow_missing,
    )
    print(f"wrote {len(courses)} courses to {INTEGRATION / 'data'}")
    manifest = json.loads((INTEGRATION / "data/manifest.json").read_text())
    print(cross_refs.report(courses, manifest["subjects"]))
