import json
from datetime import date
from pathlib import Path

import pytest
from coursewise_ualberta.fetch import Disallowed
from coursewise_ualberta.pipeline import SOURCE, run
from jsonschema import Draft202012Validator

SCHEMA = json.loads(
    (
        Path(__file__).resolve().parents[3] / "packages/core/schema/course.schema.json"
    ).read_text()
)


def course(code, title, career="UGRD", body="No requirements."):
    return f"""<meta name="ua__cat_course" content="{code}">
    <meta name="ua__cat_coursetitle" content="{title}"><meta name="ua__cat_credits" content="3.00">
    <meta name="ua__cat_career" content="{career}">
    <meta name="ua__cat_term" content="Fall Term 2026"><h1>{code}</h1><p>{body}</p>"""


# Synthetic catalogue: made-up subjects and courses.
SITE = {
    f"{SOURCE}/course": '<a href="/catalogue/course/syn">SYN</a><a href="/catalogue/course/exm">EXM</a>',
    f"{SOURCE}/course/syn": '<a href="/catalogue/course/syn/101">x</a>'
    '<a href="/catalogue/course/syn/201">x</a><a href="/catalogue/course/syn/601">x</a>',
    f"{SOURCE}/course/exm": '<a href="/catalogue/course/exm/130">x</a>',
    f"{SOURCE}/course/syn/101": course("SYN 101", "Shapes"),
    f"{SOURCE}/course/syn/201": course(
        "SYN 201", "More Shapes", body="Prerequisite: SYN 101."
    ),
    f"{SOURCE}/course/syn/601": course("SYN 601", "Graduate Shapes", career="GRAD"),
    f"{SOURCE}/course/exm/130": course("EXM 130", "Examples"),
}


class FakeFetcher:
    def __init__(self, site):
        self.site = site
        self.fetched = []

    def get(self, url):
        self.fetched.append(url)
        if url not in self.site:
            raise Disallowed(url)
        return self.site[url]


def read(out_dir):
    return (
        json.loads((out_dir / "courses.json").read_text()),
        json.loads((out_dir / "manifest.json").read_text()),
    )


def test_writes_schema_valid_undergraduate_courses(tmp_path):
    run(FakeFetcher(SITE), tmp_path, today=date(2026, 9, 1))
    courses, _ = read(tmp_path)
    assert [c["code"] for c in courses] == ["EXM 130", "SYN 101", "SYN 201"]
    validator = Draft202012Validator(SCHEMA)
    for c in courses:
        validator.validate(c)
    assert courses[2]["prerequisiteWording"] == "Prerequisite: SYN 101."
    assert courses[2]["rule"] is None


def test_writes_a_manifest_recording_source_date_and_reuse_terms(tmp_path):
    run(FakeFetcher(SITE), tmp_path, today=date(2026, 9, 1))
    _, manifest = read(tmp_path)
    assert manifest["schemaVersion"] == 1
    assert manifest["source"] == "https://apps.ualberta.ca/catalogue"
    assert manifest["fetchedAt"] == "2026-09-01"
    assert manifest["calendarYear"] == "2026-27"
    assert "not for redistribution" in manifest["reuseTerms"]
    assert manifest["courseCount"] == 3


def test_parse_step_turns_wording_into_rules(tmp_path):
    def parse(wording):
        return {"kind": "manual", "text": f"parsed: {wording}"}

    run(FakeFetcher(SITE), tmp_path, today=date(2026, 9, 1), parse=parse)
    courses, _ = read(tmp_path)
    by_code = {c["code"]: c for c in courses}
    assert by_code["SYN 201"]["rule"] == {
        "kind": "manual",
        "text": "parsed: Prerequisite: SYN 101.",
    }
    assert by_code["SYN 101"]["rule"] is None  # no wording, nothing to parse


def test_subjects_option_limits_the_crawl(tmp_path):
    fetcher = FakeFetcher(SITE)
    run(fetcher, tmp_path, today=date(2026, 9, 1), subjects=["EXM"])
    courses, _ = read(tmp_path)
    assert [c["code"] for c in courses] == ["EXM 130"]
    assert not any("/syn" in url for url in fetcher.fetched)


def test_pages_robots_forbids_are_skipped(tmp_path):
    site = {k: v for k, v in SITE.items() if not k.endswith("/syn/101")}
    run(FakeFetcher(site), tmp_path, today=date(2026, 9, 1))
    courses, _ = read(tmp_path)
    assert [c["code"] for c in courses] == ["EXM 130", "SYN 201"]


def test_fix_list_overrides_the_parser_by_course_code(tmp_path):
    fix = {"kind": "manual", "text": "Hand-written synthetic rule"}
    (tmp_path / "fixes.json").write_text(json.dumps({"SYN 201": fix}))
    run(
        FakeFetcher(SITE),
        tmp_path,
        today=date(2026, 9, 1),
        parse=lambda wording: {"kind": "course", "code": "EXM 130"},
    )
    courses, _ = read(tmp_path)
    assert {c["code"]: c for c in courses}["SYN 201"]["rule"] == fix


def test_fix_list_entries_must_match_the_rule_schema(tmp_path):
    (tmp_path / "fixes.json").write_text(json.dumps({"SYN 201": {"kind": "maybe"}}))
    with pytest.raises(ValueError, match="SYN 201"):
        run(FakeFetcher(SITE), tmp_path, today=date(2026, 9, 1))


def test_reports_all_discovered_course_page_outcomes(tmp_path, capsys):
    subject = f"{SOURCE}/course/syn"
    site = dict(SITE)
    for number in (102, 103, 104):
        site[subject] += f'<a href="{subject}/{number}">x</a>'
    site[f"{subject}/102"] = ""
    site[f"{subject}/103"] = '<meta name="ua__cat_career" content="UGRD">'
    site[f"{subject}/104"] = course("SYN 104", "")
    del site[f"{subject}/101"]

    courses = run(FakeFetcher(site), tmp_path, today=date(2026, 9, 1), subjects=["SYN"])

    assert [c["code"] for c in courses] == ["SYN 201"]
    assert (
        "Discovered 6 course pages: 1 written, 1 without undergraduate designation, "
        "1 blocked by robots.txt, 3 invalid."
    ) in capsys.readouterr().err


def test_subject_run_merges_legacy_data_and_replaces_selected_subject(tmp_path):
    day = date(2026, 9, 1)
    run(FakeFetcher(SITE), tmp_path, today=day)
    original, manifest = read(tmp_path)
    del manifest["subjects"], manifest["incompleteSubjects"]
    (tmp_path / "manifest.json").write_text(json.dumps(manifest))
    site = dict(SITE)
    site[f"{SOURCE}/course/syn"] = '<a href="/catalogue/course/syn/201">x</a>'
    site[f"{SOURCE}/course/syn/201"] = course("SYN 201", "Changed title")
    for _ in range(2):
        run(FakeFetcher(site), tmp_path, today=day, subjects=["syn"])
        courses, manifest = read(tmp_path)
        assert courses[0] == original[0]
        assert [c["code"] for c in courses] == ["EXM 130", "SYN 201"]
        assert courses[1]["title"] == "Changed title"
        assert manifest["subjects"] == ["EXM", "SYN"]
        assert manifest["courseCount"] == 2


def test_partial_subject_run_preserves_previous_pages_until_success(tmp_path):
    day = date(2026, 9, 1)
    run(FakeFetcher(SITE), tmp_path, today=day, subjects=["SYN"])
    site = dict(SITE)
    del site[f"{SOURCE}/course/syn/101"]
    run(FakeFetcher(site), tmp_path, today=day, subjects=["SYN", "EXM"])
    courses, manifest = read(tmp_path)
    assert [c["code"] for c in courses] == ["EXM 130", "SYN 101", "SYN 201"]
    assert manifest["incompleteSubjects"] == ["SYN"]
    run(FakeFetcher(SITE), tmp_path, today=day, subjects=["SYN"])
    assert read(tmp_path)[1]["incompleteSubjects"] == []


def test_full_run_replaces_prior_subjects(tmp_path):
    day = date(2026, 9, 1)
    run(FakeFetcher(SITE), tmp_path, today=day)
    site = dict(SITE)
    site[f"{SOURCE}/course"] = '<a href="/catalogue/course/exm">EXM</a>'
    run(FakeFetcher(site), tmp_path, today=day)
    courses, manifest = read(tmp_path)
    assert [c["code"] for c in courses] == ["EXM 130"]
    assert manifest["subjects"] == ["EXM"]


def test_unknown_subject_and_incompatible_snapshot_leave_files_intact(tmp_path):
    day = date(2026, 9, 1)
    run(FakeFetcher(SITE), tmp_path, today=day)
    original = read(tmp_path)
    with pytest.raises(ValueError, match="Unknown"):
        run(FakeFetcher(SITE), tmp_path, today=day, subjects=["UNKNOWN"])
    assert read(tmp_path) == original
    original[1]["calendarYear"] = "2025-26"
    (tmp_path / "manifest.json").write_text(json.dumps(original[1]))
    with pytest.raises(ValueError, match="incompatible"):
        run(FakeFetcher(SITE), tmp_path, today=day, subjects=["EXM"])
    assert read(tmp_path) == original


def test_incomplete_full_run_keeps_existing_snapshot(tmp_path):
    day = date(2026, 9, 1)
    run(FakeFetcher(SITE), tmp_path, today=day)
    original = read(tmp_path)
    site = dict(SITE)
    del site[f"{SOURCE}/course/syn"]
    with pytest.raises(ValueError, match="Full crawl incomplete"):
        run(FakeFetcher(site), tmp_path, today=day)
    assert read(tmp_path) == original
    assert not (tmp_path / ".import.lock").exists()


def test_concurrent_import_refuses_to_write(tmp_path):
    fetcher = FakeFetcher(SITE)
    lock = tmp_path / ".import.lock"
    lock.touch()
    with pytest.raises(RuntimeError, match="already locked"):
        run(fetcher, tmp_path, today=date(2026, 9, 1), subjects=["EXM"])
    assert fetcher.fetched == []
    assert list(tmp_path.iterdir()) == [lock]


def test_next_import_finishes_interrupted_manifest_publication(tmp_path):
    day = date(2026, 9, 1)
    run(FakeFetcher(SITE), tmp_path, today=day, subjects=["SYN"])
    pending = tmp_path / ".pending-snapshot"
    pending.mkdir()
    (tmp_path / "manifest.json").rename(pending / "manifest.json")
    (tmp_path / "manifest.json").write_text("{}")
    run(FakeFetcher(SITE), tmp_path, today=day, subjects=["EXM"])
    courses, manifest = read(tmp_path)
    assert len(courses) == manifest["courseCount"] == 3
    assert manifest["subjects"] == ["EXM", "SYN"]
    assert not pending.exists()


def test_follow_missing_fetches_unloaded_prerequisite_subjects(tmp_path):
    site = SITE | {
        f"{SOURCE}/course/syn/201": course(
            "SYN 201", "More Shapes", body="Prerequisite: EXM 130."
        ),
    }
    fetcher = FakeFetcher(site)
    run(
        fetcher,
        tmp_path,
        today=date(2026, 9, 1),
        subjects=["SYN"],
        parse=lambda wording: (
            {"kind": "course", "code": "EXM 130"} if "EXM 130" in wording else None
        ),
        follow_missing=True,
    )
    courses, manifest = read(tmp_path)
    assert [c["code"] for c in courses] == ["EXM 130", "SYN 101", "SYN 201"]
    assert manifest["subjects"] == ["EXM", "SYN"]
