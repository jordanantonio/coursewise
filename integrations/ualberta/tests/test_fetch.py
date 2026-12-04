import pytest
from coursewise_ualberta.fetch import USER_AGENT, Disallowed, PoliteFetcher

# Synthetic site: written for these tests, not copied from any real catalogue.
ROBOTS = "User-agent: *\nDisallow: /private\n"
PAGES = {
    "https://catalogue.example.edu/robots.txt": ROBOTS,
    "https://catalogue.example.edu/courses": "<p>SYN courses</p>",
    "https://catalogue.example.edu/courses/syn-101": "<p>SYN 101</p>",
}


class FakeSite:
    """Records every request; answers from PAGES."""

    def __init__(self):
        self.requests = []  # (url, user_agent)

    def __call__(self, url, user_agent):
        self.requests.append((url, user_agent))
        return PAGES[url]


class FakeClock:
    def __init__(self):
        self.now = 100.0
        self.slept = []

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        self.slept.append(seconds)
        self.now += seconds


def make(tmp_path):
    site, clock = FakeSite(), FakeClock()
    fetcher = PoliteFetcher(
        tmp_path / "cache", http_get=site, monotonic=clock.monotonic, sleep=clock.sleep
    )
    return fetcher, site, clock


def test_user_agent_names_the_project_url_and_nothing_personal():
    assert "https://github.com/jordanantonio/coursewise" in USER_AGENT
    assert "@" not in USER_AGENT


def test_every_request_sends_the_project_user_agent(tmp_path):
    fetcher, site, _ = make(tmp_path)
    assert fetcher.get("https://catalogue.example.edu/courses") == "<p>SYN courses</p>"
    assert site.requests and all(ua == USER_AGENT for _, ua in site.requests)


def test_disallowed_paths_are_never_requested(tmp_path):
    fetcher, site, _ = make(tmp_path)
    with pytest.raises(Disallowed):
        fetcher.get("https://catalogue.example.edu/private/page")
    assert [u for u, _ in site.requests] == ["https://catalogue.example.edu/robots.txt"]


def test_waits_at_least_one_second_between_requests(tmp_path):
    fetcher, site, clock = make(tmp_path)
    fetcher.get("https://catalogue.example.edu/courses")
    fetcher.get("https://catalogue.example.edu/courses/syn-101")
    assert len(site.requests) == 3  # robots + 2 pages
    # One full second before each request after the first.
    assert sum(clock.slept) >= 2.0


def test_reruns_read_the_cache_instead_of_refetching(tmp_path):
    fetcher, _, _ = make(tmp_path)
    fetcher.get("https://catalogue.example.edu/courses/syn-101")

    rerun, rerun_site, _ = make(tmp_path)
    assert (
        rerun.get("https://catalogue.example.edu/courses/syn-101") == "<p>SYN 101</p>"
    )
    assert rerun_site.requests == []
