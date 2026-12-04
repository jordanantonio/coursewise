import json
from pathlib import Path

import pytest
from coursewise_ualberta.prerequisites import parse_prerequisite

ROOT = Path(__file__).resolve().parents[3]
COURSES = json.loads((ROOT / "integrations/ualberta/fixtures/courses.json").read_text())
WITH_WORDING = [c for c in COURSES if c["prerequisiteWording"] is not None]


@pytest.mark.parametrize("course", WITH_WORDING, ids=lambda c: c["code"])
def test_fixture_wording_parses_to_its_rule(course):
    assert parse_prerequisite(course["prerequisiteWording"]) == course["rule"]


def test_mixed_and_or_without_grouping_is_not_guessed():
    assert parse_prerequisite("SYN 101 and SYN 102 or EXM 130.") is None


SYN = {"kind": "course", "code": "SYN 101"}
EXM = {"kind": "course", "code": "EXM 130"}


# Synthetic wording in the shapes the real catalogue uses, written fresh.
@pytest.mark.parametrize(
    ("wording", "rule"),
    [
        ("Prerequisite: SYN 101.", SYN),
        ("Prerequisites: SYN 101 and EXM 130.", {"kind": "all", "of": [SYN, EXM]}),
        (
            "SYN 101, 102 or EXM 130.",
            {"kind": "oneOf", "of": [SYN, {"kind": "course", "code": "SYN 102"}, EXM]},
        ),
    ],
)
def test_catalogue_wording_shapes(wording, rule):
    assert parse_prerequisite(wording) == rule
