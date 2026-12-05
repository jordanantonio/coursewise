"""Offline Modern Campus adapter. The URL-to-file inventory is a transport cache."""

import json
import re
from pathlib import Path
from urllib.parse import parse_qs, urldefrag, urljoin, urlsplit

from bs4 import BeautifulSoup


class Snapshot:
    def __init__(self, manifest: Path, year: str):
        spec = json.loads(manifest.read_text())
        self.root = manifest.resolve().parent
        self.edition = spec["editions"][year]
        if (
            not re.fullmatch(r"\d{4}-\d{2}", year)
            or int(year[-2:]) != (int(year[:4]) + 1) % 100
        ):
            raise ValueError("Expected a consecutive academic year such as 2026-27")
        self.year = year
        self.transport = None
        self.access = spec["access"]
        self.permission = spec.get("automatedAccessPermission", "")
        self.terms = spec["reuseTerms"]
        if not self.terms.strip() or spec["access"] not in {
            "synthetic",
            "permission-cleared",
        }:
            raise ValueError("Snapshot requires documented local processing rights")
        self.base = (
            self.edition.get("undergraduateIndex") or self.edition["landingPage"]
        )
        self.host = urlsplit(self.base).hostname
        self.catalog = self.param(self.base, "catoid")
        if not self.catalog or urlsplit(self.base).scheme != "https":
            raise ValueError("Expected an HTTPS undergraduate index with catoid")
        self.cache = {}

    @staticmethod
    def param(url, key):
        return parse_qs(urlsplit(url).query).get(key, [""])[0]

    def page(self, url):
        if url not in self.cache:
            if self.transport and url not in self.edition["pages"]:
                self.cache[url] = BeautifulSoup(self.transport.read(url), "html.parser")
                return self.cache[url]
            path = (self.root / self.edition["pages"][url]).resolve()
            if not path.is_relative_to(self.root):
                raise ValueError("Snapshot path outside inventory")
            self.cache[url] = BeautifulSoup(path.read_text(), "html.parser")
        return self.cache[url]

    def links(self, page, url):
        for anchor in page.select("a[href]"):
            target = urldefrag(urljoin(url, anchor["href"])).url
            yield anchor, target

    def same_edition(self, url):
        return (
            urlsplit(url).hostname == self.host
            and self.param(url, "catoid") == self.catalog
        )

    def discover(self):
        if "undergraduateIndex" in self.edition:
            pending = [self.base]
        else:
            page = self.page(self.base)
            pending = [
                target
                for anchor, target in self.links(page, self.base)
                if self.same_edition(target)
                and re.fullmatch(
                    r"undergraduate (?:programs|programs of study|degrees and programs)",
                    anchor.get_text(" ", strip=True),
                    re.IGNORECASE,
                )
            ]
            if not pending:
                return {}, ["Missing undergraduate index link on " + self.base]
        index_navs = {self.param(url, "navoid") for url in pending}
        seen, programs, issues = set(), {}, []
        while pending:
            url = pending.pop()
            if url in seen:
                continue
            seen.add(url)
            try:
                page = self.page(url)
            except (OSError, KeyError, ValueError) as error:
                issues.append(f"{url}: {error}")
                continue
            body = page.select_one("main, td.block_content")
            if not body:
                issues.append(f"{url}: missing index content")
                continue
            for anchor, target in self.links(body, url):
                if not self.same_edition(target):
                    issues.append(f"Review index link: {target}")
                    continue
                path = urlsplit(target).path
                if path.endswith("/preview_program.php") and self.param(target, "poid"):
                    key = self.param(target, "poid")
                    heading = anchor.find_previous(["h2", "h3", "h4"])
                    faculty = next(
                        (
                            h.get_text(" ", strip=True)
                            for h in anchor.find_all_previous(["h2", "h3", "h4"])
                            if "faculty" in h.get_text(" ", strip=True).lower()
                        ),
                        None,
                    )
                    title = anchor.get_text(" ", strip=True)
                    record = {
                        "id": key,
                        "url": target,
                        "title": title,
                        "faculty": faculty,
                        "category": heading.get_text(" ", strip=True)
                        if heading
                        else None,
                    }
                    if key in programs and programs[key] != record:
                        issues.append(f"Conflicting index entries: {key}")
                    else:
                        programs[key] = record
                elif path.endswith("/content.php") and (
                    self.param(target, "navoid") in index_navs
                    or re.fullmatch(
                        r"(?:Faculty of .+|Undergraduate programs(?: in .+)?)",
                        anchor.get_text(" ", strip=True),
                        re.IGNORECASE,
                    )
                ):
                    index_navs.add(self.param(target, "navoid"))
                    pending.append(target)
                else:
                    issues.append(f"Review index link: {target}")
        if not programs:
            issues.append("No undergraduate programs discovered")
        return programs, sorted(set(issues))


def program_types(title):
    patterns = {
        "degree": r"bachelor|degree",
        "major": r"major",
        "minor": r"minor",
        "honors": r"honou?rs",
        "specialization": r"speciali[sz]ation",
        "concentration": r"concentration",
        "combined": r"combined",
    }
    return [
        kind
        for kind, pattern in patterns.items()
        if re.search(pattern, title, re.IGNORECASE)
    ]
