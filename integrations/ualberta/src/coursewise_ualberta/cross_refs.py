"""Cross-reference audit: prerequisite course codes missing from a written dataset.

Splits missing codes by whether their subject is loaded. An unloaded subject can be fetched
with ualberta-fetch --subjects; a missing code in a loaded subject is likely a retired or
non-undergraduate course.
"""

from collections import defaultdict
from collections.abc import Iterable


def _subject(code: str) -> str:
    return code.rsplit(" ", 1)[0]


def _codes(rule: dict | None) -> Iterable[str]:
    if rule is None:
        return
    if rule["kind"] == "course":
        yield rule["code"]
    for child in rule.get("of", []):
        yield from _codes(child)


def missing_references(
    courses: list[dict], subjects: Iterable[str] = ()
) -> tuple[dict[str, list[str]], dict[str, list[str]]]:
    """Return ({subject: codes} not loaded, {subject: codes} loaded) for missing codes.

    `subjects` adds subjects already fetched that have no courses (e.g. from the manifest).
    """
    known = {c["code"] for c in courses}
    loaded = {_subject(code) for code in known} | set(subjects)
    unloaded_missing, loaded_missing = defaultdict(set), defaultdict(set)
    for course in courses:
        for code in _codes(course.get("rule")):
            if code not in known:
                subject = _subject(code)
                group = loaded_missing if subject in loaded else unloaded_missing
                group[subject].add(code)
    return (
        {s: sorted(unloaded_missing[s]) for s in sorted(unloaded_missing)},
        {s: sorted(loaded_missing[s]) for s in sorted(loaded_missing)},
    )


def report(courses: list[dict], subjects: Iterable[str] = ()) -> str:
    unloaded, loaded = missing_references(courses, subjects)
    count = sum(map(len, unloaded.values())) + sum(map(len, loaded.values()))
    if not count:
        return "Every course code in parsed prerequisites is in the dataset."
    lines = [f"Parsed prerequisites cite {count} course codes not in the dataset."]
    if unloaded:
        flag = ",".join(s.replace(" ", "_") for s in unloaded)
        lines.append(
            f"Subjects not loaded (fetch with ualberta-fetch --subjects {flag}):"
        )
        lines += (f"  {s}: {', '.join(codes)}" for s, codes in unloaded.items())
    if loaded:
        lines.append("Subjects loaded (likely retired or not undergraduate):")
        lines += (f"  {s}: {', '.join(codes)}" for s, codes in loaded.items())
    return "\n".join(lines)
