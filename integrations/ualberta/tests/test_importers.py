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
