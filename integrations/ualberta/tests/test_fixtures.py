import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[3]
SCHEMA = json.loads((ROOT / "packages/core/schema/course.schema.json").read_text())
COURSES = json.loads((ROOT / "integrations/ualberta/fixtures/courses.json").read_text())
validator = Draft202012Validator(SCHEMA)


def test_schema_is_valid():
    Draft202012Validator.check_schema(SCHEMA)


@pytest.mark.parametrize("course", COURSES, ids=lambda c: c["code"])
def test_fixture_matches_course_schema(course):
    validator.validate(course)


def test_schema_rejects_unknown_rule_kind():
    course = {**COURSES[0], "rule": {"kind": "maybe", "code": "SYN 101"}}
    assert not validator.is_valid(course)
