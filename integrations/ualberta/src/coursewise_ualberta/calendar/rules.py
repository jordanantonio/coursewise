"""Deterministic whole-clause grammar. Unknown text always survives in the review queue."""

import re

CODE = r"[A-Z]{2,8}(?: [A-Z]{1,5})? \d{3,4}[A-Z]?"


def normalize(text):
    clause = text.rstrip(".")
    exclusion = re.fullmatch(r"(.+ courses), excluding (" + CODE + r")", clause)
    if exclusion:
        base = normalize(exclusion[1])
        if base["kind"] in {"units", "cap"}:
            base["from"]["excludeCourses"] = [exclusion[2]]
            return base
    substitution = re.fullmatch(rf"({CODE}) may be substituted for ({CODE})", clause)
    if substitution:
        return {
            "kind": "any",
            "children": [normalize(substitution[2]), normalize(substitution[1])],
        }
    conditional = re.fullmatch(r"If (.+?), (complete .+)", clause)
    if conditional:
        return {
            "kind": "conditional",
            "condition": conditional[1],
            "children": [normalize("C" + conditional[2][1:])],
        }
    if re.fullmatch(CODE, clause):
        return {"kind": "course", "code": clause}
    for prefix, kind, sep in [
        ("Complete all of ", "all", ", "),
        ("Complete one of ", "any", " or "),
    ]:
        if clause.startswith(prefix):
            codes = clause.removeprefix(prefix).split(sep)
            if all(re.fullmatch(CODE, c) for c in codes):
                return {"kind": kind, "children": [normalize(c) for c in codes]}
    match = re.fullmatch(r"Complete at least (\d+) courses from (.+)", clause)
    if match:
        codes = match[2].split(", ")
        if (
            len(codes) == len(set(codes))
            and 0 < int(match[1]) <= len(codes)
            and all(re.fullmatch(CODE, c) for c in codes)
        ):
            return {
                "kind": "count",
                "minimum": int(match[1]),
                "children": [normalize(c) for c in codes],
            }
    match = re.fullmatch(
        r"Complete (no more than |at least )?(\d+(?:\.\d+)?) (?:credits|units) from ([A-Z]+(?: or [A-Z]+)*)(?: (\d+)-level( or higher)?)? courses",
        clause,
    )
    if match:
        selector = {"subjects": match[3].split(" or ")}
        if match[4]:
            selector["minLevel"] = int(match[4])
            if not match[5]:
                selector["maxLevel"] = int(match[4]) + 99
        cap = match[1] == "no more than "
        return {
            "kind": "cap" if cap else "units",
            "maxUnits" if cap else "minUnits": float(match[2]),
            "from": selector,
        }
    for pattern, kind, field in [
        (r"Total (?:credits|units) required: (\d+(?:\.\d+)?)", "total", "units"),
        (r"Minimum cumulative GPA: (\d+(?:\.\d+)?)", "gpa", "minimum"),
        (r"Complete (\d+) units in residence", "residency", "minUnits"),
    ]:
        if match := re.fullmatch(pattern, clause):
            return {"kind": kind, field: float(match[1])}
    return {"kind": "manual", "reason": "Unrecognized or qualified wording"}


def walk(rule):
    yield rule
    for child in rule.get("children", []):
        yield from walk(child)
