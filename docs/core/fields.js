export const normalize = text => text.trim().toLowerCase().replace(/[.!?,]+$/, '').trim()

function dateValue(text, now) {
  const date = new Date(now)
  const days = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday']
  const weekday = days.indexOf(text.replace(/^next /, ''))
  if (weekday >= 0) date.setDate(date.getDate() + ((weekday - date.getDay() + 7) % 7 || 7))
  else if (text === 'tomorrow') date.setDate(date.getDate() + 1)
  else if (text !== 'today') {
    if (!/^\d{4}-\d\d-\d\d$/.test(text)) return null
    const parsed = new Date(text + 'T00:00:00Z')
    return !isNaN(parsed) && parsed.toISOString().startsWith(text) && !text.startsWith('0000') ? text : null
  }
  return [date.getFullYear(), date.getMonth()+1, date.getDate()].map(n => String(n).padStart(2,'0')).join('-')
}

export function parse(field, phrase, now = new Date()) {
  const text = normalize(phrase)
  switch (field.type) {
    case 'select-one':
      return [...field.options].find(o => o.value && normalize(o.text) === text)?.value ?? null
    case 'date': return dateValue(text, now)
    case 'checkbox':
      if (['check','checked','yes','on'].includes(text)) return true
      if (['uncheck','unchecked','no','off'].includes(text)) return false
      return null
    case 'number': {
      const token = text.replace(/ (people|travelers?|passengers?)$/, '')
      const n = /^\d+$/.test(token) ? Number(token) :
        'zero one two three four five six seven eight nine ten eleven twelve'.split(' ').indexOf(token)
      return n >= Number(field.min) && n <= Number(field.max) ? String(n) : null
    }
    case 'email': {
      const email = text.replace(/\bat\b/g, '@').replace(/\bdot\b/g, '.')
        .replace(/\bunderscore\b/g, '_').replace(/\bdash\b/g, '-').replace(/\s/g, '')
      return /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(email) ? email : null
    }
    case 'text': return phrase.trim().replace(/[.!?]$/, '')
    case 'textarea': return phrase.trim()
    default: return null
  }
}

const key = field => field.type === 'checkbox' ? 'checked' : 'value'
const label = field => field.type === 'checkbox' ? 'Flexible dates' : field.labels[0].firstChild.textContent.trim()

export function controller(form, display) {
  const fields = [...form.elements]
  let current, history = [], selection
  function target(field) {
    current?.classList.remove('target')
    current = field
    field.classList.add('target')
    selection = [field.selectionStart, field.selectionEnd]
    display(label(field), field.dataset.example)
  }
  form.addEventListener('focusin', e => target(e.target))
  for (const event of ['select','keyup','click','input','focusout']) {
    form.addEventListener(event, e => {
      if (e.target === current) selection = [current.selectionStart, current.selectionEnd]
      if (event === 'input' && e.isTrusted) history = []
    })
  }
  function reset() {
    form.reset()
    history = []
    target(fields[0])
  }
  reset()
  return {
    reset,
    apply(phrase) {
      const text = normalize(phrase)
      const index = fields.indexOf(current)
      if (text === 'next field' || text === 'previous field' || text.startsWith('go to ')) {
        const next = text.startsWith('go to ')
          ? fields.find(f => normalize(label(f)) === text.slice(6))
          : fields[index + (text === 'next field' ? 1 : -1)]
        if (!next) throw Error('No matching field. Try “go to full name”.')
        target(next)
        next.focus({preventScroll:true})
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
      if (value === null) throw Error('Try “' + field.dataset.example + '” for ' + label(field) + '.')
      if (!undo) history.push({field, value:field[prop]})
      if (!clear && !undo && selection[0] != null) {
        const [start,end] = selection
        const space = start && /\S$/.test(field.value.slice(0,start)) && start === field.value.length ? ' ' : ''
        field.setRangeText(space + value, start, end, 'end')
      } else field[prop] = value
      for (const name of ['input','change']) field.dispatchEvent(new Event(name, {bubbles:true}))
      target(field)
      return label(field) + (undo ? ' restored' : clear ? ' cleared' : ' updated')
    }
  }
}
