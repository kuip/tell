export const normalize = text => text.trim().toLowerCase().replace(/[.!?,…]+$/, '').trim()

export function navigationCommand(phrase) {
  const word=normalize(phrase)
  if (word==='skip' || word==='next field') return 'skip'
  if (word==='back' || word==='previous field') return 'back'
  return null
}

const months = 'january february march april may june july august september october november december'.split(' ')
const small = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
const tens = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')
const pad = n => String(n).padStart(2,'0')

function number(text) {
  if (/^\d{1,2}$/.test(text)) return Number(text)
  if (small.includes(text)) return small.indexOf(text)
  const [ten,unit,...rest] = text.split(/[ -]/)
  if (!tens.includes(ten) || rest.length || (unit && !small.slice(1,10).includes(unit))) return NaN
  return (2 + tens.indexOf(ten))*10 + (unit ? small.indexOf(unit) : 0)
}

export function cardinal(text) {
  return text.replace(/^(\d+)(?:st|nd|rd|th)$/, '$1')
    .replace(/\b(first|second|third|fifth|eighth|ninth|twelfth|[a-z]+tieth)$/, word =>
      ({first:'one',second:'two',third:'three',fifth:'five',eighth:'eight',ninth:'nine',twelfth:'twelve'})[word] || word.replace(/ieth$/, 'y'))
    .replace(/([a-z])th$/, '$1')
}

function namedDate(text, now) {
  const match = text.match(/^([a-z]+) (?:the )?(.+?)(?:,? (\d{4}))?$/)
  if (!match || !months.includes(match[1])) return null
  const day = cardinal(match[2])
  return [match[3] || now.getFullYear(), pad(months.indexOf(match[1])+1), pad(number(day))].join('-')
}

function timeValue(text) {
  if (text==='noon' || text==='midday') return '12:00'
  if (text==='midnight') return '00:00'
  const clock = text.replace(/\s*([ap])\.?\s*m\.?$/, ' $1m').replace(/ o['’]?clock\b/, '')
  const [,digits,period] = clock.match(/^(.+?)(?: ([ap]m))?$/) || []
  if (!digits) return null
  const parts = digits.match(/^(\d{1,2}):?(\d{2})(?::(\d{2}(?:\.\d{1,3})?))?$/)
  let hour = number(digits), minute = 0, seconds = ''
  if (parts) {
    hour = Number(parts[1])
    minute = Number(parts[2])
    if (parts[3]) seconds = ':'+parts[3]
  } else if (isNaN(hour)) {
    const split = digits.match(/^(\S+) (?:oh |o )?(.+)$/)
    if (!split) return null
    hour = number(split[1])
    minute = number(split[2])
  }
  if (!(hour>=0 && hour<24 && minute>=0 && minute<60) || Number(parts?.[3])>=60) return null
  if (period) {
    if (hour<1 || hour>12) return null
    hour = hour%12 + (period==='pm'?12:0)
  }
  return pad(hour)+':'+pad(minute)+seconds
}

function choiceKey(text) {
  return normalize(text).normalize('NFKC').replace(/\s+/g,' ')
}

function selectValue(field, text) {
  const options = [...field.options].filter(o=>o.value!=='' && !o.disabled && !o.hidden &&
    !o.closest?.('optgroup:disabled, optgroup[hidden], [aria-disabled="true"], [aria-hidden="true"]'))
  const matches = options.filter(o=>choiceKey(o.label || o.text)===choiceKey(text))
  if (matches.length) return matches.length===1 ? matches[0].value : null
  const numeric = number(text)
  if (Number.isFinite(numeric)) {
    const matches = options.filter(o=>number(choiceKey(o.label || o.text))===numeric)
    if (matches.length===1) return matches[0].value
  }
  const ordinal = text.match(/^option (.+)$/)
  if (ordinal) return options[number(ordinal[1])-1]?.value ?? null
  return null
}

function dateValue(text, now) {
  const date = new Date(now)
  const days = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday']
  const weekday = days.indexOf(text.replace(/^next /, ''))
  if (weekday >= 0) date.setDate(date.getDate() + ((weekday - date.getDay() + 7) % 7 || 7))
  else if (text === 'tomorrow') date.setDate(date.getDate() + 1)
  else if (text !== 'today' && text !== 'now') {
    text = namedDate(text, now) || text
    if (!/^\d{4}-\d\d-\d\d$/.test(text)) return null
    const parsed = new Date(text + 'T00:00:00Z')
    return !isNaN(parsed) && parsed.toISOString().startsWith(text) && !text.startsWith('0000') ? text : null
  }
  return [date.getFullYear(), date.getMonth()+1, date.getDate()].map(n => String(n).padStart(2,'0')).join('-')
}

function localTime(now) {
  return pad(now.getHours())+':'+pad(now.getMinutes())
}

export function parse(field, phrase, now = new Date()) {
  const text = normalize(phrase)
  switch (field.type) {
    case 'select-one':
    case 'select-multiple': return selectValue(field, text)
    case 'time': return text==='now' ? localTime(now) : timeValue(text)
    case 'datetime-local': {
      if (text==='today' || text==='now') return dateValue(text,now)+'T'+localTime(now)
      if (dateValue(text,now)) return null
      const pair = text.replace(/^(\d{4}-\d\d-\d\d)t/, '$1 ').replace(/,? at /, ' ')
      // Prefer the longest valid date, including an optional year.
      for (let i=pair.lastIndexOf(' '); i>0; i=pair.lastIndexOf(' ',i-1)) {
        const day = dateValue(pair.slice(0,i).replace(/,$/,''),now)
        if (day) {
          const clock = timeValue(pair.slice(i+1))
          if (clock) return day+'T'+clock
        }
      }
      return null
    }
    case 'month': {
      const month = text.match(/^([a-z]+) (\d{4})$/)
      if (month && months.includes(month[1])) return month[2]+'-'+pad(months.indexOf(month[1])+1)
      return /^\d{4}-(0[1-9]|1[0-2])$/.test(text) ? text : null
    }
    case 'week': {
      const week = text.match(/^week (.+?) (?:of )?(\d{4})$/)
      const value = week ? week[2]+'-w'+pad(number(week[1])) : text
      return /^\d{4}-w(0[1-9]|[1-4]\d|5[0-3])$/.test(value) ? value.toUpperCase() : null
    }
    case 'date': return dateValue(text, now)
    case 'checkbox':
      if (['check','checked','yes','on','true','tick','ticked','check it','yes please'].includes(text)) return true
      if (['uncheck','unchecked','no','off','false','untick','unticked','uncheck it','not checked','no thanks'].includes(text)) return false
      return null
    case 'number': {
      const token = text.replace(/ (people|travelers?|passengers?)$/, '')
      const numeric = /^-?\d+(?:\.\d+)?$/.test(token)
      const n = numeric ? Number(token) : number(token)
      if (!Number.isFinite(n)) return null
      if (field.min!=='' && n<Number(field.min)) return null
      if (field.max!=='' && n>Number(field.max)) return null
      return numeric ? token : String(n)
    }
    case 'email': {
      const email = text.replace(/\bat\b/g, '@').replace(/\bdot\b/g, '.')
        .replace(/\bunderscore\b/g, '_').replace(/\bdash\b/g, '-').replace(/\s/g, '')
      return /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(email) ? email : null
    }
    case 'search':
    case 'tel':
    case 'url':
    case 'text': return phrase.trim().replace(/[.!?…]+$/, '')
    case 'textarea': return phrase.trim()
    default: return null
  }
}

const key = field => field.type === 'checkbox' ? 'checked' : 'value'
const label = field => (field.type==='checkbox' ? field.labels[0].textContent : field.labels[0].firstChild.textContent).trim()

export function controller(form, display) {
  const fields = [...form.elements]
  let current, history = [], selection, replace=false
  function target(field) {
    if (current!==field) replace=false
    current?.classList.remove('target')
    current = field
    field.classList.add('target')
    selection = [field.selectionStart, field.selectionEnd]
    display(label(field), field.dataset.example, field.type, field)
  }
  form.addEventListener('focusin', e => target(e.target))
  for (const event of ['select','keyup','click','input','focusout']) {
    form.addEventListener(event, e => {
      if (e.target === current) selection = [current.selectionStart, current.selectionEnd]
      if (event === 'input' && e.isTrusted) {
        history = []
        replace=false
      }
    })
  }
  function reset() {
    form.reset()
    history = []
    replace=false
    target(fields[0])
  }
  reset()
  return {
    reset,
    apply(phrase, onNext) {
      const text = normalize(phrase)
      const index = fields.indexOf(current)
      const command=navigationCommand(phrase)
      if (command || text.startsWith('go to ')) {
        const next = command ? fields[index + (command==='skip' ? 1 : -1)]
          : fields.find(f => normalize(label(f)) === text.slice(6))
        if (!next && command) {
          if (command==='back') replace=true
          throw Error(command==='skip' ? 'Already at the last field.' : 'Already at the first field.')
        }
        if (!next) throw Error('No matching field. Try “go to full name”.')
        target(next)
        next.focus()
        replace=command==='back'
        onNext?.()
        return label(next) + ' selected'
      }
      const undo = text === 'undo'
      if (undo) {
        if (!history.length) throw Error('No voice edit to undo.')
        target(history.at(-1).field)
      }
      const field = current
      const prop = key(field)
      const clear = text === 'clear field'
      const value = undo ? history.pop().value : clear ? (prop === 'checked' ? false : '') :
        parse(field, phrase.trim().replace(/^type\s+/i, ''))
      if (value === null || (!clear && !undo && value==='')) throw Error('Try “' + field.dataset.example + '” for ' + label(field) + '.')
      if (!undo) history.push({field, value:field[prop]})
      if (!replace && !clear && !undo && selection[0] != null) {
        const [start,end] = selection
        const space = start && /\S$/.test(field.value.slice(0,start)) && start === field.value.length ? ' ' : ''
        field.setRangeText(space + value, start, end, 'end')
      } else field[prop] = value
      replace=false
      for (const name of ['input','change']) field.dispatchEvent(new Event(name, {bubbles:true}))
      const next=fields[index+1]
      if (onNext && !clear && !undo && next) {
        target(next)
        next.focus()
        onNext()
      } else target(field)
      return label(field) + (undo ? ' restored' : clear ? ' cleared' : ' updated')
    }
  }
}
