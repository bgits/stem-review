// Plain text for any AI agent: writes the brief from a review, and reads the agent's answer back.
import {seconds,changed} from './core.js'

// Names come from packages, so keep each one short and on one line.
const line=(x,n=80)=>{
  const t=String(x??'').replace(/[\s\p{Cc}]+/gu,' ').trim()
  return t.length>n?t.slice(0,n-1)+'…':t
}
export const layer=(m,id)=>line(m.stems.find(t=>t.id===id)?.name)
export function span(m,{start,end}){
  const at=f=>seconds(f/m.sampleRate,end!=null&&end-start<m.sampleRate?2:1)
  return at(start)+(end!=null?' to '+at(end):'')
}
// Markers and bar lines are rounded to whole frames, so allow 10 ms before calling it the previous one.
const slack=m=>m.sampleRate/100
export function section(m,{start,end}){
  const marks=[...m.markers||[]].sort((a,b)=>a.frame-b.frame)
  const at=f=>line(marks.filter(x=>x.frame<=f).at(-1)?.name)
  const names=[at(start+slack(m)),end!=null?at(Math.max(start,end-slack(m)-1)):''].filter(Boolean)
  return [...new Set(names)].join(' to ')
}
function meter({grid:g}){
  const [beats,unit]=Array.isArray(g?.meter)?g.meter:[]
  return g?.bpm>0&&Number.isInteger(beats)&&beats>0&&beats<=64&&[1,2,4,8,16,32].includes(unit)?{beats,unit}:null
}
export function bars(m,{start,end}){
  const k=meter(m),zero=m.grid?.barOneFrame
  if(!k||!Number.isSafeInteger(zero))return ''
  const size=m.sampleRate*240/m.grid.bpm*k.beats/k.unit,near=Math.min(slack(m),size/4)
  const at=f=>Math.floor((f-zero)/size)+1
  const a=at(start+near),b=end!=null?Math.max(a,at(end-near)):a
  return a<1?'':a===b?'bar '+a:`bars ${a} to ${b}`
}
const move=(silent,db)=>silent?'silenced':(db>0?'up ':'down ')+Math.abs(+db.toFixed(1))+' dB'
// Every level change appears once: beside the note it belongs to, or in the list at the end.
function sortEdits(s,notes){
  const own=new Map(notes.map(n=>[n,[]])),rest=[]
  for(const row of s.mix){
    const name=layer(s.m,row.stemId)
    if(row.silent||row.trimDb)rest.push(`${name}: ${move(row.silent,row.trimDb)} for the whole song`)
    if(row.silent)continue
    for(const r of row.ranges){
      const fits=notes.filter(n=>n.end!=null&&n.start<=r.start&&r.end<=n.end&&(!n.stemIds.length||n.stemIds.includes(row.stemId)))
      const n=fits.sort((a,b)=>!a.stemIds.length-!b.stemIds.length||a.end-a.start-b.end+b.start)[0]
      const whole=n&&n.start===r.start&&n.end===r.end
      const text=`${name}${n?' ':': '}${move(r.silent,r.deltaDb)} ${whole?'for this passage':'from '+span(s.m,r)}${row.trimDb&&!r.silent?', on top of its whole-song change':''}`
      if(n)own.get(n).push(text)
      else rest.push(text)
    }
  }
  return {own,rest}
}
function listening(s,n){
  const names=ids=>ids.map(id=>layer(s.m,id)).join(', '),{soloIds=[],mutedIds=[]}=n.audition||{}
  return [
    n.heard==='reference'?s.m.reference.kind==='master'?'on the master':'on the stereo reference':'',
    n.heard==='original'&&s.mix.some(changed)?'without my level changes':'',
    soloIds.length?'with only '+names(soloIds)+' playing':mutedIds.length?'with '+names(mutedIds)+' muted':''
  ].filter(Boolean).join(', ')
}
function exactData(s,notes){
  const rows=a=>a.length?'[\n'+a.map(x=>JSON.stringify(x)).join(',\n')+'\n]':'[]'
  return `{
"base": ${JSON.stringify({projectId:s.m.projectId,revision:s.m.revision,manifestSha256:s.hash})},
"sampleRate": ${s.m.sampleRate},
"stems": ${JSON.stringify(s.m.stems.map(({id,name})=>({id,name})))},
"notes": ${rows(notes.map(({number,kind,stemIds,start,end})=>({number,kind,stemIds,start,end})))},
"mix": ${rows(s.mix.filter(changed))}
}`
}
const ask='Answer every note by its number.',sample='done. What you did.'
// facts holds one measured sentence per note ID. files lists what is saved alongside the brief.
export function brief(s,{notes=s.notes,facts=null,exact=true,files=[]}={}){
  const {m}=s,k=meter(m),{own,rest}=sortEdits(s,notes),edited=s.mix.some(changed)
  const next=s.loose?'the next version':'V'+(m.revision+1)
  const out=[`# ${line(m.title,120)}${s.loose?'':', V'+m.revision}: notes for ${next}`]
  out.push([m.grid?.bpm>0?`${+m.grid.bpm.toFixed(3)} BPM${k?`, ${k.beats}/${k.unit}`:''}.`:'',`${seconds(m.frames/m.sampleRate)} long.`,
    m.stems[0].origin==='stereo-only'?'One stereo file.':`Layers: ${m.stems.map(t=>line(t.name)).join(', ')}.`].filter(Boolean).join(' '),'')
  out.push(`Make ${next} from ${notes.length?'these notes':'these level changes'}.`)
  const kinds={keep:'KEEP: leave that passage exactly as it is.',change:'CHANGE: make this change.',question:'QUESTION: answer me, and leave the music alone until I reply.'}
  for(const kind in kinds)if(notes.some(n=>n.kind===kind))out.push('- '+kinds[kind])
  if(edited)out.push('- I set some levels myself by ear. Build them in exactly as listed.')
  if(notes.length)out.push('',ask+' Start each answer on a new line, like this:',`Note ${notes[0].number}: ${sample}`,'After the number, write done, partly done or question.')
  if(notes.some(n=>facts?.get(n.id)))out.push('',`Levels are average loudness (RMS), where 0 dB is full scale${edited?', with my level changes in place unless it says before':''}. Low is under 250 Hz, mid is 250 Hz to 4 kHz, and high is above that.`)
  for(const n of notes){
    const where=section(m,n),bar=bars(m,n),heard=listening(s,n)
    out.push('',`## Note ${n.number}: ${n.kind.toUpperCase()}`)
    out.push([span(m,n),where&&bar?`${where} (${bar})`:where||bar,n.stemIds.map(id=>layer(m,id)).join(' and ')||'full mix'].filter(Boolean).join(', '))
    out.push(...n.text.trim().split(/\r\n|\r|\n/).map(t=>('> '+t).trimEnd()))
    out.push(...own.get(n).map(t=>`- My edit: ${t}.`))
    if(heard)out.push(`- I heard this ${heard}.`)
    if(facts?.get(n.id))out.push('- '+facts.get(n.id))
  }
  if(rest.length)out.push('',notes.length?'## My other level changes':'## My level changes',...rest.map(t=>`- ${t}.`))
  if(files.length)out.push('','## Files',...files.map(t=>'- '+t))
  if(exact)out.push('','## Exact data',`Positions count samples from the start of the song, ${m.sampleRate} per second. Ranges include the start and exclude the end.${edited?' In a range, deltaDb adds to trimDb, with a fade of fadeFrames inside each end.':''}`,'```json',exactData(s,notes),'```')
  return out.join('\n')+'\n'
}

const states=[
  ['partly',/^(?:(?:partly|partially)(?:[\s-]+(?:done|completed?|finished|fixed|addressed))?|(?:mostly|half|nearly|almost)[\s-]+(?:done|completed?|finished))/i],
  ['done',/^(?:done|completed?|finished)/i],
  ['question',/^questions?/i]
]
// Skip punctuation, emoji and bullets before the words, but keep the sign in "-3 dB".
const lead=t=>t.replace(/^(?:(?![+\-−]?\d)[^\p{L}\p{N}"'“‘(<])+/u,'')
const words=t=>lead(lead(t).replace(/^(?:is|was|status)(?![\w-])/i,''))
function readState(text,first){
  const t=words(text)
  for(const [state,re] of states){
    const word=t.match(re)?.[0],rest=word&&t.slice(word.length)
    if(!word)continue
    if(/^(?:\s*$|\s*[^\p{L}\p{N}\s'’-]|\s+-)/u.test(rest))return {state,text:lead(rest)}
    // "Done by lowering the drums" still counts, and keeps its wording. "Partially filtered" is not a status.
    if(first&&/^\s/.test(rest)&&(state!=='partly'||/[\s-]/.test(word)))return {state,text:t}
  }
}
function readAnswer(body){
  // An agent may repeat our label, as in "Note 3: QUESTION". On its own that is not its answer.
  const label=body.match(/^[\s:.|–—-]*(KEEP|CHANGE|QUESTION)(?![\w-])([^\n]*)/)
  if(label&&(label[1]!=='QUESTION'||!words(label[2])&&body.length>label[0].length||readState(label[2],true)))body=label[2]+body.slice(label[0].length)
  const lines=body.trim().split('\n')
  for(let i=0;i<Math.min(4,lines.length);i++){
    const found=readState(lines[i],i===0)
    if(found){lines[i]=found.text;return {status:found.state,text:lines.join('\n').trim()}}
  }
  return {text:lead(lines.join('\n')).trim()}
}
const start=/^[^\p{L}\d]{0,12}(?:\d+[.)]\s{1,4})?(?:\[x\])?[^\p{L}\d]{0,12}notes?\s{0,4}#?\s?(\d{1,7}(?:\s?(?:,\s?and|,|&|and)\s?#?\d{1,7}){0,40})(?!\d)(.*)$/iu
// Agents format answers their own way. A reply starts on a line that opens with "Note 2" and runs to the next one.
export function findReplies(text,notes){
  const known=new Set(notes.map(n=>n.number)),unknown=new Set(),replies=new Map(),sections=[]
  text=String(text).slice(0,2e5)
  const lines=text.replace(/\*\*|`/g,'').replace(/<br ?\/?>/gi,' ').split(/\r\n|\r|\n/).map(l=>l.trim())
  const table=lines.some(l=>/^\|\s?(?:note|#|no\.?|number)\s?\|/i.test(l))
  let open
  for(const l of lines){
    const head=l.match(start)||table&&l.match(/^\|\s?#?(\d{1,7})\s?(\|.*)$/)
    const rest=head&&head[2].trim().replace(/^[([][^)\]]*[)\]]\s*/,'')
    if(head&&(/^(?:$|[:.,;|)\]–—-](?!\d))/.test(rest)||readState(rest,true)))
      sections.push(open={numbers:head[1].match(/\d+/g).map(Number),lines:[l[0]==='|'?rest.split('|').map(x=>x.trim()).filter(Boolean).join('. '):rest]})
    else if(/^(?:#{1,6}\s|(?:-{3,}|\*{3,}|_{3,})$|\|)/.test(l))open=null
    else open?.lines.push(l)
  }
  const bodies=sections.map(x=>x.lines.join('\n').trim().split(/\n{2,}/))
  // When every other answer is one paragraph, text after the last one is a closing remark.
  if(bodies.length>1&&bodies.slice(0,-1).every(b=>b.length===1))bodies.at(-1).length=1
  sections.forEach(({numbers},i)=>{
    const body=bodies[i].join('\n\n'),{status,text:said}=readAnswer(body)
    // The brief has the same note headings. If it was pasted too, count only what carries an answer.
    if(!status&&!said||text.includes(ask)&&(!status||body.includes(sample)))return
    for(const n of numbers){
      if(!known.has(n)){unknown.add(n);continue}
      const old=replies.get(n),state=old?.status||status
      replies.set(n,{...state?{status:state}:{},text:[old?.text,said].filter(Boolean).join('\n').slice(0,8000)})
    }
  })
  return {replies,unknown:[...unknown]}
}
