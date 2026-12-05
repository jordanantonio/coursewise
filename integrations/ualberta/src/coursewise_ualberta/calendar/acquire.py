"""Optional written-permission transport. Restrict origin, endpoints, redirects and retries."""

import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from bs4 import BeautifulSoup

from ..fetch import Disallowed, PoliteFetcher

ORIGIN = "calendar.ualberta.ca"


class AccessStopped(RuntimeError):
    """Stop the whole acquisition when source access is denied or challenged."""


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def calendar_get(url, agent):
    request = Request(url, headers={"User-Agent": agent})
    with build_opener(NoRedirects()).open(request, timeout=30) as response:
        if response.status != 200:
            raise AccessStopped(f"Calendar returned {response.status}: {url}")
        data = response.read().decode(response.headers.get_content_charset() or "utf-8")
    if urlsplit(url).path == "/robots.txt":
        if "user-agent:" not in data.lower():
            raise AccessStopped("Unrecognized robots response")
    elif not BeautifulSoup(data, "html.parser").select_one("td.block_content, main"):
        raise AccessStopped(f"Unrecognized Calendar page: {url}")
    return data


class CalendarTransport:
    def __init__(self, snapshot, cache_dir, refresh=False):
        if snapshot.access != "permission-cleared" or not snapshot.permission.strip():
            raise ValueError(
                "Live fetching requires a reference to written automated-access permission"
            )
        if urlsplit(snapshot.base).netloc != ORIGIN:
            raise ValueError("Unexpected Calendar origin")
        self.fetcher = PoliteFetcher(
            cache_dir, http_get=calendar_get, min_interval=120, refresh=refresh
        )
        self.snapshot = snapshot

    def read(self, url):
        parts = urlsplit(url)
        if (
            parts.scheme != "https"
            or parts.netloc != ORIGIN
            or not self.snapshot.same_edition(url)
            or parts.path not in {"/content.php", "/preview_program.php"}
        ):
            raise ValueError(f"URL outside permitted Calendar scope: {url}")
        for attempt in range(3):
            try:
                return self.fetcher.get(url)
            except Disallowed as error:
                raise ValueError(f"Disallowed by robots: {url}") from error
            except HTTPError as error:
                if (
                    error.code in {401, 403, 429}
                    or error.headers.get("Retry-After")
                    or 300 <= error.code < 400
                ):
                    raise AccessStopped(
                        f"Calendar stopped acquisition at {url}: HTTP {error.code}"
                    ) from error
                if (
                    error.code not in {502, 503, 504}
                    or attempt == 2
                    or error.headers.get("Retry-After")
                ):
                    raise
            except URLError:
                if attempt == 2:
                    raise
            time.sleep(120 * 2**attempt)
