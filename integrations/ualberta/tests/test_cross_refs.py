from coursewise_ualberta.cross_refs import missing_references, report


def course(code, rule=None):
    return {"code": code, "rule": rule}


def ref(code):
    return {"kind": "course", "code": code}


COURSES = [
    course("SYN 101"),
    course("SYN 201", ref("SYN 101")),
    course(
        "SYN 301",
        {
            "kind": "all",
            "of": [
                ref("SYN 201"),
                {"kind": "oneOf", "of": [ref("SYN 099"), ref("EXM 130")]},
                {**ref("S Y 200"), "concurrent": True},
            ],
        },
    ),
    course("SYN 302", ref("EXM 130")),
    course("SYN 303", {"kind": "manual", "text": "Consent of the department."}),
    course("SYN 304", {"kind": "exclusion", "codes": ["SYN 304", "EXM 999"]}),
]


def test_missing_codes_split_by_whether_their_subject_is_loaded():
    assert missing_references(COURSES) == (
        {"EXM": ["EXM 130"], "S Y": ["S Y 200"]},
        {"SYN": ["SYN 099"]},
    )


def test_fetched_subjects_without_courses_count_as_loaded():
    assert missing_references(COURSES, ["EXM"]) == (
        {"S Y": ["S Y 200"]},
        {"EXM": ["EXM 130"], "SYN": ["SYN 099"]},
    )


def test_report_names_the_fetch_flag_and_retired_candidates():
    assert report(COURSES) == (
        "Parsed prerequisites cite 3 course codes not in the dataset.\n"
        "Subjects not loaded (fetch with ualberta-fetch --subjects EXM,S_Y):\n"
        "  EXM: EXM 130\n"
        "  S Y: S Y 200\n"
        "Subjects loaded (likely retired or not undergraduate):\n"
        "  SYN: SYN 099"
    )


def test_report_when_nothing_is_missing():
    assert report(COURSES[:2]) == (
        "Every course code in parsed prerequisites is in the dataset."
    )
