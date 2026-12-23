export const clone = x => structuredClone(x)
export const clamp = (n,l,h) => Math.max(l,Math.min(n,h))
export const uid = () => crypto.randomUUID()
export const eq = (a,b) => JSON.stringify(a)===JSON.stringify(b)
export const safe = x => String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])
export const dbText = n => (n>0?'+':'')+Number(n.toFixed(1))+' dB'
export const seconds = (t,d=0) => {
  const base=10**d, units=Math.round(Math.max(0,t)*base), m=Math.floor(units/(60*base)), s=(units%(60*base))/base
  return m+':'+s.toFixed(d).padStart(d?3+d:2,'0')
}
export const parseTime = t => {
  const match=String(t).trim().match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/)
  if(!match || (match[1] && +match[2]>=60)) return NaN
  return +(match[1]||0)*60+Number(match[2])
}
export function ensure(ok,msg){if(!ok) throw Error(msg)}
export const files = m=>m.reference?[...m.stems,m.reference]:m.stems
const str = s=>typeof s==='string'&&s.trim().length>0 && s.length<1024
const int=Number.isSafeInteger
const validFile = p=>str(p)&&!p.startsWith('/')&&!p.includes('\\')&&!p.split('/').some(x=>!x||x==='.'||x==='..')&&/\.(flac|wav)$/i.test(p)
export function checkManifest(m){
  ensure(m?.format==='stem-review' && m.version==='0.1','Expected a Stem Review 0.1 manifest. See the producer guide under Help.')
  ensure(str(m.projectId)&&str(m.title)&&int(m.revision)&&m.revision>=0,'Missing project ID, title or revision.')
  ensure([44100,48000].includes(m.sampleRate)&&int(m.frames)&&m.frames>0&&m.frames<=m.sampleRate*60*60,'Expected a 44.1 or 48 kHz project up to one hour.')
  ensure(Array.isArray(m.stems)&&m.stems.length&&m.stems.length<=32,'A package needs between 1 and 32 layers.')
  const ids=new Set(), paths=new Set()
  for(const x of m.stems){
    ensure(str(x.id)&&str(x.name)&&!ids.has(x.id),'Layer names and unique layer IDs are required.')
    ensure(['printed','shared-return','estimated','stereo-only'].includes(x.origin),'Unsupported layer origin.')
    ensure(x.origin!=='stereo-only'||m.stems.length===1,'A stereo-only review needs exactly one file.')
    ids.add(x.id)
  }
  if(m.reference)ensure(['master','premaster'].includes(m.reference.kind),'Invalid reference type.')
  for(const x of files(m)){
    ensure(validFile(x.file)&&!paths.has(x.file)&&/^[0-9a-f]{64}$/.test(x.sha256),'Missing or invalid audio file path or checksum.')
    paths.add(x.file)
  }
  const markers=new Set()
  ensure(!m.markers || Array.isArray(m.markers),'Markers must be a list.')
  for(const x of m.markers||[]){
    ensure(str(x.id)&&!markers.has(x.id)&&str(x.name)&&int(x.frame)&&x.frame>=0&&x.frame<m.frames,'Invalid cue or duplicate marker.')
    markers.add(x.id)
  }
  if(m.grid)ensure(Number.isFinite(m.grid.bpm)&&m.grid.bpm>0,'Invalid tempo.')
  return m
}
export const fullMix=m=>m.stems.map(x=>({stemId:x.id,trimDb:0,silent:false,ranges:[]}))
export const changed=x=>x.trimDb!==0 || x.silent || x.ranges.length
export const maxNote=1e6
export function pack(s){return {format:'stem-review-feedback',version:'0.1',reviewId:s.reviewId,base:{projectId:s.m.projectId,revision:s.m.revision,manifestSha256:s.hash},lastNote:s.lastNote,mix:s.mix.filter(changed),notes:s.notes}}
export function unpack(s,r){
  const m=s.m, ids=new Set(m.stems.map(x=>x.id)), frame=t=>int(t)&&t>=0&&t<m.frames
  ensure(r?.format==='stem-review-feedback'&&r.version==='0.1'&&str(r.reviewId),'Expected a Stem Review 0.1 feedback JSON file.')
  ensure(r.base?.projectId===m.projectId&&r.base?.revision===m.revision&&r.base?.manifestSha256===s.hash,'This review belongs to a different package. Open the exact base version first.')
  const level=n=>Number.isFinite(n)&&n>=-120&&n<=24
  function validateMix(rows){
    ensure(Array.isArray(rows)&&rows.length<=ids.size,'Invalid mix.')
    const seen=new Set()
    for(const x of rows){
      ensure(x&&ids.has(x.stemId)&&!seen.has(x.stemId)&&level(x.trimDb)&&typeof x.silent==='boolean'&&Array.isArray(x.ranges),'Invalid level, unknown or duplicate layer.')
      seen.add(x.stemId)
      let last=-1
      for(const a of x.ranges){
        ensure(frame(a.start)&&int(a.end)&&a.start>last&&a.end<=m.frames&&a.end-a.start>=2&&level(a.deltaDb)&&typeof a.silent==='boolean'&&int(a.fadeFrames)&&a.fadeFrames>0&&a.fadeFrames*2<=a.end-a.start,'Invalid, touching or overlapping level edits.')
        last=a.end
      }
    }
    return fullMix(m).map(x=>clone(rows.find(y=>y.stemId===x.stemId)??x))
  }
  const noteIds=new Set(),numbers=new Set(),number=n=>int(n)&&n>0&&n<=maxNote
  ensure(Array.isArray(r.notes),'Missing note list.')
  ensure(r.lastNote===undefined||r.lastNote===0||number(r.lastNote),'Invalid last note number.')
  const validIds=a=>Array.isArray(a)&&a.every(x=>ids.has(x))&&new Set(a).size===a.length
  const notes=r.notes.map(n=>{
    ensure(str(n.id)&&!noteIds.has(n.id)&&['keep','change','question'].includes(n.kind)&&typeof n.text==='string'&&n.text.trim()&&['original','my-mix','reference'].includes(n.heard)&&validIds(n.stemIds),'Invalid or duplicate note.')
    ensure(frame(n.start)&&(n.end===undefined||(int(n.end)&&n.start<n.end&&n.end<=m.frames)),'Note outside the song.')
    if(n.heard==='reference')ensure(m.reference,'Missing note reference.')
    if(n.audition)ensure(validIds(n.audition.mutedIds)&&validIds(n.audition.soloIds),'Unknown audition layer.')
    if(n.mixAtMark)validateMix(n.mixAtMark)
    if(n.number!==undefined){
      ensure(number(n.number)&&!numbers.has(n.number),'Invalid or duplicate note number.')
      numbers.add(n.number)
    }
    if(n.reply!==undefined)ensure(typeof n.reply?.text==='string'&&n.reply.text.length<=8000&&[undefined,'done','partly','question'].includes(n.reply.status),'Invalid reply to a note.')
    noteIds.add(n.id)
    return clone(n)
  })
  // Numbers are permanent. Reviews made before they existed get theirs in start order.
  let lastNote=notes.reduce((a,n)=>Math.max(a,n.number||0),r.lastNote||0)
  for(const n of [...notes].sort((a,b)=>a.start-b.start))n.number??=++lastNote
  ensure(lastNote<=maxNote,'Too many notes.')
  ensure(m.stems[0].origin!=='stereo-only'||r.mix?.length===0,'Stereo-only files support notes only.')
  return {mix:validateMix(r.mix),notes,lastNote,reviewId:r.reviewId}
}
export const gain=db=>10**(db/20)
export const wholeGain=x=>x.silent?0:gain(x.trimDb)
export function rangePoints(r){
  const g=r.silent?0:gain(r.deltaDb)
  return [[r.start,1],[r.start+r.fadeFrames,g],[r.end-r.fadeFrames,g],[r.end,1]]
}
export function localGain(r,f){
  const w=Math.min(1,(f-r.start)/r.fadeFrames,(r.end-f)/r.fadeFrames)
  return 1+w*((r.silent?0:gain(r.deltaDb))-1)
}
export function setRange(row,range,rate,deltaDb,silent){
  const {start,end}=range
  ensure(end-start>=2,'Select at least two audio frames.')
  const next=row.ranges.filter(r=>r.start!==start||r.end!==end)
  if(deltaDb!==0 || silent){
    const add={start,end,deltaDb,silent,fadeFrames:Math.min(Math.round(rate*.005),Math.floor((end-start)/2))}
    for(const x of next)ensure(x.end<start||x.start>end,'This touches an existing edit. Select that edit in Mix changes, or leave a gap.')
    next.push(add)
  }
  row.ranges=next.sort((a,b)=>a.start-b.start)
}
// Render at the source rate. No monitor volume, temporary muting or mastering here.
export function mixBlock(arrays,mix,offset){
  const n=arrays[0].left.length, left=new Float64Array(n),right=new Float64Array(n)
  let stemPeak=0
  for(let t=0;t<arrays.length;t++){
    const {left:l,right:r}=arrays[t], row=mix[t], g=wholeGain(row)
    let idx=0
    while(row.ranges[idx]?.end<=offset)idx++
    for(let i=0;i<n;i++){
      const frame=offset+i
      while(row.ranges[idx]?.end<=frame)idx++
      const a=row.ranges[idx], mul=a&&a.start<=frame?g*localGain(a,frame):g
      const u=l[i]*mul,v=r[i]*mul
      left[i]+=u;right[i]+=v
      stemPeak=Math.max(stemPeak,Math.abs(u),Math.abs(v))
    }
  }
  let peak=0
  for(let i=0;i<n;i++)peak=Math.max(peak,Math.abs(left[i]),Math.abs(right[i]))
  return {left,right,peak,stemPeak}
}
