import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const source = readFileSync(new URL('../docs/engine/mic.js', import.meta.url), 'utf8')
for (const sampleRate of [44100, 48000]) {
  test('one second of audio at ' + sampleRate + ' Hz yields 25 complete 40 ms frames', () => {
    let processor
    const frames = []
    runInNewContext(source, {
      sampleRate, AudioWorkletProcessor:class {},
      registerProcessor(name, Worklet) {
        processor = new Worklet()
        processor.port = {postMessage: frame => frames.push(frame.slice())}
      }
    })
    const samples = new Float32Array(sampleRate).fill(0.25)
    for (let i=0; i<samples.length; i+=128) processor.process([[samples.subarray(i,i+128)]])
    assert.equal(frames.length,25)
    assert.ok(frames.every(frame => frame.length === 640 && frame.every(x => x === 0.25)))
  })
}
