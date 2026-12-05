import json
from pathlib import Path

import pytest
from coursewise_ualberta.calendar.extract import extract
from coursewise_ualberta.calendar.rules import normalize
from coursewise_ualberta.calendar.source import Snapshot
from coursewise_ualberta.calendar.store import approve, changes, connect, latest, stage

FIX = Path(__file__).resolve().parents[1] / "fixtures"
YEAR = "2026-27"


@pytest.fixture
def sample():
    snapshot = Snapshot(FIX / "calendar/snapshot.json", YEAR)
    programs, warnings = snapshot.discover()
    assert not warnings
    assert len(programs) == 5
    codes = {c["code"] for c in json.loads((FIX / "courses.json").read_text())}
    return {key: extract(snapshot, p, codes) for key, p in programs.items()}


def test_all_structures(sample):
    assert {k for k, doc in sample.items() if doc["issues"]} == {"5"}
    assert "Clinical placements" in sample["5"]["issues"][0]
    docs = [[b["rule"] for b in doc["blocks"]] for doc in sample.values()]
    assert any(
        r["kind"] == "all" and r["children"][1]["kind"] == "any" for r in docs[0]
    )
    assert {
        "kind": "recommended",
        "children": [{"kind": "course", "code": "EXM 130"}],
    } in docs[1]
    assert any(r["kind"] == "exclusive" for r in docs[2])
    assert any(r["kind"] == "conditional" for r in docs[3])
    assert all(sum(r["kind"] == "reference" for r in rules) == 2 for rules in docs)
    assert all(any(r["kind"] == "gpa" for r in rules) for rules in docs)


def test_fail_closed_grammar():
    assert normalize("Complete 6 units from CMPUT 300-level or higher courses") == {
        "kind": "units",
        "minUnits": 6,
        "from": {"subjects": ["CMPUT"], "minLevel": 300},
    }
    assert normalize("Complete SYN 101 unless waived")["kind"] == "manual"


def test_immutable_approval_and_review(tmp_path, sample):
    db = connect(tmp_path / "db")
    first = stage(db, sample["1"])
    assert stage(db, sample["1"]) == first
    approve(db, YEAR, "1", first)
    with pytest.raises(ValueError):
        approve(db, YEAR, "5", stage(db, sample["5"]))
    new = sample["1"] | {"year": "2027-28", "types": ["major", "honors"]}
    new_hash = stage(db, new)
    approve(db, "2027-28", "1", new_hash)
    assert changes(latest(db, YEAR), latest(db, "2027-28"), {})["changed"] == ["1"]
    assert latest(db, YEAR)["1"] == sample["1"]
    assert db.execute("select count(*) from candidate").fetchone()[0] == 3
    db.close()


def test_missing_course_is_reported():
    snap = Snapshot(FIX / "calendar/snapshot.json", YEAR)
    programs, _ = snap.discover()
    doc = extract(snap, programs["1"], set())
    assert any("unknown course SYN 101" in issue for issue in doc["issues"])
