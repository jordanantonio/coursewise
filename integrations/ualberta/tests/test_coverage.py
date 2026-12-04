from coursewise_ualberta.coverage import report


def course(code, wording):
    return {"code": code, "prerequisiteWording": wording}


def test_report_gives_the_parsed_share_and_lists_failures_with_wording():
    courses = [
        course("SYN 101", None),
        course("SYN 201", "SYN 101."),
        course("SYN 301", "Approval of the synthetic committee."),
        course("SYN 302", "A hand-fixed synthetic sentence."),
        course("SYN 303", "SYN 201 or EXM 130."),
    ]
    fixes = {"SYN 302": {"kind": "manual", "text": "Fixed"}}
    assert report(courses, fixes) == (
        "Parsed 2 of 4 courses with prerequisite wording (50.0%).\n"
        "Fix list covers 1 more: 3 of 4 (75.0%).\n"
        "\n"
        "Not parsed (1):\n"
        "SYN 301: Approval of the synthetic committee."
    )


def test_report_handles_no_wording():
    assert report([course("SYN 101", None)], {}).startswith(
        "Parsed 0 of 0 courses with prerequisite wording (0.0%)."
    )
