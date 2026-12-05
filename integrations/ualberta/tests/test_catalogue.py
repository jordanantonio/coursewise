import pytest
from coursewise_ualberta.catalogue import (
    course_page,
    course_urls,
    prerequisite_wording,
    subject_urls,
)

# Synthetic pages shaped like the catalogue's markup. Codes, titles and wording are made up.
BASE = "https://catalogue.example.edu/catalogue"

SUBJECT_INDEX = """
<a href="/catalogue/course">All subjects</a>
<div class="subject-columns">
  <a class="d-block" href="/catalogue/course/syn">SYN - Synthetic Studies</a>
  <a class="d-block" href="/catalogue/course/exm">EXM - Example Methods</a>
</div>
<a href="/catalogue/faculty/xx">A faculty</a>
"""

SUBJECT_PAGE = """
<div class="course"><h2><a href="/catalogue/course/syn/101">SYN 101 - Thinking in Shapes</a></h2>
  <a class="btn" href="/catalogue/course/syn/101">View Available Classes</a></div>
<div class="course"><h2><a href="/catalogue/course/syn/201">SYN 201 - More Shapes</a></h2></div>
<div class="course ms-3"><h2><span class="badge">Effective: 2099-09-01</span>
  <a href="/catalogue/course/syn/201">SYN 201 - Shapes, Revised</a></h2></div>
<a href="/catalogue/course/exm">Another subject</a>
"""


def course_html(
    *, career="UGRD", terms="Fall Term 2026,Winter Term 2027", credits="3.00"
):
    return f"""<html><head>
    <meta name="ua__cat_course" content="SYN 201">
    <meta name="ua__cat_coursetitle" content="More Shapes &amp; Patterns">
    <meta name="ua__cat_credits" content="{credits}">
    <meta name="ua__cat_career" content="{career}">
    <meta name="ua__cat_term" content="{terms}"/>
    </head><body>
    <h1>SYN 201 - More Shapes &amp; Patterns</h1>
    <h2>3 units (fi 6)(EITHER, 3-0-0)</h2>
    <p><a href="/catalogue/faculty/xx">Faculty of Examples</a></p>
    <p>
      A made-up course about folding paper. Prerequisite: SYN 101 or EXM 130. Not open to
      students with credit in SYN 299.
    </p></body></html>"""


def test_subject_urls_lists_each_subject_page_once():
    assert subject_urls(SUBJECT_INDEX, BASE) == [
        "https://catalogue.example.edu/catalogue/course/syn",
        "https://catalogue.example.edu/catalogue/course/exm",
    ]


def test_course_urls_lists_each_course_page_once():
    assert course_urls(SUBJECT_PAGE, BASE) == [
        "https://catalogue.example.edu/catalogue/course/syn/101",
        "https://catalogue.example.edu/catalogue/course/syn/201",
    ]


def test_course_page_extracts_public_fields_for_the_calendar_year():
    url = "https://catalogue.example.edu/catalogue/course/syn/201"
    assert course_page(course_html(), url, "2026-27") == {
        "code": "SYN 201",
        "title": "More Shapes & Patterns",
        "credits": 3,
        "offered": ["Fall", "Winter"],
        "calendarYear": "2026-27",
        "prerequisiteWording": "Prerequisite: SYN 101 or EXM 130.",
        "rule": None,
        "officialUrls": {
            "catalogue": url,
            "calendar": "https://calendar.ualberta.ca/search_advanced.php?cur_cat_oid=69"
            "&search_database=Search&filter%5Bkeyword%5D=SYN+201",
        },
    }


def test_course_page_only_counts_terms_inside_the_calendar_year():
    terms = "Spring Term 2026,Fall Term 2026,Summer Term 2027,Fall Term 2027"
    course = course_page(course_html(terms=terms), "https://x.example.edu/c", "2026-27")
    assert course["offered"] == ["Fall", "Summer"]


def test_course_page_with_no_scheduled_terms_is_offered_nowhere():
    course = course_page(course_html(terms=""), "https://x.example.edu/c", "2026-27")
    assert course["offered"] == []


def test_course_page_keeps_fractional_credits():
    course = course_page(
        course_html(credits="1.50"), "https://x.example.edu/c", "2026-27"
    )
    assert course["credits"] == 1.5


def test_course_page_skips_graduate_courses():
    assert (
        course_page(course_html(career="GRAD"), "https://x.example.edu/c", "2026-27")
        is None
    )


def test_prerequisite_wording_keeps_every_requisite_sentence_verbatim():
    description = (
        "Folding paper, carefully. Prerequisites: SYN 101 and one of EXM 130 or EXM 135. "
        "Corequisite: SYN 210. Credit may be obtained for only one of SYN 201 or SYN 202."
    )
    assert prerequisite_wording(description) == (
        "Prerequisites: SYN 101 and one of EXM 130 or EXM 135. Corequisite: SYN 210."
    )


@pytest.mark.parametrize(
    "prerequisite",
    [
        "SYN 101 or consent of the Dept. Head",
        "An introductory course, e.g. SYN 101",
        "An introductory course, i.e. SYN 101",
        "One of SYN 101, SYN 102, etc. AND instructor approval",
        "Approx. Ten hours of practice",
        "Approval from the Ph.D. Program Director",
        "A certificate from St. Example College",
        "Approval under Policy No. Seven",
    ],
)
def test_prerequisite_wording_keeps_abbreviations_within_a_sentence(prerequisite):
    wording = f"Prerequisite: {prerequisite}. Corequisite: SYN 210."
    assert prerequisite_wording(f"{wording} Credit is limited.") == wording


@pytest.mark.parametrize(
    "prerequisite", ["SYN 101", "SYN 101 with a minimum grade of C"]
)
def test_prerequisite_wording_still_splits_sentences(prerequisite):
    wording = f"Prerequisite: {prerequisite}."
    assert prerequisite_wording(f"{wording} Note: credit is limited.") == wording


def test_prerequisite_wording_handles_pre_or_corequisites():
    description = "Shapes. Pre- or corequisites: SYN 101 and 102. Not for SYN majors."
    assert prerequisite_wording(description) == "Pre- or corequisites: SYN 101 and 102."


def test_prerequisite_wording_keeps_requisite_sentences_without_a_colon():
    description = "A rotating topic. Prerequisites vary by offering and are set out in each syllabus."
    assert prerequisite_wording(description) == (
        "Prerequisites vary by offering and are set out in each syllabus."
    )


def test_prerequisite_wording_is_null_when_none_is_listed():
    assert prerequisite_wording("A course with no requirements at all.") is None
