"""Catalogue@UAlberta HTML -> Course fields. The only module that knows the site's markup.

The calendar tool is being replaced by mid-2027: a new source means a new version of this
module; `fetch.py` and `pipeline.py` stay as they are.
"""

import re
from html.parser import HTMLParser
from urllib.parse import urlencode, urljoin

SEASONS = ("Fall", "Winter", "Spring", "Summer")
# Acalog catalogue id per calendar year, for the per-course calendar search link.
CALENDAR_CATOID = {"2026-27": 69}
# No colon required: topics courses say "Prerequisites for each section may differ ...", which
# must stay wording to check by hand, not read as "no prerequisites".
REQUISITE = re.compile(
    r"^(pre-?\s?requisites?|pre- or co-?requisites?|co-?requisites?)\b", re.IGNORECASE
)
# Listed abbreviations suppress a break even at the end of a sentence.
SENTENCE_BREAK = re.compile(
    r"(?<=\.)(?<!\b(?i:st|no)\.)(?<!\b(?i:e\.g|i\.e|etc)\.)"
    r"(?<!\b(?i:dept|ph\.d)\.)(?<!\b(?i:approx)\.)\s+(?=[A-Z])"
)


class _Page(HTMLParser):
    def __init__(self, html: str):
        super().__init__()
        self.meta: dict[str, str] = {}
        self.hrefs: list[str] = []
        self.paragraphs: list[str] = []
        self._in_p = False
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "meta" and a.get("name"):
            self.meta[a["name"]] = a.get("content") or ""
        elif tag == "a" and a.get("href"):
            self.hrefs.append(a["href"])
        elif tag == "p":
            self._in_p = True
            self.paragraphs.append("")

    def handle_endtag(self, tag):
        if tag == "p":
            self._in_p = False

    def handle_data(self, data):
        if self._in_p:
            self.paragraphs[-1] += data


def _links(html: str, base: str, pattern: str) -> list[str]:
    """Absolute URLs whose path matches `pattern`, first occurrence order, no duplicates."""
    urls = (urljoin(base, href) for href in _Page(html).hrefs)
    return list(dict.fromkeys(u for u in urls if re.search(pattern, u)))


def subject_urls(index_html: str, base: str) -> list[str]:
    return _links(index_html, base, r"/catalogue/course/[^/]+$")


def course_urls(subject_html: str, base: str) -> list[str]:
    return _links(subject_html, base, r"/catalogue/course/[^/]+/[^/]+$")


def prerequisite_wording(description: str) -> str | None:
    """Every requisite sentence, verbatim; None when none is listed."""
    sentences = SENTENCE_BREAK.split(" ".join(description.split()))
    wording = " ".join(s for s in sentences if REQUISITE.match(s))
    return wording or None


def _offered(terms: str, calendar_year: str) -> list[str]:
    start = int(calendar_year[:4])
    years = {
        "Fall": start,
        "Winter": start + 1,
        "Spring": start + 1,
        "Summer": start + 1,
    }
    listed = {t.strip() for t in terms.split(",")}
    return [s for s in SEASONS if f"{s} Term {years[s]}" in listed]


def course_page(html: str, url: str, calendar_year: str) -> dict | None:
    """A schema Course with `rule` None (parsing is a later step); None for non-undergrad courses."""
    page = _Page(html)
    meta = page.meta
    if not meta.get("ua__cat_career"):
        raise ValueError("Missing course career")
    if meta["ua__cat_career"] != "UGRD":
        return None
    code = meta["ua__cat_course"]
    wordings = (prerequisite_wording(p) for p in page.paragraphs)
    search = urlencode(
        {
            "cur_cat_oid": CALENDAR_CATOID[calendar_year],
            "search_database": "Search",
            "filter[keyword]": code,
        }
    )
    return {
        "code": code,
        "title": meta["ua__cat_coursetitle"],
        "credits": float(meta["ua__cat_credits"]),
        "offered": _offered(meta.get("ua__cat_term", ""), calendar_year),
        "calendarYear": calendar_year,
        "prerequisiteWording": next((w for w in wordings if w), None),
        "rule": None,
        "officialUrls": {
            "catalogue": url,
            "calendar": f"https://calendar.ualberta.ca/search_advanced.php?{search}",
        },
    }
