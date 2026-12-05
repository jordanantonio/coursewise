"""Prerequisite wording -> rule tree (`PrereqRule` in packages/core/schema/course.schema.json).

Rule-based on purpose: wording that doesn't match a known pattern returns None rather than a guess,
so the course page shows the official wording with a "Check yourself" line.
"""

import re

type Rule = dict

SUBJECT = r"[A-Z]{2,6}(?: [A-Z]{1,5})?"  # two-part subjects too, e.g. "SY NX"
COURSE = re.compile(
    rf"({SUBJECT} \d{{3}}[A-Z]?)(?: with a minimum grade of ([A-F][+-]?))?"
)
CONSENT = re.compile(
    r"(?:the )?consent of (?:the )?(department|instructor)", re.IGNORECASE
)
STANDING = re.compile(
    r"(?:first|second|third|fourth|[1-4](?:st|nd|rd|th))[- ]year standing",
    re.IGNORECASE,
)
LEVEL = re.compile(
    r"(?:a|one|any|at least one) \d00[- ]?level [A-Za-z ]+ course", re.IGNORECASE
)
HIGH_SCHOOL = re.compile(r"[A-Z][a-z]+ [123]0(?:-[12])?")
COREQUISITE = re.compile(r"(?:Pre- or co-?|Co-?)requisites?: (.+)", re.IGNORECASE)
EXCLUSION = re.compile(
    rf"Credit cannot be obtained for both ({COURSE.pattern}) and ({COURSE.pattern})"
)


def parse_prerequisite(wording: str) -> Rule | None:
    """Parse official prerequisite wording into a rule, or None if any part isn't understood."""
    sentences = re.split(r"\.\s+", wording.strip().removesuffix("."))
    return _group("all", [_sentence(s) for s in sentences])


def _sentence(text: str) -> Rule | None:
    if m := COREQUISITE.fullmatch(text):
        rest = _expand_shorthand(m.group(1))
        if rule := _requirements(rest):
            return _concurrent(rule)
        # Coreq wording we can't parse stays a line to check by hand, not a whole unparsed course.
        return {"kind": "manual", "text": f"Take earlier or at the same time: {rest}"}
    text = _expand_shorthand(re.sub(r"^Prerequisites?: ", "", text))
    if m := EXCLUSION.fullmatch(text):
        return {"kind": "exclusion", "codes": [m.group(1), m.group(4)]}
    return _requirements(text)


def _requirements(text: str) -> Rule | None:
    return _group(
        "all", [_clause(part) for part in re.split(r", and |; (?:and )?", text)]
    )


def _concurrent(rule: Rule) -> Rule:
    """Marks every course in a corequisite rule as allowed in the same term."""
    if rule["kind"] == "course":
        return rule | {"concurrent": True}
    if "of" in rule:
        return rule | {"of": [_concurrent(r) for r in rule["of"]]}
    return rule


def _expand_shorthand(text: str) -> str:
    """'SYN 101, 102' -> 'SYN 101, SYN 102': a bare number reuses the last subject named."""
    subject = None

    def expand(m: re.Match) -> str:
        nonlocal subject
        subject = m.group(1) or subject
        return f"{subject} {m.group(2)}" if subject else m.group(2)

    return re.sub(rf"\b(?:({SUBJECT}) )?(\d{{3}}[A-Z]?)\b(?!-| level)", expand, text)


def _clause(text: str) -> Rule | None:
    """One requirement: a course, a list of courses, a choice, or something to check manually."""
    if m := re.fullmatch(r"one of (.+)", text, flags=re.IGNORECASE):
        return _group(
            "oneOf", [_atom(alt) for alt in re.split(r",? or |, ", m.group(1))]
        )
    if " or " in text:
        if " and " in text or re.search(r",(?! or )", text):
            return None  # "A and B or C" / "A, B or C" state no grouping: don't guess.
        return _group("oneOf", [_atom(alt) for alt in re.split(r",? or |, ", text)])
    return _group("all", [_atom(part) for part in re.split(r",? and |, ", text)])


def _atom(text: str) -> Rule | None:
    if m := COURSE.fullmatch(text):
        code, grade = m.groups()
        return {"kind": "course", "code": code} | ({"minGrade": grade} if grade else {})
    if m := CONSENT.fullmatch(text):
        return {"kind": "manual", "text": f"Consent of the {m.group(1).lower()}"}
    if STANDING.fullmatch(text) or LEVEL.fullmatch(text):
        return {"kind": "manual", "text": text[0].upper() + text[1:]}
    if HIGH_SCHOOL.fullmatch(text):
        return {"kind": "manual", "text": f"{text} (high school)"}
    if text.lower() == "equivalent":
        return {
            "kind": "manual",
            "text": "An equivalent course, as judged by the department",
        }
    return None


def _group(kind: str, rules: list[Rule | None]) -> Rule | None:
    if any(r is None for r in rules):
        return None
    flat = [c for r in rules for c in (r["of"] if r["kind"] == kind else [r])]
    return flat[0] if len(flat) == 1 else {"kind": kind, "of": flat}
