"""Private, append-only program revisions and a resumable extraction inventory."""

import hashlib
import json
import sqlite3
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlsplit


def now():
    return datetime.now(UTC).isoformat()


def connect(path, readonly=False):
    if readonly:
        db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if version == 0 and not readonly:
        db.executescript(
            "BEGIN;\n" + Path(__file__).with_name("001.sql").read_text() + "\nCOMMIT;"
        )
    elif version != 1:
        raise ValueError(f"Unsupported private database version {version}")
    return db


def revision(document):
    payload = json.dumps(document, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(payload.encode()).hexdigest(), payload


def stage(db, document):
    digest, payload = revision(document)
    key = (document["year"], document["program"]["id"])
    with db:
        existing = db.execute(
            "SELECT document FROM candidate WHERE year=? LIMIT 1", (key[0],)
        ).fetchone()
        if (
            existing
            and urlsplit(json.loads(existing[0])["program"]["url"]).netloc
            != urlsplit(document["program"]["url"]).netloc
        ):
            raise ValueError("Use a separate database for each snapshot origin")
        db.execute(
            "INSERT OR IGNORE INTO candidate VALUES (?,?,?,?,?)",
            (*key, digest, now(), payload),
        )
        db.execute(
            "INSERT OR REPLACE INTO inventory VALUES (?,?,?,NULL)", (*key, digest)
        )
    return digest


def approve(db, year, program, digest):
    with db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(
            "SELECT document FROM candidate JOIN inventory USING(year,program_id,digest) WHERE year=? AND program_id=? AND digest=?",
            (year, program, digest),
        ).fetchone()
        if not row or json.loads(row[0])["issues"]:
            raise ValueError(
                "Approval requires a current revision with no outstanding issues"
            )
        db.execute(
            "INSERT OR IGNORE INTO approved VALUES (?,?,?,?)",
            (year, program, digest, now()),
        )


def latest(db, year):
    rows = db.execute(
        "SELECT program_id,document FROM approved JOIN candidate USING(year,program_id,digest) WHERE year=? ORDER BY approved_at,approved.rowid",
        (year,),
    )
    return {row[0]: json.loads(row[1]) for row in rows}


def changes(before, after, aliases):
    # Edition-specific poids can change. Only reviewed correspondences establish continuity.
    def identity(doc):
        return doc["program"]["title"], doc["program"]["faculty"]

    paired = {}
    for key, doc in before.items():
        if key in aliases:
            target = aliases[key]
            if target not in after:
                raise ValueError(f"Unknown target program in mapping: {target}")
        else:
            matches = [
                other
                for other, value in after.items()
                if identity(value) == identity(doc)
            ]
            if len(matches) > 1:
                raise ValueError(
                    f"Ambiguous program identity for {key}; supply --aliases"
                )
            target = matches[0] if matches else None
        if target is not None:
            if target in paired:
                raise ValueError("Ambiguous cross-year program mapping")
            paired[target] = doc
    removed = [
        key
        for key, doc in before.items()
        if not any(doc is value for value in paired.values())
    ]

    def content(doc):
        return [
            doc["program"]["title"],
            doc["program"]["faculty"],
            doc["types"],
            [(b["headings"], b["text"], b["rule"]) for b in doc["blocks"]],
        ]

    return {
        "added": sorted(after.keys() - paired.keys()),
        "removed": sorted(removed),
        "changed": [
            key
            for key in sorted(after.keys() & paired.keys())
            if content(after[key]) != content(paired[key])
        ],
    }
