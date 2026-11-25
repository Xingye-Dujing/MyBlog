#!/usr/bin/env python3
"""Apply the OMM-only shared-UI migration to a freshly generated visualization page.

    python tools/migrate_omm_visualization.py --root D:/blog/web
    python tools/migrate_omm_visualization.py --root D:/blog/web --check

The shared core generates a product-neutral page for both products. This script
is the single OMM-specific step after that generation: it swaps the private
dialogs/selects for the ZEN UI components and drops the radius that CaiXiHui
keeps. Rules live in tools/omm_migration.json and are applied in reverse array
order (the chronology they were authored in). Every rule must match exactly
once; a stale anchor is a hard error, never a silently skipped migration.
"""

from __future__ import annotations

import argparse
import json
import pathlib
import subprocess
import sys
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent
RULES = HERE / 'omm_migration.json'
TARGET = pathlib.Path('public') / 'omm-visualization.html'
CORE_BUILD = REPO / 'third_party' / 'zenviz-core' / 'build.py'


def load_rules() -> list[dict]:
    """Read the anchored replacements from the versioned rule file."""
    return json.loads(RULES.read_text(encoding='utf-8'))['replacements']


def migrate(text: str, rules: list[dict]) -> str:
    """Apply every rule in reverse order, refusing a missing or ambiguous anchor."""
    for rule in reversed(rules):
        name = rule.get('name', '<unnamed>')
        if rule.get('kind') == 'span':
            start, end = rule['start'], rule['end']
            if text.count(start) != 1 or text.count(end) != 1:
                raise SystemExit(f'[omm-migrate] span anchor not unique in {name}')
            begin = text.index(start)
            finish = text.index(end, begin) + len(end)
            text = text[:begin] + rule['new'] + text[finish:]
        else:
            old = rule['old']
            count = text.count(old)
            if count != 1:
                raise SystemExit(f'[omm-migrate] anchor count={count} for {name}: {old[:80]!r}')
            text = text.replace(old, rule['new'], 1)
    return text


def normalize(text: str) -> str:
    """Compare content, not the CRLF a Windows checkout may introduce."""
    return text.replace('\r\n', '\n')


def main() -> None:
    """Run the migration, or verify the committed artifact is its result."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=pathlib.Path, default=REPO)
    parser.add_argument(
        '--check',
        action='store_true',
        help='regenerate from the shared core into a temp dir, migrate, and compare with --root',
    )
    args = parser.parse_args()

    rules = load_rules()
    target = args.root / TARGET

    if args.check:
        if not CORE_BUILD.is_file():
            raise SystemExit('[omm-migrate] shared core is not checked out')
        with tempfile.TemporaryDirectory(prefix='zenviz-omm-') as tmp:
            subprocess.run(
                [sys.executable, str(CORE_BUILD), '--product', 'omm', '--root', tmp],
                check=True,
                capture_output=True,
                text=True,
            )
            generated = (pathlib.Path(tmp) / TARGET).read_text(encoding='utf-8')
            expected = migrate(generated, rules)
        actual = target.read_text(encoding='utf-8')
        if normalize(expected) != normalize(actual):
            raise SystemExit(
                '[omm-migrate] artifact does not match generate+migrate; '
                'run build.py then tools/migrate_omm_visualization.py'
            )
        print(f'[omm-migrate] OK: {target} matches generate+migrate ({len(rules)} rules)')
        return

    original = target.read_text(encoding='utf-8')
    migrated = migrate(original, rules)
    with target.open('w', encoding='utf-8', newline='\n') as fh:
        fh.write(migrated)
    print(f'[omm-migrate] migrated {target} ({len(rules)} rules)')


if __name__ == '__main__':
    main()
