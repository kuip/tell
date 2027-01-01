import {navigationCommand,normalize,parse} from '../core/fields.js'
import {browserCommand,modeCommand} from '../core/commands.js'
import {spokenAddress,webAddress} from '../core/address.js'

// The worklet delivers 40 ms at 16 kHz. Short answers can be over before
// the first preview. Keep up to 1.2 s of activity, or 4 s for a spoken URL.
const frame = 640
const pause = 25
const minActive = 2
const breaks=['new line','new paragraph']
function clippedBreak(word) {
  if (!word.startsWith('new') || breaks.includes(word)) return false
  if (breaks.some(cmd=>cmd.startsWith(word))) return true
  const fragment=word.match(/^new [a-z]+\. ([a-z]+)$/)?.[1]
  return fragment && breaks.some(cmd=>cmd.split(' ').some(part=>part.startsWith(fragment)))
}
export function answerCapture(type, language) {
  const limit=type==='address' ? 100 : 30
  // Reassess the first frames when we learn the background level. A word
  // can start on the very first frame, before we hear any room noise.
  const levels = []
  const recent = []
  let peak = 0, held
  function threshold() {
    // Ignore digital silence at startup once we have a second of room
    // sound. A single zero shouldn't make a quiet room look like speech.
    const tail = levels.slice(-pause).sort((a,b)=>a-b)
    const floor = tail.length===pause ? tail[5] : tail[0] || 0
    return Math.max(0.0005, floor*2.5, peak*0.1)
  }
  function clip(cutoff) {
    const first = levels.findIndex(n=>n>=cutoff)
    const last = levels.findLastIndex(n=>n>=cutoff)
    const offset = levels.length-recent.length
    if (first<offset || last-first>=limit || levels.filter(n=>n>=cutoff).length<minActive) return
    const frames = recent.slice(Math.max(0,first-offset-2),last-offset+9)
    const samples = new Float32Array(frames.length*frame)
    frames.forEach((chunk,i)=>samples.set(chunk,i*frame))
    return {type,language,samples}
  }
  return {
    get hasSpeech() {
      const cutoff=threshold()
      return levels.filter(n=>n>=cutoff).length>=minActive
    },
    // Sending a message requires silence on both sides of a single word.
    // Measure the original audio, never the padding added by retryAnswer.
    isolated(afterPause=false) {
      if (type!=='chat') return false
      const cutoff=threshold()
      const first=levels.findIndex(n=>n>=cutoff)
      const last=levels.findLastIndex(n=>n>=cutoff)
      return first>=0 && (afterPause || first>=6) && last-first<limit &&
        levels.filter(n=>n>=cutoff).length>=minActive && levels.length-1-last>=pause
    },
    push(chunk, rms, draft) {
      peak = Math.max(peak,rms)
      levels.push(rms)
      recent.push(chunk.slice())
      if (recent.length>limit+30) recent.shift()
      if (levels.length<pause) return false
      const cutoff = threshold()
      if (held && rms>=held.cutoff) held=undefined
      let active = 0
      for (let i=levels.length-1; i>=0; i--) {
        if (levels[i]<cutoff) continue
        if (i>=levels.length-pause) return false
        if (++active>=minActive) {
          // A manual Stop can arrive long after the word leaves recent.
          if (!held) held={cutoff,clip:clip(cutoff)}
          return true
        }
      }
      return draft && levels.slice(-pause).every(n=>n<Math.max(0.0005,peak*0.1))
    },
    retry() {
      return held ? held.clip : clip(threshold())
    }
  }
}

// A short number may be below the recognizer's speech threshold. When
// replaying two copies, accept a single number or two agreeing readings.
// Never collapse digits in the user's original transcript.
function repeatedNumber(text) {
  const field = {type:'number'}
  if (parse(field,text)!==null) return text
  const pair = normalize(text).split(/[,.!?…]*\s+/)
  if (pair.length!==2) return null
  const first = parse(field,pair[0])
  return first!==null && first===parse(field,pair[1]) ? first : null
}

// Only collapse copies we made ourselves. Preserve spelling and case,
// and never merge two different guesses into the user's answer.
function repeatedText(text) {
  const words = text.trim().split(/\s+/)
  if (words.length===1) return normalize(text) ? text.trim() : null
  if (words.length%2) return null
  const first = words.slice(0,words.length/2).join(' ')
  const second = words.slice(words.length/2).join(' ')
  return normalize(first)===normalize(second) ? first.replace(/[,!.?…]+$/,'') : null
}

// Re-decode a missed short answer with consistent leading and trailing
// silence. Never substitute a speculative preview for a final transcript.
export async function retryAnswer(session, text, {type,language,samples}) {
  // A command is valid even where an ordinary word would fail validation.
  if (modeCommand(text) || navigationCommand(text) || browserCommand(text)) return text
  const calendar = ['date','datetime-local','time'].includes(type)
  const numeric = type==='number'
  const checkbox = type==='checkbox'
  const address = type==='address'
  if (address && webAddress(spokenAddress(text))) return text
  const structured = calendar || numeric || checkbox || address
  const initial = !structured && /^\p{L}\.$/u.test(text.trim())
  const word=normalize(text)
  // A faint final consonant can change "back" to "bag" or "skip" to
  // "skib". Never use a near match itself as a navigation command.
  const checkCommand=/^(ba[a-z]{1,2}|ski[a-z]?)$/.test(word) && ['en','auto'].includes(language)
  // At microphone startup a short "new line" can be cut to "New." or
  // followed by a repeated fragment. Only a full second reading can act.
  const dictating=(type==='dictation' || type==='chat') && ['en','auto'].includes(language)
  if (dictating && /^[,.!?]$/.test(text.trim())) return text
  const checkBreak=dictating && clippedBreak(word)
  // A clipped "question mark" can also be the ordinary word "question".
  // Recheck the audio at a slower speed and require both words.
  const mark=dictating && word.match(/^(?:the )?(question|exclamation)(?: mark\.)?(?: m| ma| mar| mark)?$/)?.[1]
  const checkMark=mark && word!==mark+' mark'
  const checkComma=dictating && word!=='comma' && 'comma'.startsWith(word)
  if (word && !initial && !checkCommand && !checkBreak && !checkMark && !checkComma && (!structured || parse({type},text)!==null)) return text
  let peak = 0
  for (const sample of samples) peak = Math.max(peak,Math.abs(sample))
  if (!peak) return text
  const threshold = peak*0.02
  const start = Math.max(0,samples.findIndex(n=>Math.abs(n)>threshold)-80)
  const end = Math.min(samples.length,samples.findLastIndex(n=>Math.abs(n)>threshold)+160)
  const gain = Math.min(64,0.35/peak)
  // A single syllable may never trigger the model's voice detector.
  // Give it two copies separated by 200 ms, then try a padded single.
  const passes = checkMark ? [[20,0.8]] :
    checkBreak ? [[16,1]] :
    address ? [[4,1,true],[4,1]] :
    checkCommand ? [[16,1,true]] :
    numeric ? [[16,1,true],[4,1.15,true]] :
    checkbox ? [[4,1.15,true],[4,1,true]] :
    calendar ? [[4,1],[8,1.15]] : [[16,1,true],[4,1]]
  // Slowing a missed short word can recover "comma". Keep the usual
  // recovery path unless both copies agree on the punctuation command.
  if (checkComma) passes.unshift([16,0.8,true])
  // These fields normally use different padding. Give missed commands
  // the same chance at recovery that they get in an ordinary text field.
  if (!checkCommand && (calendar || checkbox) && (!word || /^[bs]$/.test(word))) passes.push([16,1,true,true])
  for (const [lead,speed,double,commandOnly] of passes) {
    const count = Math.floor((end-start)/speed)
    const repeat = double ? count+5*frame : 0
    const audio = new Float32Array((lead+14)*frame + count + repeat)
    for (let i=0; i<count; i++) {
      const position = start+i*speed
      const j = Math.floor(position), t = position-j
      audio[lead*frame+i] = gain*((1-t)*samples[j]+t*(samples[j+1] || 0))
    }
    if (double) audio.copyWithin(lead*frame+repeat, lead*frame, lead*frame+count)
    session.start(language)
    for (let i=0; i<audio.length; i+=frame) await session.push(audio.subarray(i,i+frame),false)
    const second = await session.finish()
    if (checkMark) return normalize(second)===mark+' mark' ? second : text
    if (checkBreak) return breaks.includes(normalize(second)) ? second : text
    if (checkComma && speed===0.8) {
      if (/^comma[,.!?…]*\s+comma$/i.test(normalize(second))) return 'comma'
      if (word && !initial) return text
      continue
    }
    const reading = double ? repeatedText(second) : second
    if (reading && browserCommand(reading)) return word ? text : reading
    if (address) {
      if (reading && webAddress(spokenAddress(reading))) return reading
      continue
    }
    if (reading && navigationCommand(reading)) {
      if (!word || (double && second.trim().split(/\s+/).length===2 && normalize(reading)[0]===word[0])) return reading
      continue
    }
    if (checkCommand || commandOnly) return text
    if (numeric) {
      const number = repeatedNumber(second)
      if (number!==null) return number
      continue
    }
    if (double) {
      if (checkbox) {
        // In particular, "on check" is ambiguous. Require two matching
        // readings of a recognized command before changing a checkbox.
        if (reading && /\s/.test(second.trim()) && parse({type},reading)!==null) return reading
        continue
      }
      // The model can abbreviate a syllable to an initial. Expand it
      // only when both copies give the same word with that initial.
      if (initial) {
        const pair = second.trim().split(/\s+/).length===2
        return pair && reading && normalize(reading).startsWith(normalize(text)) ? reading : text
      }
      if (reading) return reading
      continue
    }
    if (!calendar || parse({type},second)) return second
    if (!text.trim()) text = second
  }
  return text
}
