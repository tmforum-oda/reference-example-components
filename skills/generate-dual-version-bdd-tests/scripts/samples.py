"""Minimal sample values from an OpenAPI or Swagger document, for generated scenarios.

    s = Specs(doc)
    s.sample('ProductOffering_FVO', version='v5')       -> {'@type': 'ProductOffering', ...required}
    s.along('ProductOffering_FVO', 'a[].b.c', 'v5')     -> (body, steps)

`along` builds the smallest body that holds a value at a matrix path ('a[].b.c'), with
@type on every v5 object and each object's required attributes. `steps` describes the
walk: one (attribute, schema name, is_array) per segment, so a caller can rename the
segments (v5 -> v4 names) and tell whether the path went through a oneOf.
"""
import re

DATE = "2026-01-01T00:00:00Z"


def ref_name(ref):
    return ref.rsplit("/", 1)[-1]


class NotSampled(Exception):
    pass


class Specs:
    def __init__(self, doc):
        self.doc = doc
        self.defs = doc.get("definitions") or (doc.get("components") or {}).get("schemas") or {}

    def get(self, name):
        if name not in self.defs:
            raise NotSampled(f"no schema {name}")
        return self.defs[name]

    def resolve(self, node):
        """(schema node, name) with $ref followed."""
        name = None
        seen = 0
        while isinstance(node, dict) and "$ref" in node and seen < 20:
            name = ref_name(node["$ref"])
            node = self.get(name)
            seen += 1
        return node, name

    def props(self, node, seen=None):
        seen = seen or set()
        node, name = self.resolve(node)
        if name in seen:
            return {}
        if name:
            seen.add(name)
        out = {}
        for part in node.get("allOf", []):
            out.update(self.props(part, seen))
        out.update(node.get("properties") or {})
        return out

    def required(self, node, seen=None):
        seen = seen or set()
        node, name = self.resolve(node)
        if name in seen:
            return []
        if name:
            seen.add(name)
        out = []
        for part in node.get("allOf", []):
            out += self.required(part, seen)
        out += node.get("required") or []
        return list(dict.fromkeys(out))

    def choose(self, node):
        """For a oneOf/anyOf, the branch to sample: a Ref (has id) before a value.
        Returns (node, name, via_oneof)."""
        node, name = self.resolve(node)
        branches = node.get("oneOf") or node.get("anyOf")
        if not branches:
            return node, name, False
        names = [ref_name(b["$ref"]) if "$ref" in b else None for b in branches]
        pick = next((i for i, n in enumerate(names) if n and re.search(r"Ref(_FVO)?$", n)), 0)
        n, nm = self.resolve(branches[pick])
        return n, nm, True

    @staticmethod
    def type_name(name):
        return re.sub(r"_(FVO|MVO|Create|Update)$", "", name or "")

    def leaf(self, node, attr, version, depth):
        node, name, _ = self.choose(node)
        if node.get("enum"):
            return node["enum"][0]
        t = node.get("type")
        if t == "array" or "items" in node:
            return [self.leaf(node.get("items", {}), attr, version, depth + 1)]
        if t == "object" or node.get("properties") or node.get("allOf"):
            return self.sample_node(node, name, version, depth + 1)
        if t == "integer":
            return 5
        if t == "number":
            return 2.5
        if t == "boolean":
            return True
        fmt = node.get("format")
        if fmt == "date-time":
            return DATE
        if fmt in ("uri", "url") or re.search(r"(^h|H)ref$|[sS]chemaLocation$|^url$|Url$", attr):
            return f"https://example.test/{attr}"
        return f"bdd {attr}"

    def sample_node(self, node, name, version, depth=0, skip=()):
        if depth > 6:
            raise NotSampled(f"{name}: nested too deep")
        props = self.props(node)
        out = {}
        if version == "v5" and "@type" in props and name:
            out["@type"] = self.type_name(name)
        for p in self.required(node):
            if p in out or p in skip or p not in props:
                continue
            out[p] = self.leaf(props[p], p, version, depth)
        return out

    def sample(self, name, version):
        return self.sample_node(self.get(name), name, version)

    def along(self, root, path, version, value=None):
        """The smallest body with a value at path. `value` replaces the sampled leaf."""
        node = self.get(root)
        name = root
        body = self.sample_node(node, name, version, skip=())
        cur = body
        steps = []
        segs = path.split(".")
        for i, seg in enumerate(segs):
            arr = seg.endswith("[]")
            attr = seg[:-2] if arr else seg
            props = self.props(node)
            if attr not in props:
                raise NotSampled(f"{name} has no {attr}")
            child, cname, via = self.choose(props[attr])
            if arr or child.get("type") == "array":
                arr = True
                child, cname, via2 = self.choose(child.get("items", {}))
                via = via or via2
            steps.append((attr, self.type_name(name), arr, via))
            last = i == len(segs) - 1
            if last:
                v = value if value is not None else self.leaf(child, attr, version, 1)
                if arr and not isinstance(v, list):
                    v = [v]
                cur[attr] = v
            else:
                obj = self.sample_node(child, cname, version, 1, skip=(segs[i + 1].rstrip("[]"),))
                cur[attr] = [obj] if arr else obj
                cur = obj
            node, name = child, cname
        return body, steps


def scalar_leaf(value, path=""):
    """(dotted path, scalar) of the first scalar in a value, for an 'is' check."""
    if isinstance(value, list):
        return scalar_leaf(value[0], f"{path}.0" if path else "0") if value else (None, None)
    if isinstance(value, dict):
        for k, v in value.items():
            if k.startswith("@"):
                continue
            p, s = scalar_leaf(v, f"{path}.{k}" if path else k)
            if p:
                return p, s
        return None, None
    return path, value
