from __future__ import annotations

import ast
import subprocess
import sys
from pathlib import Path

DOMAIN_DIR = Path(__file__).resolve().parents[1] / "domain"


def test_domain_sources_do_not_reference_ortools() -> None:
    for path in DOMAIN_DIR.glob("*.py"):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert alias.name != "ortools" and not alias.name.startswith("ortools.")
            elif isinstance(node, ast.ImportFrom) and node.module:
                assert node.module != "ortools" and not node.module.startswith("ortools.")


def test_domain_imports_when_ortools_is_blocked() -> None:
    code = """
import importlib.abc
import sys

class BlockOrtools(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path, target=None):
        if fullname == "ortools" or fullname.startswith("ortools."):
            raise ModuleNotFoundError("ortools blocked for domain isolation test")
        return None

sys.meta_path.insert(0, BlockOrtools())
import backend.domain.models
import backend.domain.seed
import backend.domain.verifier
import backend.domain.diff
assert "ortools" not in sys.modules
"""
    result = subprocess.run(
        [sys.executable, "-c", code],
        cwd=DOMAIN_DIR.parents[1],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr
