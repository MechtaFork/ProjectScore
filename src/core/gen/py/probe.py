"""ProjectScore: probe of a Python module for generated tests (task 83, no AI).

Imports one module of the project (in a temporary copy), finds its plain functions, calls them on
boundary and seeded random inputs and prints one JSON line per function with the answers:

    python probe.py <root> <module.dotted.name> [--skip name1,name2] [--seed N] [--max-cases N]

Only modules whose top level is definitions, imports and constants are imported (a script that does
work on import is skipped). While probing, writing files, deleting, starting programs and network are
blocked: a function that tries one is not pure and gets no test. Every call is done twice on fresh
copies of the inputs: different answers - the function is not deterministic and gets no test.
"""
from __future__ import annotations

import ast
import builtins
import copy
import inspect
import io
import json
import math
import os
import random
import re
import sys
import textwrap
import time
import typing

MAX_REPR = 400
CALL_SLOW = 0.5          # one call longer than this - stop probing the function
FUNC_BUDGET = 4.0         # seconds for all calls of one function

IO_RE = re.compile(
    r"\b(open|print|input|exec|eval|compile|__import__)\s*\(|\bos\.|\bsys\.(exit|argv|stdin|stdout)|\bsubprocess\b|\bsocket\b|"
    r"\brequests\b|\burllib\b|\bhttp\b|\bshutil\b|\bglob\b|\btime\.(time|sleep|perf_counter|monotonic)|\bdatetime\.(now|today|utcnow)|"
    r"\bdate\.today|\brandom\.|\buuid\b|\bthreading\b|\basyncio\b|\bPath\(|\.write|\.read\(|\.unlink|\.mkdir|\bQ[A-Z]\w+\(|\bwinreg\b|\bctypes\b|\blogging\.|\blogger\.|"
    r"\bglobal\b|\bnonlocal\b|\bid\(|\bhash\(|\bsetattr\(|\bdelattr\(")


class Blocked(PermissionError):
    pass


def _blocked(*_a, **_k):
    raise Blocked("blocked by ProjectScore probe")


def sandbox():
    """Writing, deleting, processes and network raise Blocked (reading is allowed)."""
    real_open = builtins.open

    def guarded_open(file, mode="r", *a, **k):
        if any(c in str(mode) for c in "wax+"):
            raise Blocked("write blocked")
        return real_open(file, mode, *a, **k)

    builtins.open = guarded_open
    io.open = guarded_open
    for name in ("remove", "unlink", "rmdir", "removedirs", "rename", "replace", "mkdir", "makedirs", "system", "startfile",
                 "popen", "execv", "execve", "spawnv", "kill", "chmod", "utime", "symlink", "link", "truncate"):
        if hasattr(os, name):
            setattr(os, name, _blocked)
    try:
        import subprocess
        subprocess.Popen = _blocked  # type: ignore[assignment]
        subprocess.run = _blocked  # type: ignore[assignment]
        subprocess.call = _blocked  # type: ignore[assignment]
    except Exception:  # noqa: BLE001
        pass
    try:
        import socket
        socket.socket = _blocked  # type: ignore[assignment]
        socket.create_connection = _blocked  # type: ignore[assignment]
    except Exception:  # noqa: BLE001
        pass
    try:
        import shutil
        for name in ("rmtree", "move", "copy", "copy2", "copyfile", "copytree"):
            setattr(shutil, name, _blocked)
    except Exception:  # noqa: BLE001
        pass


def safe_top_level(source: str) -> str | None:
    """None if the module only defines things on import, else the reason it is not imported."""
    try:
        tree = ast.parse(source)
    except SyntaxError as e:
        return f"syntax error line {e.lineno}"
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Import, ast.ImportFrom, ast.Pass)):
            continue
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant):
            continue
        if isinstance(node, (ast.Assign, ast.AnnAssign, ast.AugAssign)):
            value = node.value
            if value is None or not _calls_outside(value):
                continue
            return f"line {node.lineno}: a call on import"
        if isinstance(node, ast.If):
            t = node.test
            if isinstance(t, ast.Compare) and isinstance(t.left, ast.Name) and t.left.id == "__name__":
                continue
            if isinstance(t, ast.Name) and t.id == "TYPE_CHECKING" or (isinstance(t, ast.Attribute) and t.attr == "TYPE_CHECKING"):
                continue
            return f"line {node.lineno}: if on import"
        if isinstance(node, ast.Try):
            if all(isinstance(b, (ast.Import, ast.ImportFrom, ast.Assign, ast.Pass)) for b in node.body):
                continue
            return f"line {node.lineno}: try on import"
        return f"line {node.lineno}: {type(node).__name__} on import"
    return None


# Calls that are fine on import: constants built from literals.
SAFE_CALLS = {"frozenset", "set", "dict", "tuple", "list", "namedtuple", "NamedTuple", "TypeVar", "compile", "re.compile",
              "field", "dataclass", "Enum", "IntEnum", "range", "len", "sorted", "object", "float", "int", "str", "bool",
              "defaultdict", "OrderedDict", "Counter", "deque", "Decimal", "Fraction", "cast", "Literal", "Union", "Optional"}


def _calls_outside(node: ast.AST) -> bool:
    for n in ast.walk(node):
        if isinstance(n, ast.Call):
            f = n.func
            name = f.id if isinstance(f, ast.Name) else (f"{getattr(f.value, 'id', '')}.{f.attr}" if isinstance(f, ast.Attribute) else "")
            short = name.split(".")[-1]
            if name not in SAFE_CALLS and short not in SAFE_CALLS and not short[:1].isupper():
                return True
        if isinstance(n, ast.Lambda):
            continue
    return False


# Values by kind. The first one is the base value of a parameter.
VALUES = {
    "int": [2, 0, 1, -1, 3, 7, 10, 100, -5, 1000003],
    "float": [1.5, 0.0, 1.0, -1.5, 2.75, 100.0, 0.001, -0.5],
    "str": ["abc", "", "a", "Hello World", "Привет, мир", " x ", "42", "a,b;c", "AbC-dEf_1"],
    "bool": [True, False],
    "list": [[1, 2, 3], [], [0], [3, -1, 2, 2], [10, 20]],
    "list_str": [["a", "b"], [], ["x"], ["b", "a", "b"], ["Привет", ""]],
    "dict": [{"a": 1}, {}, {"a": 1, "b": 2}, {"x": "y"}],
    "tuple": [(1, 2), (), (0, 0), (-1, 5)],
    "none": [None],
}

NAME_HINTS = [
    (re.compile(r"(^|_)(n|i|j|k|count|num|number|size|idx|index|level|depth|width|height|w|h|x|y|z|row|col|year|month|day|seconds?|minutes?|hours?|steps?|limit|max|min|total|age|score|amount|qty|len|length|days?|port|pid|seed|bits?)$|_(count|num|size|idx|index|id|no)$"), "int"),
    (re.compile(r"(^|_)(rate|ratio|factor|scale|alpha|beta|t|dt|speed|angle|deg|rad|price|value|val|weight|percent|pct|temp|lat|lon)$"), "float"),
    (re.compile(r"(^|_)(s|text|txt|name|title|word|line|label|key|path|file|filename|url|msg|message|string|str|prefix|suffix|sep|query|code|lang|tag|fmt|pattern|ext|email|slug)$"), "str"),
    (re.compile(r"^(is|has|use|allow|enable|with|do|show|strict|force|verbose|reverse|flag)(_|$)"), "bool"),
    (re.compile(r"(^|_)(items|values|nums|numbers|xs|ys|lst|list|arr|array|seq|data|points|scores|vals)$"), "list"),
    (re.compile(r"(^|_)(names|words|lines|keys|tags|texts|strings|labels|parts|tokens|args)$"), "list_str"),
    (re.compile(r"(^|_)(d|dict|mapping|map|opts|options|config|cfg|params|kwargs|attrs|settings|counts)$"), "dict"),
]


def kind_of_annotation(ann) -> str | None:
    if ann is inspect.Parameter.empty or ann is None:
        return None
    s = ann if isinstance(ann, str) else getattr(ann, "__name__", None) or str(ann)
    s = str(s).replace("typing.", "").strip()
    s = re.sub(r"^Optional\[(.*)\]$", r"\1", s)
    s = re.sub(r"\s*\|\s*None$", "", s)
    low = s.lower()
    if low in ("int",):
        return "int"
    if low in ("float", "int | float", "float | int", "number", "real"):
        return "float"
    if low in ("str",):
        return "str"
    if low in ("bool",):
        return "bool"
    if re.match(r"^(list|sequence|iterable|collection)\[str\]$", low):
        return "list_str"
    if re.match(r"^(list|sequence|iterable|collection)(\[.*\])?$", low):
        return "list"
    if re.match(r"^(dict|mapping)(\[.*\])?$", low):
        return "dict"
    if re.match(r"^tuple(\[.*\])?$", low):
        return "tuple"
    return "unknown"


def kind_of(param: inspect.Parameter) -> str | None:
    k = kind_of_annotation(param.annotation)
    if k and k != "unknown":
        return k
    if k == "unknown":
        return None
    d = param.default
    if d is not inspect.Parameter.empty and d is not None:
        for t, name in ((bool, "bool"), (int, "int"), (float, "float"), (str, "str"), (list, "list"), (dict, "dict"), (tuple, "tuple")):
            if type(d) is t:
                return name
    for rx, name in NAME_HINTS:
        if rx.search(param.name.lower()):
            return name
    return "guess"


def literal(v, depth=0) -> bool:
    """The value is written back by repr() and read by Python the same (for the test file)."""
    if depth > 6:
        return False
    if v is None or isinstance(v, (bool, int, str, bytes)):
        return True
    if isinstance(v, float):
        return math.isfinite(v)
    if isinstance(v, (list, tuple, set, frozenset)):
        return all(literal(x, depth + 1) for x in v) and type(v) in (list, tuple, set, frozenset)
    if isinstance(v, dict):
        return type(v) is dict and all(literal(k, depth + 1) and literal(x, depth + 1) for k, x in v.items())
    return False


def py_repr(v) -> str:
    if isinstance(v, frozenset):
        return "frozenset(" + py_repr(sorted(v, key=repr)) + ")" if v else "frozenset()"
    if isinstance(v, set):
        return "{" + ", ".join(py_repr(x) for x in sorted(v, key=repr)) + "}" if v else "set()"
    if isinstance(v, list):
        return "[" + ", ".join(py_repr(x) for x in v) + "]"
    if isinstance(v, tuple):
        return "(" + ", ".join(py_repr(x) for x in v) + ("," if len(v) == 1 else "") + ")"
    if isinstance(v, dict):
        return "{" + ", ".join(f"{py_repr(k)}: {py_repr(x)}" for k, x in v.items()) + "}"
    return repr(v)


def call(fn, args):
    a = copy.deepcopy(args)
    t0 = time.perf_counter()
    try:
        r = fn(*a)
        out = ("ok", r)
    except Blocked:
        out = ("blocked", None)
    except RecursionError:
        out = ("raises", "RecursionError")
    except Exception as e:  # noqa: BLE001
        out = ("raises", type(e).__name__)
    return out, time.perf_counter() - t0


def same(a, b) -> bool:
    try:
        return a[0] == b[0] and py_repr(a[1]) == py_repr(b[1]) if a[0] == "ok" else a == b
    except Exception:  # noqa: BLE001
        return False


def choose_kinds(fn, kinds, extra):
    """Kind of each parameter: the hint (type, default, name) or, by trying, the kind on which the
    answers differ most (a name hint can be wrong: points are a score and a list of points)."""
    out = [k if k != "guess" else "int" for k in kinds]
    for i, k in enumerate(kinds):
        cands = []
        for c in [k if k != "guess" else "int", "int", "float", "str", "list", "bool", "dict"]:
            if c not in cands:
                cands.append(c)
        if k not in ("guess",) and k is not None and kinds_from_annotation(fn, i):
            cands = [k]
        best, best_score = None, 0
        for cand in cands:
            seen = {}
            type_errors = 0
            vals = values_of(cand, extra)
            for v in vals:
                args = [VALUES[c][0] if j != i else v for j, c in enumerate(out)]
                (st, val), _ = call(fn, args)
                if st == "blocked":
                    return None
                if st == "raises" and val in ("TypeError", "AttributeError"):
                    type_errors += 1
                if st == "ok":   # only answers count: a kind that makes the function fail is not "more varied"
                    try:
                        key = py_repr(val)
                    except Exception:  # noqa: BLE001
                        key = "?"
                    # an answer that is the input as is weighs half: the function lets a wrong kind pass its branches
                    try:
                        same = key == py_repr(v)
                    except Exception:  # noqa: BLE001
                        same = False
                    seen[key] = max(seen.get(key, 0), 0.5 if same else 1)
            if type_errors == len(vals) or not seen:
                continue
            score = sum(seen.values()) + (1 if cand == k else 0)
            if score > best_score:
                best, best_score = cand, score
        if best is None:
            return None
        out[i] = best
    return out


def kinds_from_annotation(fn, i) -> bool:
    """The parameter has a type annotation we understood: trust it."""
    try:
        params = [p for p in inspect.signature(fn).parameters.values() if p.default is inspect.Parameter.empty]
        k = kind_of_annotation(params[i].annotation)
        return bool(k and k != "unknown")
    except (TypeError, ValueError, IndexError):
        return False


def constants(fn) -> dict:
    """Numbers and short strings written in the function: boundaries are where the bugs are."""
    found = {"int": [], "float": [], "str": []}
    try:
        tree = ast.parse(textwrap.dedent(inspect.getsource(fn)))
    except (OSError, TypeError, SyntaxError):
        return found
    for n in ast.walk(tree):
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, ast.USub) and isinstance(n.operand, ast.Constant) and type(n.operand.value) in (int, float):
            v = -n.operand.value
        elif isinstance(n, ast.Constant):
            v = n.value
        else:
            continue
        if type(v) is int and abs(v) < 10 ** 9:
            for x in (v - 1, v, v + 1):
                if x not in found["int"]:
                    found["int"].append(x)
            if v not in found["float"]:
                found["float"].append(float(v))
        elif type(v) is float and math.isfinite(v):
            for x in (v - 0.5, v, v + 0.5):
                if x not in found["float"]:
                    found["float"].append(x)
        elif type(v) is str and 0 < len(v) <= 40 and v not in found["str"]:
            found["str"].append(v)
    return {k: v[:15] for k, v in found.items()}


def values_of(kind, extra):
    vals = list(VALUES[kind])
    for v in extra.get(kind, []):
        if v not in vals:
            vals.append(v)
    if kind == "list" and extra.get("int"):
        vals.append(sorted(set(extra["int"]))[:6])
    # lengths at the boundary: a number in the body is often compared with len()
    sizes = [n for n in extra.get("int", []) if 0 < n <= 40][:6]
    if kind == "str":
        vals.extend(x for x in ("a" * n for n in sizes) if x not in vals)
    if kind == "list":
        vals.extend(x for x in (list(range(1, n + 1)) for n in sizes[:4]) if x not in vals)
    if kind == "list_str" and extra.get("str"):
        vals.append(extra["str"][:4])
    return vals


def cases_for(kinds, seed, max_cases, extra=None):
    extra = extra or {}
    base = [VALUES[k][0] for k in kinds]
    out = [list(base)]
    for i, k in enumerate(kinds):
        for v in values_of(k, extra)[1:]:
            a = list(base)
            a[i] = v
            out.append(a)
    rnd = random.Random(seed)
    for _ in range(6):
        out.append([rnd.choice(values_of(k, extra)) for k in kinds])
    seen, uniq = set(), []
    for a in out:
        key = py_repr(tuple(a))
        if key not in seen:
            seen.add(key)
            uniq.append(a)
    return uniq[:max_cases]


def probe_function(name, fn, seed, max_cases):
    try:
        sig = inspect.signature(fn)
    except (TypeError, ValueError):
        return None, "no signature"
    required = [p for p in sig.parameters.values() if p.default is inspect.Parameter.empty and p.kind not in (p.VAR_POSITIONAL, p.VAR_KEYWORD)]
    if any(p.kind is p.KEYWORD_ONLY for p in required):
        return None, "keyword-only parameters"
    params = required
    if not params:
        return None, "no parameters"
    if len(params) > 5:
        return None, "more than 5 parameters"
    kinds = [kind_of(p) for p in params]
    if any(k is None for k in kinds):
        return None, "parameter of an unknown type"
    extra = constants(fn)
    kinds = choose_kinds(fn, kinds, extra)
    if kinds is None:
        return None, "parameter type not found"
    cases = []
    spent = 0.0
    ok = 0
    for args in cases_for(kinds, seed, max_cases, extra):
        r1, t1 = call(fn, args)
        if r1[0] == "blocked":
            return None, "writes files, starts programs or uses the network"
        r2, t2 = call(fn, args)
        spent += t1 + t2
        if not same(r1, r2):
            return None, "not deterministic"
        if t1 > CALL_SLOW:
            break
        if r1[0] == "ok":
            if not literal(r1[1]):
                continue
            text = py_repr(r1[1])
            if len(text) > MAX_REPR:
                continue
            if not literal(args) or len(py_repr(tuple(args))) > MAX_REPR:
                continue
            cases.append({"args": py_repr(tuple(args)), "expect": "ok", "value": text})
            ok += 1
        else:
            if not literal(args):
                continue
            cases.append({"args": py_repr(tuple(args)), "expect": "raises", "value": r1[1]})
        if spent > FUNC_BUDGET:
            break
    if ok == 0:
        return None, "no plain answers"
    return {"name": name, "params": [p.name for p in params], "kinds": kinds, "cases": cases}, None


def main() -> int:
    args = sys.argv[1:]
    root, modname = args[0], args[1]
    skip = set()
    seed = 20261213
    max_cases = 60
    if "--skip" in args:
        skip = set(filter(None, args[args.index("--skip") + 1].split(",")))
    if "--seed" in args:
        seed = int(args[args.index("--seed") + 1])
    if "--max-cases" in args:
        max_cases = int(args[args.index("--max-cases") + 1])
    for p in (os.path.join(root, "src"), root):
        if os.path.isdir(p) and p not in sys.path:
            sys.path.insert(0, p)
    out = sys.stdout
    sys.stdout = io.StringIO()   # the module's prints do not break our JSON lines

    def emit(obj):
        out.write(json.dumps(obj, ensure_ascii=False) + "\n")
        out.flush()

    rel = os.environ.get("PS_MODULE_FILE")
    if rel:
        try:
            with open(os.path.join(root, rel), encoding="utf-8") as fh:
                reason = safe_top_level(fh.read())
        except OSError as e:
            reason = f"not read: {e}"
        if reason:
            emit({"module": modname, "skipped": reason})
            return 0
    sandbox()
    try:
        mod = __import__(modname, fromlist=["*"])
    except BaseException as e:  # noqa: BLE001
        emit({"module": modname, "skipped": f"import failed: {type(e).__name__}"})
        return 0
    for name, fn in sorted(vars(mod).items()):
        if name.startswith("__") or name in skip or not inspect.isfunction(fn) or getattr(fn, "__module__", None) != mod.__name__:
            continue
        if inspect.isgeneratorfunction(fn) or inspect.iscoroutinefunction(fn) or inspect.isasyncgenfunction(fn):
            continue
        try:
            src, start = inspect.getsourcelines(fn)
        except (OSError, TypeError):
            continue
        body = "".join(src)
        if IO_RE.search(body):
            emit({"module": modname, "function": name, "dropped": "input/output, time or randomness in the body", "start": start, "end": start + len(src) - 1})
            continue
        emit({"module": modname, "start_probe": name})
        res, why = probe_function(name, fn, seed, max_cases)
        if res is None:
            emit({"module": modname, "function": name, "dropped": why, "start": start, "end": start + len(src) - 1})
            continue
        res.update({"module": modname, "function": name, "start": start, "end": start + len(src) - 1})
        emit(res)
    emit({"module": modname, "done": True})
    return 0


if __name__ == "__main__":
    sys.exit(main())
