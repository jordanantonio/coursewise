"""Read public timetable rows from the course pages used by the catalogue import."""

import re
import sys
from datetime import date, time

from bs4 import BeautifulSoup

COMPONENTS = {
    "LECTURE": "LEC",
    "LAB/LECTURE": "LEC",
    "LECTURE/LAB": "LEC",
    "LAB": "LAB",
    "SEMINAR": "SEM",
    "SEMINAR/LAB": "SEM",
    "LAB/SEMINAR": "SEM",
    "IND": "SEM",
    "RSC": "SEM",
    "TUTORIAL": "TUT",
}
DAYS = dict(
    zip("MTWRFSU", ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"), strict=True)
)
WEEKLY_SLOT = re.compile(
    r"(\d{4}-\d\d-\d\d) - (\d{4}-\d\d-\d\d)(?: \(([MTWRFSU]+)\) (\d\d:\d\d) - (\d\d:\d\d))?"
)


def _minutes(value):
    clock = time.fromisoformat(value)
    return clock.hour * 60 + clock.minute


def _meetings(cell):
    meetings = []
    for row in cell.select(".row"):
        text = " ".join(row.stripped_strings)
        pos = 0
        while pos < len(text):
            match = WEEKLY_SLOT.match(text, pos)
            if not match:
                raise ValueError("meeting cannot be represented as a weekly slot")
            start_date, end_date, days, start_time, end_time = match.groups()
            if date.fromisoformat(start_date) > date.fromisoformat(end_date):
                raise ValueError("meeting end date precedes start date")
            if days:
                meetings.append(
                    {
                        "startDate": start_date,
                        "endDate": end_date,
                        "days": [DAYS[d] for d in days],
                        "startMinutes": _minutes(start_time),
                        "endMinutes": _minutes(end_time),
                    }
                )
            pos = match.end()
            while pos < len(text) and text[pos].isspace():
                pos += 1
    if not cell.select(".row") and cell.get_text(strip=True).upper() not in ("", "TBA"):
        raise ValueError("unrecognized meeting markup")
    return meetings


def sections_from_page(course, html):
    page = BeautifulSoup(html, "html.parser")
    url = course["officialUrls"]["catalogue"]
    metadata = page.select_one('meta[name="ua__cat_course"]')
    if metadata is None or metadata.get("content") != course["code"]:
        raise ValueError(f"Unexpected catalogue page for {course['code']}")
    sections = []
    for heading in page.select("h2[id]"):
        term = re.fullmatch(
            r"(Fall|Winter|Spring|Summer) Term (\d{4})", heading.get_text(strip=True)
        )
        if not term:
            continue
        season, year = term[1], int(term[2])
        start = year if season == "Fall" else year - 1
        calendar = f"{start}-{(start + 1) % 100:02d}"
        if calendar != course["calendarYear"]:
            continue
        batch = []
        try:
            for table in heading.find_next_siblings():
                if table.name == "h2":
                    break
                if table.name != "table":
                    continue
                for row in table.select("tbody tr"):
                    label = row.select_one('[data-card-title="Section"]')
                    times = row.select_one('[data-card-title="Class times"]')
                    if label is None or times is None:
                        raise ValueError("missing section or class times column")
                    for link in label.select("a"):
                        link.decompose()
                    match = re.fullmatch(
                        r"([A-Z/]+) (\S+)\s+\((\d+)\)",
                        " ".join(label.stripped_strings),
                    )
                    if not match or match[1] not in COMPONENTS:
                        raise ValueError("unrecognized section or component")
                    batch.append(
                        {
                            "id": f"{season.lower()}-{year}-{match[3]}",
                            "courseCode": course["code"],
                            "calendarYear": calendar,
                            "term": {"season": season, "year": year},
                            "component": COMPONENTS[match[1]],
                            "section": match[2],
                            "officialUrl": f"{url}#{heading['id']}",
                            "meetings": _meetings(times),
                        }
                    )
        except ValueError as error:
            print(f"Skipped {course['code']} {season} {year}: {error}", file=sys.stderr)
            continue
        sections.extend(batch)
    return sections
