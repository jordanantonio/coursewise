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
            "kind": "substitution",
            "original": substitution[2],
            "alternative": substitution[1],
        }
    # An explicit substitution within a named mandatory clause can be applied directly.
    alternate = re.fullmatch(
        rf"Complete ({CODE}) or its approved substitute ({CODE})", clause
    )
    if alternate:
        return {
            "kind": "any",
            "children": [normalize(alternate[1]), normalize(alternate[2])],
        }
    elective = re.fullmatch(r"Complete (\d+) units of unrestricted electives", clause)
    if elective:
        return {"kind": "units", "minUnits": int(elective[1]), "from": {"minLevel": 0}}
    level = re.fullmatch(
        r"Complete (no more than |at least )?(\d+) units (?:from|at) (\d+)-level( or higher)? courses",
        clause,
    )
    if level:
        selector = {"minLevel": int(level[3])}
        if not level[4]:
            selector["maxLevel"] = int(level[3]) + 99
        if level[1] == "no more than ":
            return {"kind": "cap", "maxUnits": int(level[2]), "from": selector}
        return {"kind": "units", "minUnits": int(level[2]), "from": selector}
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
