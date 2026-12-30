import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runtimeFiles} from '../extension/assets.mjs'

test('the unpacked extension contains the current Pages styles and speech runtime', () => {
  for (const file of runtimeFiles) {
    const source = readFileSync(new URL('../docs/'+file,import.meta.url))
    const copy = readFileSync(new URL('../extension/runtime/'+file,import.meta.url))
    assert.ok(copy.equals(source), file+' is out of date. Run npm run build:extension.')
  }
})
