import test from 'node:test'
import assert from 'node:assert/strict'
import {parse} from '../docs/core/fields.js'
import {answerCapture,retryAnswer} from '../docs/engine/answers.js'

const capture=()=>answerCapture('date','en')
const frame=(input,rms,draft=false)=>input.push(new Float32Array(640).fill(rms),rms,draft)

test('only an isolated chat word can trigger Send, including across an automatic restart',()=>{
  for (const lead of [0,12]) {
    const input=answerCapture('chat','en')
    for (let i=0;i<lead;i++) frame(input,0.001)
    assert.equal(input.hasSpeech,false)
    for (let i=0;i<8;i++) frame(input,0.03)
    for (let i=0;i<24;i++) frame(input,0.001)
    assert.equal(input.hasSpeech,true)
    assert.equal(input.isolated(true),false)
    assert.equal(frame(input,0.001),true)
    assert.equal(input.isolated(),lead>0)
    assert.equal(input.isolated(true),true)
    frame(input,0.03)
    assert.equal(input.isolated(true),false)
  }
})

test('a brief word ends on a pause in every field, including without a preview',()=>{
  for (const type of ['text','search','textarea','email','url','tel','number','date','datetime-local','select-one','checkbox']) {
    const input=answerCapture(type,'en')
    frame(input,0)
    for (let i=0;i<35;i++) assert.equal(frame(input,0.001),false)
    for (let i=0;i<2;i++) assert.equal(frame(input,0.004),false)
    for (let i=0;i<24;i++) assert.equal(frame(input,0.001),false)
    assert.equal(frame(input,0.001),true,type)
    const clip=input.retry()
    assert.equal(clip.type,type)
    assert.ok(clip.samples.some(n=>n>0.003))
    for (let i=0;i<100;i++) frame(input,0.001)
    assert.equal(input.retry(),clip)
    frame(input,0.004)
    assert.equal(input.retry(),undefined)
  }
})

test('short text recovery uses only agreeing copies and preserves original repetitions',async()=>{
  const input=answerCapture('text','en')
  for (let i=0;i<5;i++) frame(input,0.01)
  for (let i=0;i<25;i++) frame(input,0)
  const clip=input.retry()
  const results=['Maya, maya.', 'New York, New York.', 'Lee, Lee!', 'Pear, pair.', 'Pear.', 'Tea, key.', '']
  let starts=0, audio=[]
  const session={
    start(){starts++;audio=[]},
    push(chunk,preview){assert.equal(preview,false);audio.push(...chunk)},
    finish(){return results.shift()}
  }
  for (const original of ['Maya.', 'Maya Maya.', 'Very very good.']) {
    assert.equal(await retryAnswer(session,original,clip),original)
  }
  assert.equal(starts,0)
  assert.equal(await retryAnswer(session,'',clip),'Maya')
  assert.equal(audio.filter(n=>n!==0).length,2*5*640)
  assert.equal(await retryAnswer(session,'',clip),'New York')
  assert.equal(await retryAnswer(session,'L.',clip),'Lee')
  assert.equal(await retryAnswer(session,'',clip),'Pear.')
  assert.equal(await retryAnswer(session,'',clip),'')
  assert.equal(results.length,0)
})

test('clipped punctuation needs a matching complete mark on a second reading',async()=>{
  const clip={type:'dictation',language:'en',samples:new Float32Array(640*8).fill(.02)}
  const results=['Question mark.', 'Exclamation mark.', 'Question.', 'Exclamation mark.']
  const session={start(){},push(){},finish(){return results.shift()}}
  assert.equal(await retryAnswer(session,'Question m.',clip),'Question mark.')
  assert.equal(await retryAnswer(session,'Exclamation.',clip),'Exclamation mark.')
  assert.equal(await retryAnswer(session,'Question.',clip),'Question.')
  assert.equal(await retryAnswer(session,'Question.',clip),'Question.')
  assert.equal(await retryAnswer({start:assert.fail},'Question.',{...clip,type:'textarea'}),'Question.')
})

test('dictation recovers a missed comma only on agreeing copies and keeps explicit symbols',async()=>{
  const clip={type:'dictation',language:'en',samples:new Float32Array(640*8).fill(.02)}
  const results=['Comma, comma.', 'Comma, common.', 'Comma, common.', 'Name, name.']
  const session={start(){},push(){},finish(){return results.shift()}}
  assert.equal(await retryAnswer(session,'',clip),'comma')
  assert.equal(await retryAnswer(session,'Comm.',clip),'Comm.')
  assert.equal(await retryAnswer(session,'',clip),'Name')
  for (const text of [',','.','?','!','Comma.', 'Coma.', 'Common.']) {
    assert.equal(await retryAnswer({start:assert.fail},text,clip),text)
  }
})

test('checkbox recovery keeps a clear no and requires matching answers on retry',async()=>{
  const clip={type:'checkbox',language:'en',samples:new Float32Array(640*4).fill(0.01)}
  const results=['Uncheck, uncheck.', 'Yes, no.', 'Maybe, maybe.']
  const session={start(){},push(){},finish(){return results.shift()}}
  assert.equal(await retryAnswer(session,'No.',clip),'No.')
  assert.equal(await retryAnswer(session,'On check.',clip),'Uncheck')
  assert.equal(await retryAnswer(session,'Maybe.',clip),'Maybe.')
  assert.equal(results.length,0)
})

test('only a confirmed second reading recovers a clipped dictation break',async()=>{
  const clip={type:'dictation',language:'en',samples:new Float32Array(640*8).fill(.02)}
  const results=['New line.', 'New paragraph.', 'New York.', 'New line.']
  const session={start(){},push(){},finish(){return results.shift()}}
  assert.equal(await retryAnswer(session,'New.',clip),'New line.')
  assert.equal(await retryAnswer(session,'New paragr.',clip),'New paragraph.')
  assert.equal(await retryAnswer(session,'New.',clip),'New.')
  assert.equal(await retryAnswer(session,'New line. line.',clip),'New line.')
  for (const phrase of ['New York.', 'New line.', 'New paragraph.', 'New line new line.', 'New line. Next.']) {
    assert.equal(await retryAnswer({start:assert.fail},phrase,clip),phrase)
  }
  assert.equal(await retryAnswer({start:assert.fail},'New.',{...clip,type:'textarea'}),'New.')
  assert.deepEqual(results,[])
})

test('commands bypass field-specific retries and can recover without a preview',async()=>{
  const clip={language:'en',samples:new Float32Array(640*4).fill(0.01)}
  const results=['Bag, bag.', 'Back, back!', '', '', 'Back, back.', 'Skip, skip.']
  const session={start(){},push(){},finish(){return results.shift()}}
  for (const type of ['date','number','checkbox','text']) {
    assert.equal(await retryAnswer(session,'Skip.',{...clip,type}),'Skip.')
    assert.equal(await retryAnswer(session,'Back!',{...clip,type}),'Back!')
  }
  assert.equal(await retryAnswer(session,'Bag.',{...clip,type:'text'}),'Bag.')
  assert.equal(await retryAnswer(session,'Bag.',{...clip,type:'text'}),'Back')
  assert.equal(await retryAnswer(session,'',{...clip,type:'date'}),'Back')
  assert.equal(await retryAnswer(session,'',{...clip,type:'number'}),'Skip')
  assert.equal(results.length,0)
})

test('URL dictation retries incomplete domains and preserves valid final addresses',async()=>{
  const input=answerCapture('address','en')
  for (let i=0;i<48;i++) frame(input,0.03)
  for (let i=0;i<25;i++) frame(input,0)
  const clip=input.retry()
  const results=['Example.com. Example.com.', 'Wrong. Wrong.', 'Still incomplete.']
  const session={start(){},push(){},finish(){return results.shift()}}
  assert.equal(await retryAnswer(session,'Example dot com.',clip),'Example dot com.')
  assert.equal(await retryAnswer(session,'Example.c.',clip),'Example.com')
  assert.equal(await retryAnswer(session,'Exactly.',clip),'Exactly.')
  assert.equal(results.length,0)
})

test('one short answer can finish without a preview, even at microphone startup',()=>{
  for (const delay of [0,100]) {
    const input=capture()
    for (let i=0;i<delay;i++) assert.equal(frame(input,0.0001),false)
    for (let i=0;i<5;i++) assert.equal(frame(input,0.003),false)
    for (let i=0;i<24;i++) assert.equal(frame(input,0.0001),false)
    assert.equal(frame(input,0.0001),true)
    const clip=input.retry()
    assert.equal(clip.language,'en')
    assert.ok(clip.samples.some(v=>v>0.002))
    assert.ok(clip.samples.length<=40*640)
  }
})

test('ignore silence, steady background and isolated clicks, never replay a longer phrase',()=>{
  for (const background of [0,0.004]) {
    const input=capture()
    for (let i=0;i<100;i++) assert.equal(frame(input,i===10?0.04:background),false)
    assert.equal(input.retry(),undefined)
  }
  const long=capture()
  frame(long,0)
  for (let i=0;i<50;i++) assert.equal(frame(long,0.02,true),false)
  for (let i=0;i<24;i++) assert.equal(frame(long,0,true),false)
  assert.equal(frame(long,0,true),true)
  assert.equal(long.retry(),undefined)
})

test('a second decode can recover an empty final without overwriting valid words or guessing',async()=>{
  const input=capture()
  for (let i=0;i<5;i++) frame(input,0.005)
  frame(input,0)
  const clip=input.retry()
  const results=['Today.', 'No.', 'No.']
  let starts=0, frames=[]
  const session={
    start(language) {assert.equal(language,'en');starts++;frames=[]},
    push(chunk,preview) {assert.equal(preview,false);frames.push(chunk)},
    finish() {return results.shift()}
  }
  assert.equal(await retryAnswer(session,'Now...',clip),'Now...')
  assert.equal(starts,0)
  assert.equal(await retryAnswer(session,'',clip),'Today.')
  assert.equal(starts,1)
  assert.ok(frames[0].every(v=>v===0) && frames.at(-1).every(v=>v===0))
  assert.ok(frames.some(chunk=>chunk.some(v=>v>0.005)))
  assert.equal(await retryAnswer(session,'No.',clip),'No.')
  assert.equal(starts,3)
})

test('a short spoken number is recovered once and inserted as digits',async()=>{
  const input=answerCapture('number','en')
  for (let i=0;i<4;i++) frame(input,0.02)
  for (let i=0;i<24;i++) assert.equal(frame(input,0),false)
  assert.equal(frame(input,0),true)
  const clip=input.retry()
  const travelers={type:'number',min:'1',max:'12'}
  const attempts=['Two, two.', '2, 2...', 'two, three', 'three, two', 'Thirteen, thirteen.']
  let starts=0
  const session={
    start(){starts++},
    push(){},
    finish(){return attempts.shift()}
  }
  assert.equal(parse(travelers,await retryAnswer(session,'Two...',clip)),'2')
  assert.equal(await retryAnswer(session,'22',clip),'22')
  assert.equal(starts,0)
  assert.equal(parse(travelers,await retryAnswer(session,'',clip)),'2')
  assert.equal(parse(travelers,await retryAnswer(session,'unrecognized',clip)),'2')
  assert.equal(await retryAnswer(session,'',clip),'')
  assert.equal(parse(travelers,await retryAnswer(session,'',clip)),null)
  assert.equal(attempts.length,0)
})

test('browser commands survive structured answer validation without a second guess',async()=>{
  for (const type of ['number','date','checkbox','address','select-one']) {
    for (const text of ['Go to field number five.', 'Press reset button.', 'Go to link six.', 'Change to mode chat.']) {
      assert.equal(await retryAnswer({start:assert.fail},text,{type,language:'en',samples:new Float32Array(640).fill(.2)}),text)
    }
  }
})
