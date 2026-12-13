"""ProjectScore: runs generated Python test files one test at a time and prints the result of each.

    python runner.py <root> <tests/test_x.py> [...]

One JSON line per test: {"id": "tests/test_x.py::TestX::test_f", "status": "pass"|"fail"|"error"}, then
{"done": true}. Works without pytest (unittest only). A line {"start": id} goes before each test, so a
test that hangs is known even when the process is killed by the time-out.
"""
from __future__ import annotations

import importlib.util
import io
import json
import os
import sys
import unittest


def main() -> int:
    root = sys.argv[1]
    for p in (os.path.join(root, "src"), root):
        if os.path.isdir(p) and p not in sys.path:
            sys.path.insert(0, p)
    out = sys.stdout
    sys.stdout = io.StringIO()

    def emit(obj):
        out.write(json.dumps(obj, ensure_ascii=False) + "\n")
        out.flush()

    for rel in sys.argv[2:]:
        path = os.path.join(root, rel)
        name = "ps_gen_" + os.path.splitext(os.path.basename(rel))[0]
        try:
            spec = importlib.util.spec_from_file_location(name, path)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
        except BaseException as e:  # noqa: BLE001
            emit({"file": rel, "load_error": type(e).__name__})
            continue
        loader = unittest.TestLoader()
        for cls_name, cls in sorted(vars(mod).items()):
            if not (isinstance(cls, type) and issubclass(cls, unittest.TestCase)):
                continue
            for meth in loader.getTestCaseNames(cls):
                tid = f"{rel}::{cls_name}::{meth}"
                emit({"start": tid})
                result = unittest.TestResult()
                try:
                    cls(meth).run(result)
                    status = "pass" if result.wasSuccessful() else ("error" if result.errors else "fail")
                except BaseException:  # noqa: BLE001
                    status = "error"
                emit({"id": tid, "status": status})
    emit({"done": True})
    return 0


if __name__ == "__main__":
    sys.exit(main())
