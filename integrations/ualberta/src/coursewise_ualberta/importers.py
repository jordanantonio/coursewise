"""Local, schema-validated imports for program and section records:

uv run python -m coursewise_ualberta.importers programs|sections SOURCE.json [--out DIR]

Reads a hand-prepared JSON array, validates every record against its schema in
packages/core/schema/, drops exact duplicates, sorts, and writes programs.json or sections.json
into integrations/ualberta/data/ (git-ignored: real data never goes in the repo, ADR-0003).
"""

import argparse
import csv
import json
import math
import sys
from datetime import date
from pathlib import Path
from tempfile import NamedTemporaryFile

from jsonschema import Draft202012Validator

from coursewise_ualberta.fetch import PoliteFetcher
from coursewise_ualberta.pipeline import INTEGRATION, REUSE_TERMS
from coursewise_ualberta.schedules import sections_from_page

SCHEMAS = INTEGRATION.parents[1] / "packages/core/schema"
DATA = INTEGRATION / "data"


class InvalidRecords(ValueError):
    """Raised when a source file holds invalid records; the message lists every problem."""


def _calendar_rows(source):
    programs = {}
    with source.open(newline="", encoding="utf-8-sig") as file:
        reader = csv.DictReader(file)
        for row in reader:
            try:
                meta = {
                    field: row[field].strip()
                    for field in (
                        "id",
                        "calendarYear",
                        "title",
                        "officialUrl",
                        "wording",
                        "allocation",
                    )
                }
                raw_total = (row.get("totalUnits") or "").strip()
                if raw_total:
                    total_units = float(raw_total)
                    if not math.isfinite(total_units) or total_units < 0:
                        raise ValueError(
                            "totalUnits must be a non-negative finite number"
                        )
                    meta["totalUnits"] = total_units
                key = meta["id"], meta["calendarYear"]
                program = programs.setdefault(key, meta | {"groups": []})
                if any(program.get(k) != v for k, v in meta.items()) or (
                    "totalUnits" in program and "totalUnits" not in meta
                ):
                    raise ValueError("inconsistent program metadata")
                group = {field: row[field].strip() for field in ("kind", "label")}
                group["id"] = row["groupId"].strip()
                if any(g["id"] == group["id"] for g in program["groups"]):
                    raise ValueError("duplicate groupId")
                if group["kind"] == "manual":
                    group["text"] = row["text"].strip()
                else:
                    codes = [
                        c.strip()
                        for c in (row.get("courses") or "").split("|")
                        if c.strip()
                    ]
                    if group["kind"] == "all":
                        group["courses"] = codes
                    elif group["kind"] in ("cap", "units"):
                        units = float(row["units"])
                        if not math.isfinite(units):
                            raise ValueError("unit threshold must be finite")
                        group["maxUnits" if group["kind"] == "cap" else "minUnits"] = (
                            units
                        )
                        selector: dict = {}
                        if codes:
                            selector["courses"] = codes
                        subjects = [
                            s.strip()
                            for s in (row.get("subjects") or "").split("|")
                            if s.strip()
                        ]
                        if subjects:
                            selector["subjects"] = subjects
                        for level_field in ("minLevel", "maxLevel"):
                            raw_level = (row.get(level_field) or "").strip()
                            if raw_level:
                                selector[level_field] = int(raw_level)
                        exclude = [
                            c.strip()
                            for c in (row.get("excludeCourses") or "").split("|")
                            if c.strip()
                        ]
                        if exclude:
                            selector["excludeCourses"] = exclude
                        if not selector:
                            raise ValueError(
                                "units/cap group needs courses, subjects, or level bounds"
                            )
                        group["from"] = selector
                    else:
                        raise ValueError("unknown group kind")
                program["groups"].append(group)
            except (AttributeError, KeyError, ValueError) as error:
                raise InvalidRecords(
                    f"{source} line {reader.line_num}: {error}"
                ) from error
    if not programs:
        raise InvalidRecords(f"{source}: no calendar requirements")
    return list(programs.values())


def import_programs(source_path: Path, out_dir: Path = DATA) -> list[dict]:
    records = (
        _calendar_rows(source_path)
        if source_path.suffix.lower() == ".csv"
        else json.loads(source_path.read_text())
    )
    if isinstance(records, list) and (out_dir / "programs.json").exists():
        keys = {
            (p.get("id"), p.get("calendarYear"))
            for p in records
            if isinstance(p, dict)
            and isinstance(p.get("id"), str)
            and isinstance(p.get("calendarYear"), str)
        }
        records += [
            p
            for p in json.loads((out_dir / "programs.json").read_text())
            if (p["id"], p["calendarYear"]) not in keys
        ]
    return _import(
        records,
        source_path,
        out_dir / "programs.json",
        "program.schema.json",
        key=lambda p: (p["id"], p["calendarYear"]),
        check=_unique_group_ids,
    )


def _unique_group_ids(program: dict) -> list[str]:
    seen: set[str] = set()
    problems: list[str] = []
    for i, group in enumerate(program["groups"]):
        group_id = group["id"]
        if group_id in seen:
            problems.append(f"groups/{i}/id: duplicate group id {group_id!r}")
        else:
            seen.add(group_id)
    return problems


def import_sections(source_path: Path, out_dir: Path = DATA) -> list[dict]:
    return _write_sections(json.loads(source_path.read_text()), source_path, out_dir)


def _write_sections(records, source_path, out_dir):
    return _import(
        records,
        source_path,
        out_dir / "sections.json",
        "section.schema.json",
        key=lambda s: (s["id"],),
        check=_meeting_times,
    )


def _meeting_times(section: dict) -> list[str]:
    problems: list[str] = []
    for i, m in enumerate(section["meetings"]):
        if m["endMinutes"] <= m["startMinutes"]:
            problems.append(f"meetings/{i}: endMinutes must be after startMinutes")
        parsed: dict[str, date] = {}
        for field in ("startDate", "endDate"):
            raw = m.get(field)
            if raw is None:
                continue
            try:
                parsed[field] = date.fromisoformat(raw)
            except ValueError:
                problems.append(f"meetings/{i}/{field}: invalid calendar date {raw!r}")
        if (
            "startDate" in parsed
            and "endDate" in parsed
            and parsed["startDate"] > parsed["endDate"]
        ):
            problems.append(f"meetings/{i}: endDate must be on or after startDate")
    return problems


def _import(records, source_path, out_path, schema_name, *, key, check=lambda r: []):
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
    with NamedTemporaryFile(mode="w", dir=out_path.parent, delete=False) as file:
        staged = Path(file.name)
        file.write(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
    staged.replace(out_path)  # atomic: a failed write never leaves a half-written file
    return result


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="python -m coursewise_ualberta.importers")
    parser.add_argument("kind", choices=["programs", "sections", "catalogue-sections"])
    parser.add_argument("source", type=Path, nargs="?")
    parser.add_argument("--out", type=Path, default=DATA)
    args = parser.parse_args(argv)
    run = import_programs if args.kind == "programs" else import_sections
    try:
        if args.kind == "catalogue-sections":
            if args.source:
                parser.error(
                    "catalogue-sections reads courses.json from the output directory"
                )
            source = args.out / "courses.json"
            fetcher = PoliteFetcher(args.out / "cache")
            records = []
            for course in json.loads(source.read_text()):
                records.extend(
                    sections_from_page(
                        course, fetcher.get(course["officialUrls"]["catalogue"])
                    )
                )
            records = _write_sections(records, source, args.out)
            args.kind = "sections"
        elif args.source:
            records = run(args.source, args.out)
        else:
            parser.error("supply a source file")
        (args.out / f"{args.kind}-manifest.json").write_text(
            json.dumps(
                {
                    "schemaVersion": 1,
                    "importedAt": date.today().isoformat(),
                    "reuseTerms": REUSE_TERMS,
                    "recordCount": len(records),
                    "sources": sorted(
                        {r["officialUrl"].split("#")[0] for r in records}
                    ),
                },
                indent=2,
            )
            + "\n"
        )
    except InvalidRecords as error:
        sys.exit(str(error))
    print(f"Wrote {len(records)} {args.kind} to {args.out / f'{args.kind}.json'}")


if __name__ == "__main__":
    main()
