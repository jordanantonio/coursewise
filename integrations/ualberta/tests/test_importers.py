import copy
import json
from pathlib import Path

import pytest
from coursewise_ualberta.importers import (
    InvalidRecords,
    import_programs,
    import_sections,
    main,
)

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"
PROGRAMS = json.loads((FIXTURES / "programs.json").read_text())
SECTIONS = json.loads((FIXTURES / "sections.json").read_text())


def write(tmp_path: Path, records) -> Path:
    source = tmp_path / "source.json"
    source.write_text(json.dumps(records))
    return source


def test_imports_programs_sorted_and_deduplicated(tmp_path):
    out = tmp_path / "data"
    source = write(tmp_path, [*reversed(PROGRAMS), PROGRAMS[0]])
    result = import_programs(source, out)
    keys = [(p["id"], p["calendarYear"]) for p in result]
    assert keys == sorted({(p["id"], p["calendarYear"]) for p in PROGRAMS})
    assert json.loads((out / "programs.json").read_text()) == result


def test_imports_sections_sorted_and_deduplicated(tmp_path):
    out = tmp_path / "data"
    result = import_sections(write(tmp_path, [*reversed(SECTIONS), SECTIONS[1]]), out)
    assert [s["id"] for s in result] == sorted(s["id"] for s in SECTIONS)
    assert json.loads((out / "sections.json").read_text()) == result


def test_output_is_deterministic(tmp_path):
    first = import_sections(write(tmp_path, SECTIONS), tmp_path / "a")
    second = import_sections(write(tmp_path, SECTIONS[::-1]), tmp_path / "b")
    assert first == second
    assert (tmp_path / "a/sections.json").read_bytes() == (
        tmp_path / "b/sections.json"
    ).read_bytes()


def test_rejects_schema_errors_with_record_index(tmp_path):
    bad = copy.deepcopy(SECTIONS[:2])
    bad[1]["component"] = "WORKSHOP"
    del bad[1]["officialUrl"]
    with pytest.raises(InvalidRecords) as error:
        import_sections(write(tmp_path, bad), tmp_path / "data")
    message = str(error.value)
    assert "2 problem(s)" in message
    assert "record 1: component: 'WORKSHOP' is not one of" in message
    assert "record 1: (record): 'officialUrl' is a required property" in message
    assert "record 0" not in message
    assert not (tmp_path / "data/sections.json").exists()


def test_rejects_meetings_that_end_before_they_start(tmp_path):
    bad = copy.deepcopy(SECTIONS[0])
    bad["meetings"] = [
        {"days": ["Mon"], "startMinutes": 600, "endMinutes": 650},
        {"days": ["Tue"], "startMinutes": 700, "endMinutes": 700},
    ]
    with pytest.raises(
        InvalidRecords, match=r"record 0: meetings/1: endMinutes must be after"
    ):
        import_sections(write(tmp_path, [bad]), tmp_path / "data")


@pytest.mark.parametrize("bad_date", ["2026-13-01", "2026-02-30"])
def test_rejects_meetings_with_invalid_calendar_dates(tmp_path, bad_date):
    bad = copy.deepcopy(SECTIONS[0])
    bad["meetings"] = [
        {
            "days": ["Mon"],
            "startMinutes": 600,
            "endMinutes": 650,
            "startDate": bad_date,
            "endDate": "2026-12-01",
        }
    ]
    with pytest.raises(InvalidRecords, match=r"record 0: meetings/0/startDate"):
        import_sections(write(tmp_path, [bad]), tmp_path / "data")


def test_rejects_meetings_with_inverted_date_range(tmp_path):
    bad = copy.deepcopy(SECTIONS[0])
    bad["meetings"] = [
        {
            "days": ["Mon"],
            "startMinutes": 600,
            "endMinutes": 650,
            "startDate": "2026-12-01",
            "endDate": "2026-09-01",
        }
    ]
    with pytest.raises(
        InvalidRecords,
        match=r"record 0: meetings/0: endDate must be on or after startDate",
    ):
        import_sections(write(tmp_path, [bad]), tmp_path / "data")


def test_empty_meetings_are_allowed(tmp_path):
    section = SECTIONS[0] | {"meetings": []}
    assert import_sections(write(tmp_path, [section]), tmp_path / "data") == [section]


def test_rejects_conflicting_duplicates(tmp_path):
    changed = PROGRAMS[0] | {"title": "Bachelor of Synthetic Things"}
    with pytest.raises(InvalidRecords, match=r"record 1: duplicate key"):
        import_programs(write(tmp_path, [PROGRAMS[0], changed]), tmp_path / "data")


def test_rejects_invalid_program(tmp_path):
    bad = PROGRAMS[0] | {"calendarYear": "2026"}
    with pytest.raises(InvalidRecords, match=r"record 0: calendarYear: "):
        import_programs(write(tmp_path, [bad]), tmp_path / "data")


def test_rejects_program_with_duplicate_group_ids_in_json(tmp_path):
    bad = copy.deepcopy(PROGRAMS[0])
    bad["groups"] = [
        {
            "kind": "all",
            "id": "core",
            "label": "Core A",
            "courses": ["SYN 101"],
        },
        {
            "kind": "all",
            "id": "core",
            "label": "Core B",
            "courses": ["SYN 201"],
        },
    ]
    out = tmp_path / "data"
    with pytest.raises(
        InvalidRecords, match=r"record 0: groups/1/id: duplicate group id 'core'"
    ):
        import_programs(write(tmp_path, [bad]), out)
    assert not (out / "programs.json").exists()


def test_rejects_non_array_source(tmp_path):
    with pytest.raises(InvalidRecords, match="expected a JSON array"):
        import_programs(write(tmp_path, PROGRAMS[0]), tmp_path / "data")


def test_failed_import_keeps_previous_output(tmp_path):
    out = tmp_path / "data"
    import_programs(write(tmp_path, PROGRAMS), out)
    before = (out / "programs.json").read_text()
    with pytest.raises(InvalidRecords):
        import_programs(write(tmp_path, [{"id": "x"}]), out)
    assert (out / "programs.json").read_text() == before


def test_cli_writes_and_reports(tmp_path, capsys):
    main(["sections", str(write(tmp_path, SECTIONS)), "--out", str(tmp_path / "data")])
    assert f"Wrote {len(SECTIONS)} sections" in capsys.readouterr().out


def test_cli_exits_with_errors(tmp_path):
    with pytest.raises(SystemExit, match="record 0"):
        main(["programs", str(write(tmp_path, [{}])), "--out", str(tmp_path / "data")])


def test_calendar_csv_import_preserves_previous_year(tmp_path):
    from csv import writer

    previous = PROGRAMS[0]
    out = tmp_path / "out"
    import_programs(write(tmp_path, [previous]), out)
    source = tmp_path / "requirements.csv"
    with source.open("w", newline="") as file:
        rows = writer(file)
        rows.writerow(
            [
                "id",
                "calendarYear",
                "title",
                "officialUrl",
                "wording",
                "allocation",
                "groupId",
                "kind",
                "label",
                "units",
                "courses",
                "text",
            ]
        )
        metadata = [
            previous["id"],
            "2030-31",
            "Synthetic Minor",
            "https://calendar.example.edu/minor",
            "Minor requirements",
            "exclusive",
        ]
        rows.writerow(metadata + ["core", "all", "Core", "", "SYN 101|EXM 130", ""])
        rows.writerow(
            metadata + ["electives", "units", "Electives", 6, "SYN 201|SYN 202", ""]
        )
        rows.writerow(metadata + ["limit", "cap", "Limit", 3, "SYN 301", ""])
        rows.writerow(
            metadata
            + ["review", "manual", "Portfolio", "", "", "Submit a synthetic portfolio"]
        )
    old, new = import_programs(source, out)
    assert old == previous
    assert new["groups"][0]["courses"] == ["SYN 101", "EXM 130"]
    assert new["groups"][1]["minUnits"] == 6
    assert new["groups"][2]["maxUnits"] == 3
    assert new["groups"][3]["text"] == "Submit a synthetic portfolio"


def test_catalogue_sections_keep_term_and_meetings_together(capsys):
    from coursewise_ualberta.schedules import sections_from_page

    course = {
        "code": "SYN 101",
        "officialUrls": {"catalogue": "https://courses.example.edu/syn"},
        "calendarYear": "2030-31",
    }
    row = """<tr><td data-card-title="Section">LECTURE A1<br>(111)<a>Download</a></td>
    <td data-card-title="Class times"><div class="row">2030-09-01 - 2030-12-01 (TR) 11:30 - 12:20</div></td></tr>"""

    def term(label, rows):
        return f'<h2 id="{label.split()[0]}">{label}</h2><table><tbody>{rows}</tbody></table>'

    html = (
        '<meta name="ua__cat_course" content="SYN 101">'
        + term("Fall Term 2030", row)
        + term("Winter Term 2031", row.replace("111", "222"))
        + term("Spring Term 2031", row + row.replace("LECTURE", "UNKNOWN"))
        + term("Fall Term 2029", row)
    )
    section, winter = sections_from_page(course, html)
    assert section["id"] == "fall-2030-111"
    assert winter["id"] == "winter-2031-222"
    assert winter["term"] == {"season": "Winter", "year": 2031}
    assert section["term"] == {"season": "Fall", "year": 2030}
    assert section["meetings"] == [
        {
            "days": ["Tue", "Thu"],
            "startMinutes": 690,
            "endMinutes": 740,
            "startDate": "2030-09-01",
            "endDate": "2030-12-01",
        }
    ]
    assert "Skipped SYN 101 Spring 2031" in capsys.readouterr().err


def test_catalogue_sections_parse_multi_slot_rows_and_combined_components():
    from coursewise_ualberta.schedules import sections_from_page

    course = {
        "code": "SYN 201",
        "officialUrls": {"catalogue": "https://courses.example.edu/syn"},
        "calendarYear": "2030-31",
    }
    rows = """
    <tr>
      <td data-card-title="Section">LAB/LECTURE A1<br>(201)</td>
      <td data-card-title="Class times">
        <div class="row">2030-09-01 - 2030-12-01 (MWF) 09:00 - 09:50 2030-09-01 - 2030-12-01 (R) 13:00 - 13:50</div>
      </td>
    </tr>
    <tr>
      <td data-card-title="Section">IND D01<br>(202)</td>
      <td data-card-title="Class times">
        <div class="row">2030-09-01 - 2030-12-01</div>
      </td>
    </tr>
    """
    html = (
        '<meta name="ua__cat_course" content="SYN 201">'
        f'<div><h2 id="fall">Fall Term 2030</h2><table><tbody>{rows}</tbody></table></div>'
    )
    lec, ind = sections_from_page(course, html)
    assert lec["component"] == "LEC"
    assert lec["meetings"] == [
        {
            "days": ["Mon", "Wed", "Fri"],
            "startMinutes": 540,
            "endMinutes": 590,
            "startDate": "2030-09-01",
            "endDate": "2030-12-01",
        },
        {
            "days": ["Thu"],
            "startMinutes": 780,
            "endMinutes": 830,
            "startDate": "2030-09-01",
            "endDate": "2030-12-01",
        },
    ]
    assert ind["component"] == "SEM"
    assert ind["meetings"] == []


def test_catalogue_sections_skip_terms_with_invalid_or_inverted_dates(capsys):
    from coursewise_ualberta.schedules import sections_from_page

    course = {
        "code": "SYN 301",
        "officialUrls": {"catalogue": "https://courses.example.edu/syn301"},
        "calendarYear": "2030-31",
    }
    bad_calendar_row = """<tr><td data-card-title="Section">LECTURE A1<br>(301)</td>
    <td data-card-title="Class times"><div class="row">2030-13-01 - 2030-12-01 (MWF) 09:00 - 09:50</div></td></tr>"""
    inverted_row = """<tr><td data-card-title="Section">LECTURE B1<br>(302)</td>
    <td data-card-title="Class times"><div class="row">2031-04-01 - 2031-01-01 (TR) 11:00 - 12:20</div></td></tr>"""
    html = (
        '<meta name="ua__cat_course" content="SYN 301">'
        f'<h2 id="fall">Fall Term 2030</h2><table><tbody>{bad_calendar_row}</tbody></table>'
        f'<h2 id="winter">Winter Term 2031</h2><table><tbody>{inverted_row}</tbody></table>'
    )
    assert sections_from_page(course, html) == []
    stderr = capsys.readouterr().err
    assert "Skipped SYN 301 Fall 2030" in stderr
    assert "Skipped SYN 301 Winter 2031" in stderr


def test_calendar_csv_supports_total_units_and_subject_level_selectors(tmp_path):
    from csv import writer

    source = tmp_path / "degree.csv"
    with source.open("w", newline="") as file:
        rows = writer(file)
        rows.writerow(
            [
                "id",
                "calendarYear",
                "title",
                "officialUrl",
                "wording",
                "allocation",
                "totalUnits",
                "groupId",
                "kind",
                "label",
                "units",
                "courses",
                "subjects",
                "minLevel",
                "maxLevel",
                "excludeCourses",
                "text",
            ]
        )
        meta = [
            "example/bsc-syn",
            "2030-31",
            "BSc Synthetic Major",
            "https://calendar.example.edu/bsc-syn",
            "120 units overall",
            "exclusive",
            "120",
        ]
        rows.writerow(
            meta
            + [
                "senior",
                "units",
                "Senior SYN",
                "18",
                "",
                "SYN|EXM",
                "300",
                "499",
                "SYN 399",
                "",
            ]
        )
        rows.writerow(
            meta
            + [
                "junior-cap",
                "cap",
                "Junior cap",
                "42",
                "",
                "",
                "100",
                "199",
                "",
                "",
            ]
        )
    (program,) = import_programs(source, tmp_path / "out")
    assert program["totalUnits"] == 120.0
    assert program["groups"][0]["from"] == {
        "subjects": ["SYN", "EXM"],
        "minLevel": 300,
        "maxLevel": 499,
        "excludeCourses": ["SYN 399"],
    }
    assert program["groups"][1]["from"] == {"minLevel": 100, "maxLevel": 199}


def test_calendar_csv_reports_reader_line_number_on_invalid_row(tmp_path):
    from csv import writer

    source = tmp_path / "bad.csv"
    with source.open("w", newline="") as file:
        rows = writer(file)
        rows.writerow(
            [
                "id",
                "calendarYear",
                "title",
                "officialUrl",
                "wording",
                "allocation",
                "groupId",
                "kind",
                "label",
                "units",
                "courses",
                "text",
            ]
        )
        rows.writerow(
            [
                "example/bad",
                "2030-31",
                "Bad",
                "https://calendar.example.edu/bad",
                "Bad",
                "exclusive",
                "g1",
                "bogus",
                "Bogus",
                "",
                "",
                "",
            ]
        )
    with pytest.raises(InvalidRecords, match="line 2: unknown group kind"):
        import_programs(source, tmp_path / "out")
