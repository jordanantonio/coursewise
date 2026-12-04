"""Fetch -> extract -> parse -> validate -> write. Run by hand about once per term:

uv run ualberta-fetch [--subjects ACCTG,MATH]

Hand-written rules in integrations/ualberta/data/fixes.json ({"CODE 101": rule}, git-ignored)
override the parser for those course codes. Pages are cached in integrations/ualberta/cache/ forever: delete it for a fresh term.
"""

import argparse
import json
import sys
from collections.abc import Callable, Iterable
from datetime import date
from pathlib import Path

from jsonschema import Draft202012Validator

from coursewise_ualberta import catalogue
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
    parse: Callable[[str], dict | None] = no_rule,
) -> list[dict]:
    schema = json.loads(SCHEMA_PATH.read_text())
    validator = Draft202012Validator(schema)
    fixes = load_fixes(out_dir / "fixes.json", schema)
    wanted = (
        {s.strip().lower().replace(" ", "_") for s in subjects} if subjects else None
    )
    courses = []
    for subject_url in catalogue.subject_urls(fetcher.get(f"{SOURCE}/course"), SOURCE):
        if wanted and subject_url.rsplit("/", 1)[-1] not in wanted:
            continue
        for url in catalogue.course_urls(_get(fetcher, subject_url) or "", SOURCE):
            html = _get(fetcher, url)
            course = html and catalogue.course_page(html, url, CALENDAR_YEAR)
            if not course:
                continue
            # Parse step (#16/#17): wording -> rule, then the manual fix list wins by code.
            if course["prerequisiteWording"]:
                course["rule"] = parse(course["prerequisiteWording"])
            if course["code"] in fixes:
                course["rule"] = fixes[course["code"]]
            errors = [e.message for e in validator.iter_errors(course)]
            if errors:
                print(f"skipped {url}: {errors[0]}", file=sys.stderr)
                continue
            courses.append(course)

    courses.sort(key=lambda c: c["code"])
    manifest = {
        "schemaVersion": SCHEMA_VERSION,
        "source": SOURCE,
        "calendarYear": CALENDAR_YEAR,
        "fetchedAt": today.isoformat(),
        "reuseTerms": REUSE_TERMS,
        "courseCount": len(courses),
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "courses.json").write_text(
        json.dumps(courses, indent=2, ensure_ascii=False)
    )
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2))
    return courses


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
    args = parser.parse_args()
    courses = run(
        PoliteFetcher(INTEGRATION / "cache"),
        INTEGRATION / "data",
        today=date.today(),
        subjects=args.subjects.split(",") if args.subjects else None,
        parse=parse_prerequisite,
    )
    print(f"wrote {len(courses)} courses to {INTEGRATION / 'data'}")
