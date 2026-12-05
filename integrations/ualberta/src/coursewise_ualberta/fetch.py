"""Polite page fetching: robots.txt, 1 request/second, honest user agent, on-disk cache.

Knows nothing about the catalogue's HTML, so a source change only touches `catalogue.py`.
"""

import hashlib
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path
from urllib.parse import urlsplit
from urllib.robotparser import RobotFileParser

USER_AGENT = "coursewise-fetch/0.1 (+https://github.com/jordanantonio/coursewise)"
MIN_INTERVAL = 1.0  # seconds between requests (data policy: at most 1 request/second)


class Disallowed(Exception):
    """robots.txt forbids this URL for our user agent."""


def urllib_get(url: str, user_agent: str) -> str:
    request = urllib.request.Request(url, headers={"User-Agent": user_agent})
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.read().decode(response.headers.get_content_charset() or "utf-8")


class PoliteFetcher:
    def __init__(
        self,
        cache_dir: Path,
        http_get: Callable[[str, str], str] = urllib_get,
        monotonic: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
        refresh: bool = False,
        min_interval: float = MIN_INTERVAL,
    ):
        self.cache_dir = cache_dir
        # Refetch cached pages once per run; a failed refetch keeps the cached page.
        self.min_interval = max(MIN_INTERVAL, min_interval)
        self.refresh = refresh
        self._refreshed: set[str] = set()
        self._http_get, self._monotonic, self._sleep = http_get, monotonic, sleep
        self._last_request: float | None = None
        self._robots: dict[str, RobotFileParser] = {}

    def get(self, url: str) -> str:
        """Page text from the cache, or from the site if robots.txt allows it."""
        cached = self.cache_dir / f"{hashlib.sha256(url.encode()).hexdigest()}.html"
        if cached.exists() and (not self.refresh or url in self._refreshed):
            return cached.read_text()
        text = self._fetch(url)
        if not text.strip():
            raise ValueError(f"Empty response for {url}")
        self._store(cached, text)
        if self.refresh:
            self._refreshed.add(url)
        return text

    def _fetch(self, url: str) -> str:
        if not self._robots_for(url).can_fetch(USER_AGENT, url):
            raise Disallowed(url)
        return self._request(url)

    def _store(self, cached: Path, text: str) -> str:
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        partial = cached.with_suffix(".part")
        partial.write_text(text)
        partial.replace(cached)  # a failed write never clobbers the good page
        return text

    def _robots_for(self, url: str) -> RobotFileParser:
        parts = urlsplit(url)
        origin = f"{parts.scheme}://{parts.netloc}"
        if origin not in self._robots:
            robots = RobotFileParser()
            try:
                robots.parse(self._request(f"{origin}/robots.txt").splitlines())
            except urllib.error.HTTPError as error:
                if error.code != 404:
                    raise  # can't read the rules: stop rather than guess
                robots.allow_all = True
            self.min_interval = max(
                self.min_interval, robots.crawl_delay(USER_AGENT) or 0
            )
            self._robots[origin] = robots
        return self._robots[origin]

    def _request(self, url: str) -> str:
        if self._last_request is not None:
            wait = self.min_interval - (self._monotonic() - self._last_request)
            if wait > 0:
                self._sleep(wait)
        try:
            return self._http_get(url, USER_AGENT)
        finally:
            self._last_request = self._monotonic()
