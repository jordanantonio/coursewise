"""Private snapshot ingestion. No network requests or public bundle writes."""

import argparse
import json
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

from ..pipeline import INTEGRATION
from .extract import extract
from .source import Snapshot
from .store import approve, changes, connect, latest, revision, stage


def run(args):
    if args.command == "import":
        with closing(connect(args.db)) as db:
            approve(db, args.year, args.program, args.digest)
        return {"approved": args.digest}
    if args.command == "diff":
        with closing(connect(args.db, True)) as db:
            return changes(
                latest(db, args.previous),
                latest(db, args.year),
                json.loads(args.aliases.read_text()) if args.aliases else {},
            )
    snap = Snapshot(args.snapshot, args.year)
    programs, issues = snap.discover()
    report = {
        "year": args.year,
        "source": snap.base,
        "coverage": "snapshot only",
        "discovered": len(programs),
        "discoveryIssues": issues,
        "programs": {},
    }
    if args.command == "discover":
        return report | {"programs": programs}
    selected = list(programs.values())
    if args.program:
        selected = [programs[args.program]]
    if args.faculty:
        selected = [p for p in selected if p["faculty"] == args.faculty]
        if not selected:
            raise ValueError(f"No programs for faculty {args.faculty}")
    courses = {
        c["code"]
        for c in json.loads(args.courses.read_text())
        if c["calendarYear"] == args.year
    }
    if not courses:
        raise ValueError(f"No course identifiers for {args.year}")
    writable = args.command in {"scrape", "retry"}
    db = (
        connect(args.db)
        if writable
        else connect(args.db, True)
        if args.db.exists()
        else None
    )
    try:
        for p in selected:
            key = (args.year, p["id"])
            old = (
                db.execute(
                    "SELECT digest,error FROM inventory WHERE year=? AND program_id=?",
                    key,
                ).fetchone()
                if db
                else None
            )
            if args.command == "retry" and old and not old["error"]:
                continue
            try:
                doc = extract(snap, p, courses)
                digest, _ = revision(doc)
                if writable:
                    stage(db, doc)
                report["programs"][p["id"]] = {
                    "title": p["title"],
                    "digest": digest,
                    "change": "new"
                    if not old
                    else "unchanged"
                    if old["digest"] == digest
                    else "updated",
                    "status": "review" if doc["issues"] else "ready",
                    "review": doc["issues"],
                }
            except (OSError, KeyError, ValueError) as error:
                if writable:
                    with db:
                        db.execute(
                            "INSERT OR REPLACE INTO inventory VALUES (?,?,NULL,?)",
                            (*key, str(error)),
                        )
                report["programs"][p["id"]] = {
                    "title": p["title"],
                    "status": "failed",
                    "error": str(error),
                }
    finally:
        if db:
            db.close()
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    for name in (
        "discover",
        "scrape",
        "retry",
        "validate",
        "preview",
        "import",
        "diff",
    ):
        cmd = sub.add_parser(name)
        cmd.add_argument("--year", default="2026-27")
        cmd.add_argument(
            "--db", type=Path, default=INTEGRATION / "data/calendar/private.sqlite"
        )
        if name == "import":
            cmd.add_argument("--program", required=True)
            cmd.add_argument("--digest", required=True)
        elif name == "diff":
            cmd.add_argument("--previous", required=True)
            cmd.add_argument("--aliases", type=Path)
        else:
            cmd.add_argument("--snapshot", required=True, type=Path)
            if name != "discover":
                cmd.add_argument(
                    "--courses", type=Path, default=INTEGRATION / "data/courses.json"
                )
                group = cmd.add_mutually_exclusive_group()
                group.add_argument("--program")
                group.add_argument("--faculty")
    args = parser.parse_args()
    try:
        report = run(args)
    except (OSError, ValueError, KeyError, sqlite3.Error) as e:
        parser.exit(2, f"Calendar ingestion: {e}\n")
    print(json.dumps(report, indent=2))
    if report.get("discoveryIssues") or any(
        p.get("status") in {"failed", "review"}
        for p in report.get("programs", {}).values()
    ):
        sys.exit(1)
