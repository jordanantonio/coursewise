"""Local, schema-validated imports for program and section records:

uv run python -m coursewise_ualberta.importers programs|sections SOURCE.json [--out DIR]

Reads a hand-prepared JSON array, validates every record against its schema in
packages/core/schema/, drops exact duplicates, sorts, and writes programs.json or sections.json
into integrations/ualberta/data/ (git-ignored: real data never goes in the repo, ADR-0003).
"""

import argparse
import json
import sys
from pathlib import Path

from jsonschema import Draft202012Validator

from coursewise_ualberta.pipeline import INTEGRATION

SCHEMAS = INTEGRATION.parents[1] / "packages/core/schema"
DATA = INTEGRATION / "data"


class InvalidRecords(ValueError):
    """Raised when a source file holds invalid records; the message lists every problem."""


def import_programs(source_path: Path, out_dir: Path = DATA) -> list[dict]:
    return _import(
        source_path,
        out_dir / "programs.json",
        "program.schema.json",
        key=lambda p: (p["id"], p["calendarYear"]),
    )


def import_sections(source_path: Path, out_dir: Path = DATA) -> list[dict]:
    return _import(
        source_path,
        out_dir / "sections.json",
        "section.schema.json",
        key=lambda s: (s["id"],),
        check=_meeting_times,
    )


def _meeting_times(section: dict) -> list[str]:
    return [
        f"meetings/{i}: endMinutes must be after startMinutes"
        for i, m in enumerate(section["meetings"])
        if m["endMinutes"] <= m["startMinutes"]
    ]


def _import(source_path, out_path, schema_name, *, key, check=lambda r: []):
    records = json.loads(Path(source_path).read_text())
    if not isinstance(records, list):
        raise InvalidRecords(f"{source_path}: expected a JSON array of records")
    validator = Draft202012Validator(json.loads((SCHEMAS / schema_name).read_text()))
    errors = []
    by_key: dict[tuple, dict] = {}
    for i, record in enumerate(records):
        problems = [
            f"{'/'.join(map(str, e.absolute_path)) or '(record)'}: {e.message}"
            for e in sorted(validator.iter_errors(record), key=lambda e: e.json_path)
        ]
        problems = problems or check(record)
        if not problems:
            k = key(record)
            if k in by_key and by_key[k] != record:
                problems = [f"duplicate key {k} with different contents"]
            by_key.setdefault(k, record)
        errors += [f"record {i}: {p}" for p in problems]
    if errors:
        raise InvalidRecords(
            f"{source_path}: {len(errors)} problem(s)\n" + "\n".join(errors)
        )
    result = [by_key[k] for k in sorted(by_key)]
    out_path.parent.mkdir(parents=True, exist_ok=True)
    staged = out_path.with_suffix(".json.tmp")
    staged.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
    staged.replace(out_path)  # atomic: a failed write never leaves a half-written file
    return result


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="python -m coursewise_ualberta.importers")
    parser.add_argument("kind", choices=["programs", "sections"])
    parser.add_argument("source", type=Path)
    parser.add_argument("--out", type=Path, default=DATA)
    args = parser.parse_args(argv)
    run = import_programs if args.kind == "programs" else import_sections
    try:
        records = run(args.source, args.out)
    except InvalidRecords as error:
        sys.exit(str(error))
    print(f"Wrote {len(records)} {args.kind} to {args.out / f'{args.kind}.json'}")


if __name__ == "__main__":
    main()
