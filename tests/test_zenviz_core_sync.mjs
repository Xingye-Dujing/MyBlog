/* Guard: public/omm-visualization.html must be generated, then migrated for OMM. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '..')
const build = join(repo, 'third_party/zenviz-core/build.py')
const migrate = join(repo, 'tools/migrate_omm_visualization.py')
const committed = join(repo, 'public/omm-visualization.html')
const python = process.env.PYTHON || 'python'

test('omm-visualization.html matches the shared core generator plus the OMM migration', (t) => {
  if (!existsSync(build) || !existsSync(migrate)) {
    t.skip('zen viz-core submodule or the OMM migration tool is missing')
    return
  }
  const out = mkdtempSync(join(tmpdir(), 'zenviz-omm-'))
  try {
    const generated = spawnSync(python, [build, '--product', 'omm', '--root', out], { encoding: 'utf8' })
    assert.equal(generated.status, 0, `build.py failed: ${generated.stderr}`)
    const migrated = spawnSync(python, [migrate, '--root', out], { encoding: 'utf8' })
    assert.equal(migrated.status, 0, `OMM migration failed: ${migrated.stderr}`)
    // Windows checkouts turn the generated LF file into CRLF; compare content,
    // not the working-tree line endings.
    const normalize = (p) => readFileSync(p).toString('utf8').replace(/\r\n/g, '\n')
    const artifact = join(out, 'public/omm-visualization.html')
    assert.equal(
      normalize(artifact),
      normalize(committed),
      'regenerate with build.py and tools/migrate_omm_visualization.py instead of editing by hand',
    )
    // A second migration must fail loudly on a stale anchor, never no-op silently.
    const twice = spawnSync(python, [migrate, '--root', out], { encoding: 'utf8' })
    assert.notEqual(twice.status, 0, 'migration must refuse an already migrated artifact')
    assert.match(twice.stderr, /anchor count=0/)

    const page = normalize(committed)
    for (const token of ['zen/zen.css', 'zen/products/visualization.css',
      'data-omm-app="visualization"', 'ZenUI', 'data-zen-select']) {
      assert.ok(page.includes(token), `OMM migration missing ${token}`)
    }
    for (const token of ['<style>', 'function applyRadius()', 'radiusrow', 'zenviz.radius',
      'class="zen-select', 'zenchange', 'id="preview-modal"']) {
      assert.ok(!page.includes(token), `legacy private shell leaked back: ${token}`)
    }
    // Functional fixes from the shared core must survive the migration.
    for (const token of ['function parseRows', 'payloadCSV(payload)', 'save-review-btn',
      'lib/data-viz.js']) {
      assert.ok(page.includes(token), `functional fix missing: ${token}`)
    }
    // Both products ship the same view switch; only the compile hook differs.
    for (const token of ['id="view-interactive"', 'id="view-latex"', 'id="latex-view"',
      'id="latex-frame"', 'function openLatexView()', 'window.ZenVizTex.compile',
      'http://127.0.0.1:8123']) {
      assert.ok(page.includes(token), `view switch piece missing: ${token}`)
    }
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})
