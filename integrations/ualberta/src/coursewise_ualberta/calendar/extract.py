"""Extract source blocks without dropping unknown markup, qualifiers, or linked policies."""

import re
from urllib.parse import urlsplit

from bs4 import Comment, NavigableString, Tag

from .rules import normalize, walk
from .source import program_types
from .validation import validate


def extract(snapshot, program, courses):
    issues, blocks, seen = [], [], set()

    def visit(url, ancestors):
        if url in ancestors:
            issues.append(f"Circular policy reference: {url}")
            return
        if url in seen:
            return
        seen.add(url)
        page = snapshot.page(url)
        body = page.select_one("main, td.block_content")
        if body is None:
            raise ValueError(f"{url}: missing content")
        headings = []
        ordinal = 0

        def emit(rule, text):
            nonlocal ordinal
            ordinal += 1
            if rule["kind"] != "heading" and any(
                "recommend" in title.lower() for _, title in headings
            ):
                rule = {"kind": "recommended", "children": [rule]}
            block = {
                "rule": rule,
                "text": text,
                "source": url,
                "block": ordinal,
                "headings": [title for _, title in headings],
            }
            blocks.append(block)

            for node in walk(rule):
                if node["kind"] == "manual":
                    issues.append(f"{url} block {ordinal}: {node['reason']}: {text}")
                referenced = (
                    [node["code"]]
                    if node["kind"] == "course"
                    else node.get("from", {}).get("excludeCourses", [])
                )
                if node["kind"] == "substitution":
                    issues.append(
                        f"{url} block {ordinal}: bind substitution to its governing requirement"
                    )
                    referenced = [node["original"], node["alternative"]]
                for code in set(referenced) - courses:
                    issues.append(f"{url} block {ordinal}: unknown course {code}")

        def list_rule(item):
            nested = item.find(["ul", "ol"], recursive=False)
            if nested is None:
                return normalize(" ".join(item.stripped_strings))
            children = [list_rule(li) for li in nested.find_all("li", recursive=False)]
            label = " ".join(
                part.get_text(" ", strip=True)
                if isinstance(part, Tag)
                else str(part).strip()
                for part in item.contents
                if part is not nested
            ).strip()
            groups = {
                "Complete all of:": "all",
                "Complete one of:": "any",
                "Complete each group without double counting:": "exclusive",
            }
            if (
                label in groups
                and children
                and len(item.find_all(["ul", "ol"], recursive=False)) == 1
            ):
                return {"kind": groups[label], "children": children}
            return {"kind": "manual", "reason": "Review nested list scope"}

        def parse(el):
            if isinstance(el, Comment):
                return
            if isinstance(el, NavigableString):
                if text := str(el).strip():
                    emit(normalize(text), text)
                return
            if not isinstance(el, Tag) or el.name in {"script", "style"}:
                return
            text = " ".join(el.stripped_strings)
            if not text:
                return
            if el.name in {"h1", "h2", "h3", "h4", "h5", "h6"}:
                level = int(el.name[1])
                while headings and headings[-1][0] >= level:
                    headings.pop()
                headings.append((level, text))
                emit({"kind": "heading"}, text)
                if level > 1 and not re.fullmatch(
                    r"(?:Recommended (?:sequence|year [1-6])|Year [1-6]|Required courses|Program requirements|Faculty requirements|Degree requirements|Mandatory courses)",
                    text,
                    re.IGNORECASE,
                ):
                    issues.append(
                        f"{url} block {ordinal}: review heading scope: {text}"
                    )
            elif el.name in {"main", "td", "section", "div", "article", "ul", "ol"}:
                for child in el.children:
                    parse(child)
            else:
                rule = list_rule(el) if el.name == "li" else normalize(text)
                # Only explicit unconditional references inherit rules. Other links retain context.
                links = list(snapshot.links(el, url))
                if (
                    len(links) == 1
                    and text.removesuffix(".").rstrip()
                    == f"Complete all requirements in {links[0][0].get_text(' ', strip=True)}"
                ):
                    target = links[0][1]
                    if snapshot.same_edition(target) and urlsplit(target).path.endswith(
                        ("/content.php", "/preview_program.php")
                    ):
                        emit({"kind": "reference", "url": target}, text)
                        visit(target, ancestors | {url})
                        return
                if links and rule["kind"] == "manual":
                    rule["links"] = [target for _, target in links]
                emit(rule, text)

        start = len(blocks)
        parse(body)
        if not any(
            b["source"] == url and b["rule"]["kind"] != "heading"
            for b in blocks[start:]
        ):
            issues.append(f"{url}: no requirement content")

    visit(program["url"], set())
    if not program_types(program["title"] + " " + (program["category"] or "")):
        issues.append("Unclassified program type")
    issues.extend(validate(blocks))
    if not program["faculty"]:
        issues.append("Missing faculty")
    documents = {}
    for block in blocks:
        if block["rule"]["kind"] != "heading":
            documents.setdefault(block["source"], {"kind": "all", "children": []})[
                "children"
            ].append(block["rule"])
    return {
        "requirementsBySource": documents,
        "program": program,
        "types": program_types(program["title"] + " " + (program["category"] or "")),
        "year": snapshot.year,
        "reuseTerms": snapshot.terms,
        "blocks": blocks,
        "issues": issues,
    }
