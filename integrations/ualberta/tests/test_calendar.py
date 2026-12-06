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


def test_offline_preview_retry_and_import(tmp_path, monkeypatch, capsys):
    import sys

    from coursewise_ualberta.calendar.cli import main

    db = tmp_path / "calendar.sqlite"

    def invoke(cmd, *options, expected=0):
        args = ["ualberta-calendar", cmd, "--db", str(db)]
        if cmd not in {"import", "inspect"}:
            args.extend(
                [
                    "--snapshot",
                    str(FIX / "calendar/snapshot.json"),
                    "--courses",
                    str(FIX / "courses.json"),
                ]
            )
        monkeypatch.setattr(sys, "argv", args + list(options))
        if expected:
            with pytest.raises(SystemExit) as error:
                main()
            assert error.value.code == expected
        else:
            main()
        return json.loads(capsys.readouterr().out)

    assert invoke("preview", expected=1)["discovered"] == 5
    assert not db.exists()
    report = invoke("scrape", expected=1)
    inspected = invoke("inspect", "--program", "1")
    invoke("import", "--program", "1", "--digest", inspected["digest"])
    assert invoke("retry")["programs"] == {}
    assert (
        invoke("preview", "--faculty", "Faculty of Engineering")["programs"]["3"][
            "change"
        ]
        == "unchanged"
    )
    assert report["programs"]["5"]["status"] == "review"


def test_live_transport_requires_documented_permission(tmp_path):
    from coursewise_ualberta.calendar.acquire import CalendarTransport

    snap = Snapshot(FIX / "calendar/snapshot.json", YEAR)
    with pytest.raises(ValueError, match="permission"):
        CalendarTransport(snap, tmp_path)


def test_transport_retries_transient_failures_only(monkeypatch, tmp_path):
    from urllib.error import HTTPError

    from coursewise_ualberta.calendar import acquire

    snap = Snapshot(FIX / "calendar/snapshot.json", YEAR)
    snap.access = "permission-cleared"
    snap.permission = "synthetic grant for injected transport"
    snap.base = snap.base.replace("calendar.example.edu", "calendar.ualberta.ca")
    snap.host = "calendar.ualberta.ca"
    transport = acquire.CalendarTransport(snap, tmp_path)
    attempts = []
    sleeps = []

    def get(url):
        attempts.append(url)
        if len(attempts) < 3:
            raise HTTPError(url, 503, "Busy", {}, None)
        return "ok"

    monkeypatch.setattr(transport.fetcher, "get", get)
    monkeypatch.setattr(acquire.time, "sleep", sleeps.append)
    assert transport.read(snap.base) == "ok"
    assert sleeps == [120, 240]

    def denied(url):
        raise HTTPError(url, 403, "Forbidden", {}, None)

    monkeypatch.setattr(transport.fetcher, "get", denied)
    with pytest.raises(acquire.AccessStopped):
        transport.read(snap.base)


def test_year_diff_uses_program_identity(sample):
    other = {k: dict(v) for k, v in sample.items()}
    other["27"] = other.pop("1")
    other["1"] = dict(
        other.pop("5"), program=sample["5"]["program"] | {"title": "New nursing degree"}
    )
    diff = changes(sample, other, {})
    assert diff == {"added": ["1"], "removed": ["5"], "changed": []}
    assert changes(sample, other, {"5": "1"})["changed"] == ["1"]


def test_partial_index_keeps_failed_program(tmp_path, monkeypatch, capsys):
    import shutil
    import sys

    from coursewise_ualberta.calendar.cli import main

    root = tmp_path / "snapshot"
    shutil.copytree(FIX / "calendar", root)
    (root / "2.html").unlink()
    args = [
        "ualberta-calendar",
        "scrape",
        "--snapshot",
        str(root / "snapshot.json"),
        "--db",
        str(tmp_path / "db"),
        "--courses",
        str(FIX / "courses.json"),
    ]
    monkeypatch.setattr(sys, "argv", args)
    with pytest.raises(SystemExit):
        main()
    report = json.loads(capsys.readouterr().out)
    assert report["discovered"] == 5 and report["programs"]["2"]["status"] == "failed"
    shutil.copyfile(FIX / "calendar/2.html", root / "2.html")
    args[1] = "retry"
    main()
    report = json.loads(capsys.readouterr().out)
    assert (
        list(report["programs"]) == ["2"]
        and report["programs"]["2"]["status"] == "ready"
    )
