import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[3]
SCHEMA = json.loads((ROOT / "packages/core/schema/course.schema.json").read_text())
COURSES = json.loads((ROOT / "integrations/ualberta/fixtures/courses.json").read_text())
validator = Draft202012Validator(SCHEMA)

PROGRAM_SCHEMA = json.loads(
    (ROOT / "packages/core/schema/program.schema.json").read_text()
)
PROGRAMS = json.loads(
    (ROOT / "integrations/ualberta/fixtures/programs.json").read_text()
)
program_validator = Draft202012Validator(PROGRAM_SCHEMA)

SECTION_SCHEMA = json.loads(
    (ROOT / "packages/core/schema/section.schema.json").read_text()
)
SECTIONS = json.loads(
    (ROOT / "integrations/ualberta/fixtures/sections.json").read_text()
)
section_validator = Draft202012Validator(SECTION_SCHEMA)

REVIEW_SCHEMA = json.loads(
    (ROOT / "packages/core/schema/review.schema.json").read_text()
)
REVIEWS = json.loads((ROOT / "integrations/ualberta/fixtures/reviews.json").read_text())
review_validator = Draft202012Validator(REVIEW_SCHEMA)


def test_schema_is_valid():
    Draft202012Validator.check_schema(SCHEMA)
    Draft202012Validator.check_schema(PROGRAM_SCHEMA)
    Draft202012Validator.check_schema(SECTION_SCHEMA)
    Draft202012Validator.check_schema(REVIEW_SCHEMA)


@pytest.mark.parametrize("course", COURSES, ids=lambda c: c["code"])
def test_fixture_matches_course_schema(course):
    validator.validate(course)


def test_schema_rejects_unknown_rule_kind():
    course = {**COURSES[0], "rule": {"kind": "maybe", "code": "SYN 101"}}
    assert not validator.is_valid(course)


@pytest.mark.parametrize(
    "program", PROGRAMS, ids=lambda p: f"{p['id']}@{p['calendarYear']}"
)
def test_fixture_matches_program_schema(program):
    program_validator.validate(program)


def test_program_schema_rejects_unknown_group_kind():
    program = {**PROGRAMS[0], "groups": [{"kind": "gpa", "id": "g", "label": "GPA"}]}
    assert not program_validator.is_valid(program)


@pytest.mark.parametrize("section", SECTIONS, ids=lambda s: s["id"])
def test_fixture_matches_section_schema(section):
    section_validator.validate(section)


def test_section_schema_rejects_unknown_component():
    section = {**SECTIONS[0], "component": "WORKSHOP"}
    assert not section_validator.is_valid(section)


@pytest.mark.parametrize(
    "bad_date",
    [
        "2026-13-01",
        "2026-02-29",
        "2026-02-30",
        "2026-04-31",
        "1900-02-29",
        "0000-01-01",
    ],
)
def test_section_schema_rejects_impossible_calendar_dates(bad_date):
    meeting = {"days": ["Mon"], "startMinutes": 600, "endMinutes": 650}
    assert not section_validator.is_valid(
        {**SECTIONS[0], "meetings": [{**meeting, "startDate": bad_date}]}
    )
    assert not section_validator.is_valid(
        {**SECTIONS[0], "meetings": [{**meeting, "endDate": bad_date}]}
    )


@pytest.mark.parametrize("review", REVIEWS, ids=lambda r: r["id"])
def test_fixture_matches_review_schema(review):
    review_validator.validate(review)


def test_review_schema_rejects_pii_and_bad_scores():
    with_pii = {**REVIEWS[0], "reviewerEmail": "student@example.edu"}
    assert not review_validator.is_valid(with_pii)
    bad_score = {**REVIEWS[0], "ratings": {**REVIEWS[0]["ratings"], "clarity": 0}}
    assert not review_validator.is_valid(bad_score)
