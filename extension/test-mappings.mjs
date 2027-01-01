// Exercise the real options page and extension storage in a fresh offline profile.
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {ggufPacks} from '../docs/engine/catalog.js'
const {chromium}=await import(process.env.TELL_PLAYWRIGHT || 'playwright')
const dir=process.env.TELL_EXTENSION_DIR || fileURLToPath(new URL('.',import.meta.url))
const context=await chromium.launchPersistentContext('',{
  channel:'chromium',headless:true,offline:true,
  args:['--host-resolver-rules=MAP * ~NOTFOUND','--disable-extensions-except='+dir,'--load-extension='+dir]
})
try {
  const worker=context.serviceWorkers()[0] || await context.waitForEvent('serviceworker')
  const page=context.pages()[0]
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.goto(new URL('settings.html',worker.url()).href)
  await page.evaluate(()=>chrome.storage.local.set({mappings:[]}))
  await page.reload()
  const rows=page.locator('#mappings li')
  const button=(i,action)=>rows.nth(i).locator('[data-action='+action+']')
  const add=page.locator('#addMapping')
  const saved=()=>page.evaluate(async()=>(await chrome.storage.local.get('mappings')).mappings)
  async function check(expected) {
    await page.waitForFunction(n=>document.querySelectorAll('#mappings li').length===n,expected.length)
    assert.deepEqual(await saved(),expected)
    assert.deepEqual(await rows.evaluateAll(items=>items.map(row=>({
      from:row.querySelector('[name=from]').value,
      to:row.querySelector('[name=to]').value,
      engine:row.querySelector('[name=engine]').value,
      ...(row.querySelector('[name=match]').value && {match:row.querySelector('[name=match]').value})
    }))),expected)
  }
  async function create({from,to,engine}) {
    await page.fill('#mappingFrom',from)
    await page.fill('#mappingTo',to)
    await page.selectOption('#mappingEngine',engine)
    await add.click()
  }
  await page.waitForSelector('#noMappings')
  await check([])
  assert.equal(await add.isDisabled(),true)
  await page.fill('#mappingFrom','   ')
  assert.equal(await add.isDisabled(),true)
  assert.equal(await page.inputValue('#mappingEngine'),'')
  assert.equal(await page.locator('#mappingEngine option:checked').innerText(),'All models')
  const models=await page.locator('#mappingEngine option').evaluateAll(options=>options.map(o=>o.value))
  assert.deepEqual(models.sort(),['','blood',...ggufPacks.map(pack=>pack.engine)].sort())

  const all={from:'get hub',to:'GitHub',engine:''}
  const one={from:'um',to:'',engine:'blood'}
  await create(all)
  await check([all])
  await create(one)
  await check([all,one])
  assert.ok(await button(0,'up').isDisabled())
  assert.ok(await button(1,'down').isDisabled())
  const phrase=rows.first().locator('[name=from]')
  await phrase.fill('   ')
  await phrase.press('Enter')
  await page.waitForSelector('#mappingStatus.error')
  assert.deepEqual(await saved(),[all,one])
  for (const [name,value] of [['from','git hub'],['to','GitHub.com']]) {
    const field=rows.first().locator('[name='+name+']')
    await field.fill(value)
    await field.blur()
    all[name]=value
    await check([all,one])
  }
  one.engine='whisper'
  await rows.last().locator('[name=engine]').selectOption(one.engine)
  await check([all,one])
  one.match='navigation'
  await rows.last().locator('[name=match]').selectOption(one.match)
  await check([all,one])
  await button(1,'up').click()
  await check([one,all])
  await page.reload()
  await check([one,all])
  await page.setViewportSize({width:360,height:720})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
  await button(0,'down').click()
  await check([all,one])
  await button(0,'remove').click()
  await check([one])
  // A failed write must leave the last saved rules intact until Retry.
  await page.evaluate(()=>{
    const storage=chrome.storage.local
    const set=storage.set.bind(storage)
    storage.set=async()=>{
      storage.set=set
      throw Error('Simulated write failure')
    }
  })
  await button(0,'remove').click()
  await page.waitForSelector('#retryMapping')
  assert.deepEqual(await saved(),[one])
  await page.click('#retryMapping')
  await page.waitForSelector('#retryMapping',{state:'hidden'})
  await check([])
  await page.reload()
  await page.waitForSelector('#noMappings')
  await check([])
  assert.deepEqual(errors,[])
  console.log('Passed global and per-model mappings, blank replacements, edits, ordering, removal, retry and reload.')
} finally {
  await context.close()
}
