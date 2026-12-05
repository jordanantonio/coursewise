"""Prerequisite wording -> rule tree (`PrereqRule` in packages/core/schema/course.schema.json).

Rule-based on purpose: wording that doesn't match a known pattern returns None rather than a guess,
so the course page shows the official wording with a "Check yourself" line.
"""

import re

type Rule = dict

SUBJECT = r"[A-Z]{1,6}(?: [A-Z]{1,5})?"  # two-part subjects too, e.g. "SY NX", "E E"
COURSE = re.compile(
    rf"({SUBJECT} \d{{3}}[A-Z]?)(?: with a minimum grade of ([A-F][+-]?))?"
)
CONSENT = re.compile(
    r"(?:the )?(?:consent|permission) of (?:the )?(department|instructor|course coordinator)",
    re.IGNORECASE,
)
STANDING = re.compile(
    r"(?:first|second|third|fourth|[1-4](?:st|nd|rd|th))[- ]year standing",
    re.IGNORECASE,
)
LEVEL = re.compile(
    r"(?:a|one|any|at least one) (?:\d00|introductory)[- ]?level(?: [A-Za-z]+)* course",
    re.IGNORECASE,
)
HIGH_SCHOOL_NAME = (
    r"(?:MATH|[A-Z][a-z]+(?: [A-Z][a-z]+)?)"  # "Math", "Pure Mathematics"
)
HIGH_SCHOOL = re.compile(rf"{HIGH_SCHOOL_NAME} [123]\d(?:-[12])?")
COREQUISITE = re.compile(
    r"(?:Pre- or co-?|Prerequisite or co-?|Co-?)requisites?: (.+)", re.IGNORECASE
)
EXCLUSION = re.compile(
    rf"Credit cannot be obtained for both ({COURSE.pattern}) and ({COURSE.pattern})"
)
BY_SECTION = re.compile(
    r"Prerequisites for each section may differ and are defined by the instructor in the course outline",
    re.IGNORECASE,
)
BY_SUBJECT = re.compile(
    r"Prerequisites depend on the (?:subject|topic)",
    re.IGNORECASE,
)
RECOMMENDED_NOTE = re.compile(r"^\([^()]*\brecommended\.?\)$", re.IGNORECASE)
ONE_OF = r"(?:(?:at least )?one of|either) "


def parse_prerequisite(wording: str, *, subject: str | None = None) -> Rule | None:
    """Parse official prerequisite wording into a rule, or None if any part isn't understood."""
    cleaned = re.split(r"\s+Notes?:\s+", wording.strip(), maxsplit=1)[0]
    raw_sentences = re.split(r"\.\s+", cleaned.strip().removesuffix("."))
    sentences = [
        s
        for s in raw_sentences
        if s.strip() and not RECOMMENDED_NOTE.fullmatch(s.strip())
    ]
    if not sentences:
        return None
    return _group("all", [_sentence(s, subject=subject) for s in sentences])


def _sentence(text: str, *, subject: str | None = None) -> Rule | None:
    if m := re.fullmatch(
        r"(?:Prerequisites?: )?either \(1\) (.+)", text, re.IGNORECASE
    ):
        alternatives = re.split(r" or \((\d+)\) ", m[1])
        if len(alternatives) > 1 and alternatives[1::2] == [
            str(i) for i in range(2, len(alternatives) // 2 + 2)
        ]:
            return _group(
                "oneOf",
                [
                    _requirements(_expand_shorthand(a, default_subject=subject))
                    for a in alternatives[::2]
                ],
            )
    if m := COREQUISITE.fullmatch(text):
        rest = _expand_shorthand(m.group(1), default_subject=subject)
        if rule := _requirements(rest):
            return _concurrent(rule)
        # Coreq wording we can't parse stays a line to check by hand, not a whole unparsed course.
        return {"kind": "manual", "text": f"Take earlier or at the same time: {rest}"}
    if BY_SECTION.fullmatch(text):
        return {
            "kind": "manual",
            "text": "Prerequisites vary by section: see the course outline",
        }
    if BY_SUBJECT.fullmatch(text):
        return {
            "kind": "manual",
            "text": "Prerequisites depend on the subject",
        }
    text = _expand_shorthand(
        re.sub(r"^Prerequisites? ?:? ", "", text), default_subject=subject
    )
    if m := EXCLUSION.fullmatch(text):
        return {"kind": "exclusion", "codes": [m.group(1), m.group(4)]}
    return _requirements(text)


def _requirements(text: str) -> Rule | None:
    if "; or " in text:
        return _group("oneOf", [_requirements(part) for part in text.split("; or ")])
    # A joint approval may carry a comma in the second person's title.
    if match := re.fullmatch(
        rf"(?:({SUBJECT} \d{{3}}[A-Z]?), )?((?:consent|permission) of (?:the )?instructor and "
        r"(?:the )?(?:assistant|associate) dean, [A-Za-z ]+)",
        text,
        re.IGNORECASE,
    ):
        approval = {"kind": "manual", "text": match[2]}
        return (
            _group("all", [_requirements(match[1]), approval]) if match[1] else approval
        )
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


def _expand_shorthand(text: str, *, default_subject: str | None = None) -> str:
    """'SYN 101, 102' -> 'SYN 101, SYN 102': a bare number reuses the last subject named."""
    subject = default_subject

    def expand(m: re.Match) -> str:
        nonlocal subject
        subject = m.group(1) or subject
        return f"{subject} {m.group(2)}" if subject else m.group(2)

    text = re.sub(rf"\b(?:({SUBJECT}) )?(\d{{3}}[A-Z]?)\b(?!-| level)", expand, text)
    subject = None  # 'Mathematics 30-1 or 30-2' -> '... or Mathematics 30-2'
    return re.sub(
        rf"(?:\b({HIGH_SCHOOL_NAME}) )?\b([123]\d(?:-[12])?)\b(?![\d-])", expand, text
    )


def _clause(text: str) -> Rule | None:
    """One requirement: a course, a list of courses, a choice, or something to check manually."""
    # "A and B, or C" / "A, or B and C": the comma groups. Not "A or B, or C and D", where the
    # last "or" may extend the first list.
    if (m := re.fullmatch(r"([^,]+), or ([^,]+)", text)) and " or " not in m[1]:
        return _group("oneOf", [_clause(m[1]), _clause(m[2])])
    # "either A, B or both C and D": handle before "and one of" so a "both" group stays intact.
    if both_split := re.fullmatch(
        rf"{ONE_OF}(.+) or (both (?:of )?.+)", text, flags=re.IGNORECASE
    ):
        if " and " not in both_split[2]:
            return None
        left_alts = [_atom(alt) for alt in re.split(r",? or |, ", both_split[1])]
        return _group("oneOf", [*left_alts, _clause(both_split[2])])
    # "A and one of B or C", "A, one of B or C": "one of" starts a new group, so "and" is safe.
    first, *rest = re.split(rf"(?:,? and |, )(?={ONE_OF})", text, flags=re.IGNORECASE)
    if rest:
        if any(re.search(r"(?<!,) or .*, or ", p) for p in [first, *rest]):
            return None  # "A and one of B or C, or D": D may replace the whole list.
        if " or " in first and not re.match(ONE_OF, first, flags=re.IGNORECASE):
            return None  # "A or B and one of C or D": don't guess.
        return _group("all", [_clause(p) for p in [first, *rest]])
    if m := re.fullmatch(rf"{ONE_OF}(.+)", text, flags=re.IGNORECASE):
        if re.search(r"(?<!,) or .*, or ", m[1]) and " and " in m[1]:
            return (
                None  # "one of A or B, or C and D": the "and" may bind the whole list.
            )
        return _group(
            "oneOf", [_atom(alt) for alt in re.split(r",? or |, ", m.group(1))]
        )
    if " or " in text:
        # "A, B, or C": the serial comma marks a plain list of alternatives.
        serial = re.fullmatch(r"(?:[^,]+, )+or [^,]+", text) and text.count(" or ") == 1
        if " and " in text or (re.search(r",(?! or )", text) and not serial):
            return None  # "A and B or C" / "A, B or C" state no grouping: don't guess.
        return _group("oneOf", [_atom(alt) for alt in re.split(r",? or |, ", text)])
    text = re.sub(r"^both (?:of )?", "", text, flags=re.IGNORECASE)
    return _group("all", [_atom(part) for part in re.split(r",? and |, ", text)])


def _atom(text: str) -> Rule | None:
    if m := COURSE.fullmatch(text):
        code, grade = m.groups()
        return {"kind": "course", "code": code} | ({"minGrade": grade} if grade else {})
    if m := re.fullmatch(rf"(.+) with ({CONSENT.pattern})", text, re.IGNORECASE):
        return _group(
            "all", [_atom(m[1]), _atom(m[2])]
        )  # "SYN 101 with consent of ..."
    if m := CONSENT.fullmatch(text):
        return {"kind": "manual", "text": f"Consent of the {m.group(1).lower()}"}
    if (
        STANDING.fullmatch(text)
        or LEVEL.fullmatch(text)
        or re.fullmatch(r"Restricted to [A-Za-z ]+ students", text, re.IGNORECASE)
    ):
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
