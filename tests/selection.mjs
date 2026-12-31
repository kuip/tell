import test from 'node:test'
import assert from 'node:assert/strict'
import {speech} from '../docs/engine/speech.js'
import {packFor} from '../docs/engine/catalog.js'

test('selection starts a transfer, shares it across languages and aborts obsolete requests',async t=>{
  const calls=[]
  t.mock.method(globalThis,'fetch',(_,{signal})=>new Promise((resolve,reject)=>{
    calls.push({signal,resolve})
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
  }))
  const mic=speech({state:()=>{}})
  const events=[]
  const first=mic.prepare(packFor('en','parakeet'),(...args)=>events.push(args))
  assert.equal(calls.length,1)
  assert.ok(mic.idle && mic.downloading)
  assert.equal(mic.prepare(packFor('auto','parakeet'),assert.fail),first)
  mic.cancel()
  assert.ok(!calls[0].signal.aborted,'canceling recording preserves a transfer')
  const next=mic.prepare(packFor('en','blood'),()=>{})
  assert.ok(calls[0].signal.aborted)
  await first
  assert.equal(events.length,2)
  assert.equal(events.at(-1)[0],null)
  assert.equal(mic.prepare(packFor('ru','blood'),assert.fail),next)
  assert.equal(calls.length,2)
  mic.cancel(true)
  await next
  assert.ok(calls[1].signal.aborted)
  assert.ok(!mic.downloading && !mic.ready)
})

test('failed transfers stay stopped until an explicit retry',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}))
  const mic=speech({state:()=>{}})
  const errors=[]
  const request=()=>mic.prepare(packFor('en','parakeet'),(_,error)=>{if(error) errors.push(error)})
  await request()
  assert.equal(fetch.mock.callCount(),1)
  assert.match(errors[0],/503/)
  assert.ok(!mic.ready && !mic.downloading)
  await request()
  assert.equal(fetch.mock.callCount(),2)
})

test('shared preferences accept only known models and languages and omit unrelated settings',async()=>{
  const {selection}=await import('../docs/engine/preferences.js')
  assert.deepEqual(selection({engine:'blood',language:'ru',autoListen:true}),{engine:'blood',language:'ru'})
  assert.deepEqual(selection({engine:'parakeet',language:'fr'}),{engine:'parakeet',language:'fr'})
  assert.equal(selection({engine:'unknown',language:'en'}),undefined)
  assert.equal(selection({engine:'qwen',language:'unknown'}),undefined)
  assert.equal(selection(null),undefined)
})
