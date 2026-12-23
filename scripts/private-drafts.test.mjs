import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { loadPrivateDraft } from '../src/lib/private-drafts.js'

function withDraft(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'private-drafts-'))
  try {
    fs.mkdirSync(path.join(root, 'private'))
    fs.writeFileSync(
      path.join(root, 'private', 'demo.yaml'),
      "title: Demo\nupdated: '2026-01-01'\nsections: []\n"
    )
    run(root)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

test('drafts load only in dev with SHOW_PRIVATE=1', () => {
  withDraft((root) => {
    const on = { SHOW_PRIVATE: '1' }
    assert.equal(loadPrivateDraft('demo', { dev: true, env: on, root })?.title, 'Demo')
    assert.equal(loadPrivateDraft('demo', { dev: false, env: on, root }), null)
    assert.equal(loadPrivateDraft('demo', { dev: true, env: {}, root }), null)
    assert.equal(loadPrivateDraft('demo', { dev: true, env: { SHOW_PRIVATE: '0' }, root }), null)
  })
})

test('a missing draft is not an error', () => {
  withDraft((root) => {
    assert.equal(loadPrivateDraft('none', { dev: true, env: { SHOW_PRIVATE: '1' }, root }), null)
  })
})

test('private/ is ignored and never tracked by the public repository', () => {
  assert.equal(execFileSync('git', ['ls-files', '--', 'private'], { encoding: 'utf8' }), '')
  // Exits non-zero, and so throws, if the path is not ignored.
  execFileSync('git', ['check-ignore', '-q', 'private/insertion.yaml'])
})
