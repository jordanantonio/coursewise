"""Local-only parser coverage report: uv run ualberta-coverage

Reparses the wording in integrations/ualberta/data/courses.json with the current parser, so
parser changes show without a refetch. Prints real wording: keep the output on your machine.
"""

import json

from coursewise_ualberta.pipeline import INTEGRATION
from coursewise_ualberta.prerequisites import parse_prerequisite


def report(courses: list[dict], fixes: dict[str, dict]) -> str:
    worded = [c for c in courses if c["prerequisiteWording"]]
    failed = [
        c
        for c in worded
        if parse_prerequisite(
            c["prerequisiteWording"], subject=c["code"].rsplit(" ", 1)[0]
        )
        is None
    ]
    unfixed = [c for c in failed if c["code"] not in fixes]
    total = len(worded)

    def pct(n: int) -> str:
        return f"{100 * n / total if total else 0:.1f}%"

    parsed, covered = total - len(failed), total - len(unfixed)

    return "\n".join(
        [
            f"Parsed {parsed} of {total} courses with prerequisite wording ({pct(parsed)}).",
            f"Fix list covers {covered - parsed} more: {covered} of {total} ({pct(covered)}).",
            "",
            f"Not parsed ({len(unfixed)}):",
            *(f"{c['code']}: {c['prerequisiteWording']}" for c in unfixed),
        ]
    )


def main() -> None:
    data = INTEGRATION / "data"
    fixes_path = data / "fixes.json"
    fixes = json.loads(fixes_path.read_text()) if fixes_path.exists() else {}
    print(report(json.loads((data / "courses.json").read_text()), fixes))
