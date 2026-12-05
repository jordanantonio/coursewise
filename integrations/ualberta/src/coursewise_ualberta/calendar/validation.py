"""Validate private ASTs against the university-independent JSON Schema."""

import json
from functools import cache

from jsonschema import Draft202012Validator
from referencing import Registry, Resource

from ..importers import SCHEMAS


@cache
def validator():
    base = SCHEMAS.as_uri() + "/"
    program = json.loads((SCHEMAS / "program.schema.json").read_text())
    rules = json.loads((SCHEMAS / "calendar-rule.schema.json").read_text())
    rules["$id"] = base + "calendar-rule.schema.json"
    registry = Registry().with_resource(
        base + "program.schema.json", Resource.from_contents(program)
    )
    return Draft202012Validator(rules, registry=registry)


def validate(blocks):
    for block in blocks:
        for error in validator().iter_errors(block["rule"]):
            yield f"{block['source']} block {block['block']}: {error.message}"
