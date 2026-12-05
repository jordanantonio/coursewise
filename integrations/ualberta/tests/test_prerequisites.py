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


@pytest.mark.parametrize(
    "wording",
    [
        "SYN 101 and SYN 102 or EXM 130.",
        # Commas here may mean "and": without "one of", don't guess.
        "SYN 101, SYN 102 or EXM 130.",
    ],
)
def test_mixed_and_or_without_grouping_is_not_guessed(wording):
    assert parse_prerequisite(wording) is None


SYN = {"kind": "course", "code": "SYN 101"}
EXM = {"kind": "course", "code": "EXM 130"}


# Synthetic wording in the shapes the real catalogue uses, written fresh.
@pytest.mark.parametrize(
    ("wording", "rule"),
    [
        ("Prerequisite: SYN 101.", SYN),
        (
            "Prerequisites: SYN 101; and one of EXM 130 or 140.",
            {
                "kind": "all",
                "of": [
                    SYN,
                    {
                        "kind": "oneOf",
                        "of": [EXM, {"kind": "course", "code": "EXM 140"}],
                    },
                ],
            },
        ),
        ("Prerequisites: SYN 101; or EXM 130.", None),
        ("Prerequisites: SYN 101 and EXM 130.", {"kind": "all", "of": [SYN, EXM]}),
        (
            "One of SYN 101, 102, or EXM 130.",
            {"kind": "oneOf", "of": [SYN, {"kind": "course", "code": "SYN 102"}, EXM]},
        ),
        (
            "Prerequisite: SYN 101. Corequisite: EXM 130 or 135.",
            {
                "kind": "all",
                "of": [
                    SYN,
                    {
                        "kind": "oneOf",
                        "of": [
                            EXM | {"concurrent": True},
                            {"kind": "course", "code": "EXM 135", "concurrent": True},
                        ],
                    },
                ],
            },
        ),
        (
            "Pre- or co-requisites: EXM 130.",
            EXM | {"concurrent": True},
        ),
        (
            "Corequisite: third-year standing or EXM 130.",
            {
                "kind": "oneOf",
                "of": [
                    {"kind": "manual", "text": "Third-year standing"},
                    EXM | {"concurrent": True},
                ],
            },
        ),
        (
            # Coreq wording we can't parse is still one check-yourself line.
            "Prerequisite: SYN 101. Corequisite: EXM 130 and 135 or SYN 102.",
            {
                "kind": "all",
                "of": [
                    SYN,
                    {
                        "kind": "manual",
                        "text": "Take earlier or at the same time: EXM 130 and EXM 135 or SYN 102",
                    },
                ],
            },
        ),
        (
            "SYN 101 or SY NX 210.",
            {"kind": "oneOf", "of": [SYN, {"kind": "course", "code": "SY NX 210"}]},
        ),
        (
            "SYN 101 or consent of Instructor.",
            {
                "kind": "oneOf",
                "of": [SYN, {"kind": "manual", "text": "Consent of the instructor"}],
            },
        ),
        (
            "4th year standing.",
            {"kind": "manual", "text": "4th year standing"},
        ),
        (
            "SYN 101 and one 300-level SYN course.",
            {
                "kind": "all",
                "of": [SYN, {"kind": "manual", "text": "One 300-level SYN course"}],
            },
        ),
        (
            "Synthetics 30-1 or equivalent.",
            {
                "kind": "oneOf",
                "of": [
                    {"kind": "manual", "text": "Synthetics 30-1 (high school)"},
                    {
                        "kind": "manual",
                        "text": "An equivalent course, as judged by the department",
                    },
                ],
            },
        ),
    ],
)
def test_catalogue_wording_shapes(wording, rule):
    assert parse_prerequisite(wording) == rule
