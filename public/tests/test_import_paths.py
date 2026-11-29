# -*- coding: utf-8 -*-
"""锁定 agent_workspace 的导入方式。

包内有一个 ``types.py``，因此不要把 ``agent_workspace/`` 本身放进 sys.path。
唯一支持的用法是把 ``public/`` 放进 sys.path，再以 ``agent_workspace.<模块>``
的包路径导入（conftest.py 已如此配置）。Python 3.12 下扁平导入不一定立即失败，
所以测试直接锁定标准库 ``types`` 没有被项目模块遮蔽。
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

PUBLIC = Path(__file__).resolve().parents[1]
PKG = PUBLIC / 'agent_workspace'


def _run(code: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, '-c', code],
        cwd=str(PUBLIC),
        capture_output=True,
        text=True,
        encoding='utf-8',
        errors='replace',
    )


def test_package_path_import_is_supported():
    result = _run(
        "import sys; sys.path.insert(0, %r); "
        "import agent_workspace.omm_data as d; "
        "import agent_workspace.omm_validators as v; "
        "print(d.VERSION, callable(v.validate))" % str(PUBLIC)
    )
    assert result.returncode == 0, result.stderr
    assert 'True' in result.stdout


def test_package_import_does_not_shadow_stdlib_types():
    result = _run(
        "import sys; sys.path.insert(0, %r); "
        "import types; import agent_workspace.omm_data; "
        "print(types.__file__)" % str(PUBLIC)
    )
    assert result.returncode == 0, result.stderr
    assert str(PKG / 'types.py') not in result.stdout
