const marks={comma:',',period:'.',question:'?',exclamation:'!'}

// Only format final speech. The user can still type these words literally
// in the review box. Keep the plain-text form for preview and copying.
export function formatDictation(text) {
  return text.trim()
    .replace(/,?[ \t]*\bnew[ \t-]*(line|paragraph)\b[.,!?:;…]*[ \t]*/gi,
      (_,kind)=>kind.toLowerCase()==='line' ? '\n' : '\n\n')
    // Speech models often supply punctuation next to a spoken mark.
    // Prefer the explicit command and leave following line breaks intact.
    .replace(/[.,!?…]?[ \t]*\b(?:(comma|period)|(question|exclamation)[ \t-]+mark)\b[.,!?:;…]*[ \t]*/gi,
      (match,single,pair,offset,source)=>{
        const mark=marks[(single||pair).toLowerCase()]
        return mark+(/[\p{L}\p{N}“‘"(]/u.test(source.charAt(offset+match.length)) ? ' ' : '')
      })
    // Restore a missing sentence space without splitting decimals, initials
    // or ordinary domain names. Never collapse a dictated line break.
    .replace(/([!?…]|(?<!\b\p{Lu})\.)([”’"')\]]*)[ \t]*(?=[“‘"(]?\p{Lu})/gu,'$1$2 ')
}
