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
        # The last "or" may extend the "one of" list or stand apart from it.
        "SYN 101 and one of EXM 130 or EXM 140, or consent of the Department.",
        "EXM 130 or SYN 101 and one of SYN 102 or EXM 140.",
        "SYN 101 or EXM 130, or SYN 102 and EXM 140.",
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
        ("Prerequisites: SYN 101; or EXM 130.", {"kind": "oneOf", "of": [SYN, EXM]}),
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


SYN102 = {"kind": "course", "code": "SYN 102"}
EXM140 = {"kind": "course", "code": "EXM 140"}
EXM_ONE_OF = {"kind": "oneOf", "of": [EXM, EXM140]}
CONSENT_DEPT = {"kind": "manual", "text": "Consent of the department"}


def high_school(name):
    return {"kind": "manual", "text": f"{name} (high school)"}


# Synthetic wording in the shapes the CMPUT, MATH and STAT pages use, written fresh.
@pytest.mark.parametrize(
    ("wording", "rule"),
    [
        (
            "Prerequisites for each section may differ and are defined by the instructor in the course outline.",
            {
                "kind": "manual",
                "text": "Prerequisites vary by section: see the course outline",
            },
        ),
        ("Prerequisite or corequisite: EXM 130.", EXM | {"concurrent": True}),
        ("Prerequisite : SYN 101.", SYN),
        (
            "SYN 101 and 102, or EXM 130.",
            {"kind": "oneOf", "of": [{"kind": "all", "of": [SYN, SYN102]}, EXM]},
        ),
        (
            "SYN 101, or SYN 102 and one of EXM 130 or 140.",
            {"kind": "oneOf", "of": [SYN, {"kind": "all", "of": [SYN102, EXM_ONE_OF]}]},
        ),
        (
            "SYN 101 and one of EXM 130 or 140.",
            {"kind": "all", "of": [SYN, EXM_ONE_OF]},
        ),
        (
            "SYN 101, one of EXM 130 or 140, and SYN 102.",
            {"kind": "all", "of": [SYN, EXM_ONE_OF, SYN102]},
        ),
        (
            "One of SYN 101 or 102, and either EXM 130 or EXM 140.",
            {"kind": "all", "of": [{"kind": "oneOf", "of": [SYN, SYN102]}, EXM_ONE_OF]},
        ),
        (
            "At least one of EXM 130, 140, or equivalent.",
            {
                "kind": "oneOf",
                "of": [
                    EXM,
                    EXM140,
                    {
                        "kind": "manual",
                        "text": "An equivalent course, as judged by the department",
                    },
                ],
            },
        ),
        (
            "One of SYN 101, E X 210 or EXM 130.",
            {"kind": "oneOf", "of": [SYN, {"kind": "course", "code": "E X 210"}, EXM]},
        ),
        (
            "SYN 101; and permission of the Department.",
            {"kind": "all", "of": [SYN, CONSENT_DEPT]},
        ),
        (
            "A 300-level SYN course and consent of the course coordinator.",
            {
                "kind": "all",
                "of": [
                    {"kind": "manual", "text": "A 300-level SYN course"},
                    {"kind": "manual", "text": "Consent of the course coordinator"},
                ],
            },
        ),
        (
            "Synthetics 30-1 or 30-2, or consent of Department.",
            {
                "kind": "oneOf",
                "of": [
                    high_school("Synthetics 30-1"),
                    high_school("Synthetics 30-2"),
                    CONSENT_DEPT,
                ],
            },
        ),
        (
            "Pure Synthetics 30 and Synthetics 31.",
            {
                "kind": "all",
                "of": [high_school("Pure Synthetics 30"), high_school("Synthetics 31")],
            },
        ),
    ],
)
def test_more_catalogue_wording_shapes(wording, rule):
    assert parse_prerequisite(wording) == rule


EXM150 = {"kind": "course", "code": "EXM 150"}


# Serial-comma lists, "with consent" alternatives and "both", in fresh synthetic wording.
@pytest.mark.parametrize(
    ("wording", "rule"),
    [
        (
            "Prerequisites: SYN 101, 102, EXM 130, or 140.",
            {"kind": "oneOf", "of": [SYN, SYN102, EXM, EXM140]},
        ),
        (
            "Prerequisite: Synthetics 30, 30-1, or 30-2.",
            {
                "kind": "oneOf",
                "of": [
                    high_school("Synthetics 30"),
                    high_school("Synthetics 30-1"),
                    high_school("Synthetics 30-2"),
                ],
            },
        ),
        (
            "SYN 101 and one of EXM 130, 140, or 150.",
            {
                "kind": "all",
                "of": [SYN, {"kind": "oneOf", "of": [EXM, EXM140, EXM150]}],
            },
        ),
        (
            "Prerequisite: One of EXM 130 or EXM 140, or SYN 101 with consent of the Department.",
            {
                "kind": "oneOf",
                "of": [EXM, EXM140, {"kind": "all", "of": [SYN, CONSENT_DEPT]}],
            },
        ),
        (
            "Prerequisite SYN 101, or both SYN 102 and EXM 130.",
            {"kind": "oneOf", "of": [SYN, {"kind": "all", "of": [SYN102, EXM]}]},
        ),
        (
            "Corequisites: SYN 101; EXM 130, 140, or 150.",
            {
                "kind": "all",
                "of": [
                    SYN | {"concurrent": True},
                    {
                        "kind": "oneOf",
                        "of": [r | {"concurrent": True} for r in (EXM, EXM140, EXM150)],
                    },
                ],
            },
        ),
    ],
)
def test_serial_lists_and_qualified_alternatives(wording, rule):
    assert parse_prerequisite(wording) == rule


@pytest.mark.parametrize(
    "wording",
    [
        # Without the serial comma, commas may still mean "and".
        "SYN 101, SYN 102 or EXM 130.",
        # An "and" inside a serial list leaves the grouping unstated.
        "SYN 101, SYN 102, or EXM 130 and EXM 140.",
        # The trailing alternative may replace the "and" or only the list.
        "One of SYN 101 or SYN 102 and one of EXM 130 or EXM 140, or consent of the Department.",
        "One of SYN 101 or SYN 102, or EXM 130 and EXM 140.",
        # Unknown wording around a course stays unparsed.
        "SYN 101 with a passing interview.",
    ],
)
def test_ambiguous_lists_stay_unparsed(wording):
    assert parse_prerequisite(wording) is None


def test_numbered_options_keep_conjunction_inside_each_choice():
    assert parse_prerequisite(
        "Prerequisite: either (1) SYN 101 or (2) EXM 130 and SYN 102."
    ) == {"kind": "oneOf", "of": [SYN, {"kind": "all", "of": [EXM, SYN102]}]}


def test_restricted_enrolment_alternative_needs_manual_check():
    assert parse_prerequisite("Restricted to Synthesis students, or SYN 101.") == {
        "kind": "oneOf",
        "of": [{"kind": "manual", "text": "Restricted to Synthesis students"}, SYN],
    }


def test_level_conditions_without_subject_or_numeric_level():
    assert parse_prerequisite(
        "Any introductory-level Synthesis course, and any 400-level course."
    ) == {
        "kind": "all",
        "of": [
            {"kind": "manual", "text": "Any introductory-level Synthesis course"},
            {"kind": "manual", "text": "Any 400-level course"},
        ],
    }


def test_uppercase_school_subject_repeats_for_bare_number():
    assert parse_prerequisite("Corequisite: MATH 20-1 or 20-2.") == {
        "kind": "oneOf",
        "of": [high_school("MATH 20-1"), high_school("MATH 20-2")],
    }


def test_semicolon_or_separates_complete_alternatives():
    assert parse_prerequisite("EXM 130; or SYN 101, and SYN 102.") == {
        "kind": "oneOf",
        "of": [EXM, {"kind": "all", "of": [SYN, SYN102]}],
    }


def test_joint_approval_keeps_qualifier_and_required_course():
    approval = "permission of the instructor and associate dean, Synthetic Studies"
    manual = {"kind": "manual", "text": approval}
    assert parse_prerequisite(approval) == manual
    assert parse_prerequisite(f"SYN 101, {approval}") == {
        "kind": "all",
        "of": [SYN, manual],
    }


def test_default_subject_expands_leading_bare_course_numbers():
    assert parse_prerequisite(
        "Prerequisites: 101 or 102, and any 300-level Synthetic course.",
        subject="SYN",
    ) == {
        "kind": "all",
        "of": [
            {"kind": "oneOf", "of": [SYN, SYN102]},
            {"kind": "manual", "text": "Any 300-level Synthetic course"},
        ],
    }


def test_parenthetical_recommendation_and_trailing_notes_are_ignored():
    assert parse_prerequisite(
        "Prerequisite: One of SYN 101, 102 or EXM 130. (EXM 140 recommended.)"
    ) == {"kind": "oneOf", "of": [SYN, SYN102, EXM]}
    assert (
        parse_prerequisite(
            "Prerequisite: SYN 101. Notes: (1) Credit cannot be obtained twice."
        )
        == SYN
    )


def test_either_list_or_both_conjunction():
    assert parse_prerequisite(
        "Prerequisites: SYN 101, and either EXM 130, 140 or both 150 and SYN 102."
    ) == {
        "kind": "all",
        "of": [
            SYN,
            {
                "kind": "oneOf",
                "of": [
                    EXM,
                    EXM140,
                    {"kind": "all", "of": [EXM150, SYN102]},
                ],
            },
        ],
    }


def test_prerequisites_depend_on_subject_is_manual():
    assert parse_prerequisite("Prerequisites depend on the subject.") == {
        "kind": "manual",
        "text": "Prerequisites depend on the subject",
    }
