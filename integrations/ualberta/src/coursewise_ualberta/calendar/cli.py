"""Private calendar ingestion from local snapshots or explicitly permitted sources."""

import argparse
import json
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

from ..pipeline import INTEGRATION
from .acquire import AccessStopped, CalendarTransport
from .extract import extract
from .source import Snapshot
from .store import approve, changes, connect, latest, revision, stage


def run(args):
    if args.command == "years":
        return {"years": sorted(json.loads(args.snapshot.read_text())["editions"])}
    if args.command == "inspect":
        with closing(connect(args.db, True)) as db:
            row = db.execute(
                "SELECT candidate.* FROM inventory JOIN candidate USING(year,program_id,digest) WHERE year=? AND program_id=?",
                (args.year, args.program),
            ).fetchone()
            if not row:
                raise ValueError("No current candidate")
            return {
                "digest": row["digest"],
                "extractedAt": row["extracted_at"],
                "document": json.loads(row["document"]),
            }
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
    if args.live:
        snap.transport = CalendarTransport(
            snap, INTEGRATION / "data/calendar/cache", args.refresh
        )
    elif args.refresh:
        raise ValueError("--refresh requires --live")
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
                if old and old["digest"] and args.command == "preview":
                    row = db.execute(
                        "SELECT document FROM candidate WHERE year=? AND program_id=? AND digest=?",
                        (*key, old["digest"]),
                    ).fetchone()
                    previous = json.loads(row[0])
                else:
                    previous = None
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
                if args.command == "preview" and (not old or old["digest"] != digest):
                    report["programs"][p["id"]]["before"] = previous
                    report["programs"][p["id"]]["after"] = doc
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
        "years",
        "inspect",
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
        if name == "years":
            cmd.add_argument("--snapshot", type=Path, required=True)
        elif name == "inspect":
            cmd.add_argument("--program", required=True)
        elif name == "import":
            cmd.add_argument("--program", required=True)
            cmd.add_argument("--digest", required=True)
        elif name == "diff":
            cmd.add_argument("--previous", required=True)
            cmd.add_argument("--aliases", type=Path)
        else:
            cmd.add_argument("--snapshot", required=True, type=Path)
            cmd.add_argument(
                "--live",
                action="store_true",
                help="Use a documented automated-access grant for missing snapshot pages",
            )
            cmd.add_argument(
                "--refresh", action="store_true", help="Refresh downloaded pages"
            )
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
    except (AccessStopped, OSError, ValueError, KeyError, sqlite3.Error) as e:
        parser.exit(2, f"Calendar ingestion: {e}\n")
    print(json.dumps(report, indent=2))
    if report.get("discoveryIssues") or any(
        p.get("status") in {"failed", "review"}
        for p in report.get("programs", {}).values()
    ):
        sys.exit(1)
