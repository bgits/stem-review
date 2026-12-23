import icons from './icons.js'
import {safe as esc,ensure,clamp,clone,eq,uid,fullMix,seconds as fmt,parseTime,pack,unpack,dbText,setRange,maxNote} from './core.js'
import {demo,loadFile,zip} from './media.js'
import {Transport,listenTo} from './player.js'
import {render} from './render.js'
import {brief,section,findReplies} from './brief.js'
import {measure,picture} from './measure.js'
const $=id=>document.getElementById(id), all=(q,base=document)=>[...base.querySelectorAll(q)]
const ic=(name,cls='')=>`<svg class="ic ${cls}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]||icons.AudioLines}</svg>`
all('[data-i]').forEach(i=>i.outerHTML=ic(i.dataset.i))
const btn=(id,name,label)=>`<button class="ico" id="${id}" title="${label}" aria-label="${label}">${ic(name)}</button>`
const colors=['#b29afa','#58d8ba','#ffb276','#73b8fd','#f38fbf','#e2d86f','#a8ddff','#95e788']
const symbol=t=>/kick|drums?/i.test(t.name)?'Drum':/bass/i.test(t.name)?'Waves':/chord|synth|piano/i.test(t.name)?'Piano':/fx|effect/i.test(t.name)?'Sparkles':'AudioLines'
const poll=(id,fn)=>$(id).onclick=fn
const opt=(k,txt,sub,i)=>`<button class="option" id="${k}">${ic(i)}<div>${txt}<span>${sub}</span></div></button>`
let s,sets=[],tab='notes',toastTimer,drag=null,sliderStart=null,dialogCancel,task=0
const tr=new Transport(refreshTransport,err=>toast(err.message||String(err),7000))
const activeFrame=()=>tr.active?tr.position():s.pos
const seconds=f=>f/s.m.sampleRate
const time=(f,d=1)=>fmt(seconds(f),d)
const labelFor=({start,end},d=1)=>time(start,d)+(end!=null?' – '+time(end,d):'')
const rSize=()=>s.m.frames/s.zoom, pct=f=>(f-s.left)/rSize()*100
const hasStereo=()=>s.m.stems[0].origin==='stereo-only'
const stateKey=()=> 'stem-review-01-'+s.hash
const savedText=()=>inner('saved',ic('Check')+'Saved locally')
function inner(id,html){$(id).innerHTML=html}
function toast(t,ms=3300){
  clearTimeout(toastTimer);$('toast').textContent=t;$('toast').classList.add('show')
  toastTimer=setTimeout(()=>$('toast').classList.remove('show'),ms)
}
function show(id,ok){$(id).hidden=!ok}
function pressed(el,on){el.setAttribute('aria-pressed',String(!!on));el.classList.toggle('on',!!on)}
function dialog(title,body,cancel=true,wide=false){
  const el=$('modal');dialogCancel=cancel;el.classList.toggle('wide',wide)
  el.innerHTML=`<div class="dialoghead"><h2 id="dialogTitle">${esc(title)}</h2>${cancel?btn('close','X','Close'):''}</div>${body}<div role="alert" id="err"></div>`
  if(cancel)poll('close',hide)
  if(!el.open)el.showModal()
}
function hide(){$('modal').close();$('modal').innerHTML=''}
$('modal').oncancel=e=>{if(!dialogCancel)e.preventDefault()}
// Close on a click outside, but not when a text selection that began inside ends there.
const outside=e=>{const r=$('modal').getBoundingClientRect();return e.target===$('modal')&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)}
let pressedOutside=false
$('modal').onpointerdown=e=>{pressedOutside=outside(e)}
$('modal').onclick=e=>{if(dialogCancel&&pressedOutside&&outside(e))hide()}
function issue(err){
  if($('modal').open&&$('err'))$('err').textContent=err.message||String(err)
  else toast(err.message||String(err),5000)
}
function frameInput(id,allowEnd=false){
  const n=parseTime($(id).value),f=Math.round(n*s.m.sampleRate)
  ensure(Number.isFinite(f)&&f>=0&&f<=s.m.frames+(allowEnd?Math.ceil(.0005*s.m.sampleRate):-1),'Use a time within the song, such as 1:23.500.')
  return Math.min(f,s.m.frames)
}
function times(p){
  return `<div class="group"><label>Start<input id="from" value="${time(p.start,3)}"></label><label>End${p.end==null?' (optional)':''}<input id="to" placeholder="Point note" value="${p.end==null?'':time(p.end,3)}"></label></div>`
}
function readTimes(p){
  const start=$('from').value===time(p.start,3)?p.start:frameInput('from')
  const end=!$('to').value.trim()?null:p.end!=null&&$('to').value===time(p.end,3)?p.end:frameInput('to',true)
  ensure(end==null||end>start,'The end must come after the start.')
  return end==null?{start}:{start,end}
}
function store(){
  try{localStorage.setItem(stateKey(),JSON.stringify(pack(s)));savedText()}
  catch{$('saved').textContent='Export to save';toast('Local saving is unavailable. Export your review before closing.')}
}
function snap(){return clone({mix:s.mix,notes:s.notes})}
function record(before){
  if(!before||eq(before,{mix:s.mix,notes:s.notes}))return
  s.past.push(before);if(s.past.length>80)s.past.shift()
  s.future=[];s.reviewId=uid();store();paint()
}
function change(fn){const old=snap();fn();record(old)}
function historyStep(reverse){
  const a=reverse?s.past:s.future,b=reverse?s.future:s.past
  if(!a.length)return
  b.push(snap());Object.assign(s,a.pop());s.reviewId=uid();s.snapshot=null
  store();paint()
}
function initState(song){
  return Object.assign(song,{mix:fullMix(song.m),notes:[],lastNote:0,reviewId:uid(),pos:0,loop:false,sel:null,layer:0,mode:'my-mix',muted:new Set(),solo:new Set(),snapshot:null,zoom:1,left:0,past:[],future:[],agent:{view:'chat',facts:true,exact:true,skip:new Set(),answer:''}})
}
function activate(song,at=0){
  const wasPlaying=tr.active
  tr.pause();s=song;tr.s=s
  s.pos=Math.min(at,s.m.frames-1);sliderStart=null
  if(!s.loaded){
    s.loaded=true
    try{
      const old=localStorage.getItem(stateKey())
      if(old)Object.assign(s,unpack(s,JSON.parse(old)))
      savedText()
    }catch{$('saved').textContent='Export to save'}
  }
  show('initial',false);show('workspace',true);$('export').disabled=$('agent').disabled=false
  $('title').textContent=s.m.title;document.title=s.m.title+' · Stem Review'
  $('revision').textContent=s.loose?'Stereo':'V'+s.m.revision
  inner('meta',[s.builtin?'Instrumental':hasStereo()?'Notes only':s.m.stems.length+' layers',s.m.grid?.bpm?s.m.grid.bpm+' BPM':'',s.builtin?'A minor':'',(s.m.sampleRate/1000)+' kHz'].filter(Boolean).map(x=>'<span>'+esc(x)+'</span>').join(''))
  $('format').textContent=s.loose?'Stereo review · saved locally':s.builtin?'24-bit FLAC · Stereo':'Lossless · Stereo'
  $('length').textContent=time(s.m.frames)
  $('count').textContent=s.m.stems.length+(s.m.stems.length===1?' layer':' layers')
  const master=document.querySelector('[data-mode=reference]')
  master.hidden=!s.m.reference;master.textContent=s.m.reference?.kind==='premaster'?'Reference':'Master'
  $('modes').hidden=hasStereo()
  layoutTracks();compareBar();paint();refreshTransport()
  if(wasPlaying){if(s.sel&&(s.pos<s.sel.start||s.pos>=s.sel.end))s.loop=false;tr.start(s)}
}
function compareBar(){
  show('comparison',sets.length===2)
  if(sets.length!==2){inner('comparison','');return}
  inner('comparison',sets.map((a,i)=>`<button class="${s===a?'on':''}" id="version${i}">${'AB'[i]} · ${esc(a.m.title)} ${a.loose?'':'V'+a.m.revision}</button>`).join('')+'<span class="flex"></span>'+btn('closeCompare','X','Keep current version only'))
  sets.forEach((a,i)=>poll('version'+i,()=>{if(s!==a)activate(a,Math.round(activeFrame()/s.m.sampleRate*a.m.sampleRate))}))
  poll('closeCompare',()=>{const other=sets.find(a=>a!==s);sets=[s];other.close();compareBar()})
}
function layers(id='layerSelect'){
  const list=s.m.stems.map((a,i)=>`<option value="${i}" ${s.layer===i?'selected':''}>${esc(a.name)}</option>`).join('')
  return `<select aria-label="Layer" id="${id}">${list}</select>`
}
function rangeSlider(id,v,title){
  return `<input id="${id}" type="range" min="${Math.min(v,-36)}" max="${Math.max(12,v)}" value="${v}" step=".5" aria-label="${esc(title)}" style="--v:${(v+36)/48*100}%">`
}
function fill(slider){slider.style.setProperty('--v',100*(+slider.value-slider.min)/(slider.max-slider.min)+'%')}
function layoutTracks(){
  const tracks=s.m.stems.map((a,i)=>`<div class="track" data-idx="${i}" style="--t:${colors[i%colors.length]}"><div class="strip">
  <div class="row"><button class="trackName" id="name${i}" title="${esc(a.description||a.name)}">${ic(symbol(a))}<span>${esc(a.name)}</span></button>
  ${hasStereo()?'':`<button id="mute${i}" class="tog m" aria-label="Mute ${esc(a.name)}" title="Temporary mute">M</button><button id="solo${i}" class="tog" aria-label="Solo ${esc(a.name)}" title="Solo this layer">S</button>`}</div>
  ${hasStereo()?'<span class="quiet">Full mix</span>':`<div class="row">${rangeSlider('fader'+i,0,a.name+' whole layer level')}<button class="value" id="db${i}" title="Edit whole layer">0 dB</button></div>`}</div>
  <div class="lane" id="lane${i}"><canvas id="wave${i}"></canvas><div id="pins${i}"></div></div></div>`).join('')
  inner('tracks',`<div class="ruler"><div class="label"><button class="text" id="cuePick">${ic('ListMusic')}<span>${s.m.markers?.length?'Sections':'Go to time'}</span>${ic('ChevronDown')}</button></div><div class="axis" id="axis"></div></div>${tracks}<div id="overlay"><div id="shade" hidden></div><div id="cursor"></div></div>`)
  poll('cuePick',goDialog)
  s.m.stems.forEach((a,i)=>{
    poll('name'+i,()=>layerDialog(i))
    if(hasStereo())return
    for(const k of ['solo','mute'])poll(k+i,()=>{
      if(s.mode==='reference')mode('my-mix')
      const set=k==='solo'?s.solo:s.muted
      if(set.has(a.id))set.delete(a.id)
      else {set.add(a.id);(k==='solo'?s.muted:s.solo).delete(a.id)}
      syncMix()
    })
    poll('db'+i,()=>layerDialog(i))
    connectGain('fader'+i,i,false)
  })
  $('tracks').onpointerdown=pickStart
  $('tracks').onpointermove=pickMove
  $('tracks').onpointerup=e=>pickEnd(e,false)
  $('tracks').onpointercancel=e=>pickEnd(e,true)
}
function draw(){
  if(!s)return
  const w=$('axis').clientWidth, dur=seconds(rSize()),start=seconds(s.left)
  if(!w)return
  const step=[.02,.05,.1,.25,.5,1,2,5,10,15,20,30,45,60,120,180,300,600,900,1800,3600].find(n=>n*w/dur>=65)||3600
  $('tracks').style.setProperty('--step',(step*w/dur)+'px')
  $('tracks').style.setProperty('--phase',-(start%step)*w/dur+'px')
  let ruler=''
  for(let t=Math.ceil(start/step)*step;t<start+dur;t+=step){
    const x=(t-start)/dur*w
    if(x<w-27)ruler+=`<span class="tick" style="left:${x}px">${fmt(t,step<1?2:0)}</span>`
  }
  let last=-100
  for(const [i,a] of (s.m.markers||[]).entries()){
    const x=pct(a.frame)*w/100
    if(x>=0&&x-last>70&&x<w-50){ruler+=`<button class="cue" data-cue="${i}" style="left:${x}px" title="${esc(a.name)}">${esc(a.name)}</button>`;last=x+Math.max(0,a.name.length*6-50)}
  }
  inner('axis',ruler)
  all('[data-cue]').forEach(b=>b.onclick=()=>jump(s.m.markers[+b.dataset.cue].frame))
  s.m.stems.forEach((stem,i)=>{
    const c=$('wave'+i),dpr=Math.min(window.devicePixelRatio||1,2)
    const width=c.clientWidth,height=c.clientHeight
    c.width=Math.round(width*dpr);c.height=Math.round(height*dpr)
    const ctx=c.getContext('2d');ctx.scale(dpr,dpr)
    const peaks=s.peaks[i], k=peaks.length/s.m.frames, color=colors[i%colors.length]
    ctx.fillStyle=color;ctx.globalAlpha=.32
    ctx.fillRect(0,height/2,width,1);ctx.globalAlpha=.96
    const dx=width<420?1.55:2.15
    for(let x=0;x<width;x+=dx){
      const a=Math.floor(k*(s.left+rSize()*x/width)),b=Math.ceil(k*(s.left+rSize()*(x+dx)/width))
      let v=0
      for(let j=a;j<b&&j<peaks.length;j++)v=Math.max(v,peaks[j])
      const h=Math.max(.65,Math.pow(v,.78)*height*.78)
      ctx.fillRect(x,(height-h)/2,dx*.70,h)
    }
  })
  show('scroll',s.zoom>1);$('scroll').querySelector('input').value=s.zoom>1?Math.round(s.left/(s.m.frames-rSize())*10000):0
  $('minus').disabled=$('fit').disabled=s.zoom<=1;$('plus').disabled=s.zoom>=128
  marks();shade();cursor()
}
function marks(){
  s.m.stems.forEach((a,i)=>{
    const edits=s.mix[i].ranges.map((r,j)=>`<span data-range="${i},${j}" class="region" style="left:${pct(r.start)}%;width:${pct(r.end)-pct(r.start)}%" title="${r.silent?'Silence':dbText(r.deltaDb)}"></span>`).join('')
    inner('pins'+i,edits+s.notes.map((n,j)=>((!n.stemIds.length&&i===0)||n.stemIds.includes(a.id))&&pct(n.start)>=0&&pct(n.start)<=100?`<button class="pin ${n.kind}" data-pin="${j}" title="${esc(n.text)}" style="left:clamp(4px,${pct(n.start)}%,calc(100% - 16px))">${n.number}</button>`:'').join(''))
  })
  all('[data-pin]').forEach(b=>b.onclick=()=>replay(s.notes[+b.dataset.pin]))
}
function shade(){
  const el=$('shade')
  el.hidden=!s.sel
  if(!s.sel)return
  el.style.left=pct(s.sel.start)+'%';el.style.width=(pct(s.sel.end)-pct(s.sel.start))+'%'
  el.innerHTML='<div class="handle" data-h="start" style="left:0"></div><div class="handle" data-h="end" style="left:100%"></div>'
}
function frameAt(x){
  const box=$('axis').getBoundingClientRect()
  return clamp(Math.round(s.left+rSize()*(x-box.left)/box.width),0,s.m.frames)
}
function pickStart(e){
  if(!e.isPrimary||e.button!==0||e.target.closest('button'))return
  const x=e.target.closest('.lane,.axis,.handle')
  if(!x)return
  const lane=x.closest('.track'),h=e.target.dataset.h
  const a=h?s.sel[h==='start'?'end':'start']:frameAt(e.clientX)
  drag={a,originX:e.clientX,id:e.pointerId,old:s.sel,idx:lane?+lane.dataset.idx:s.layer,range:e.target.dataset.range,moving:!!h}
  $('tracks').setPointerCapture(e.pointerId)
}
function pickMove(e){
  if(!drag||drag.id!==e.pointerId)return
  if(!drag.moving&&Math.abs(drag.originX-e.clientX)<5)return
  drag.moving=true
  let b=frameAt(e.clientX)
  if(Math.abs(b-drag.a)<2)return
  s.sel={start:Math.min(drag.a,b),end:Math.max(drag.a,b)}
  s.layer=drag.idx
  shade()
}
function pickEnd(e,cancel){
  if(!drag||drag.id!==e.pointerId)return
  const d=drag;drag=null
  if(cancel){s.sel=d.old;shade();return}
  if(d.moving&&s.sel){selectRange(s.sel,d.idx);return}
  if(d.range){const [i,j]=d.range.split(',').map(Number);selectRange(s.mix[i].ranges[j],i);return}
  s.layer=d.idx;s.sel=null;s.loop=false;s.snapshot=null
  jump(d.a);editBar();syncMix();shade()
}
function selectRange(r,i){
  s.sel={start:r.start,end:r.end};s.layer=i
  if(seconds(r.end-r.start)<.08)s.loop=false
  jump(r.start);editBar();syncMix();shade()
}
function jump(frame){
  if(s.sel&&(frame>=s.sel.end||frame<s.sel.start))s.loop=false
  tr.seek(s,frame)
  if(pct(frame)<0||pct(frame)>99.8){s.left=clamp(frame-rSize()*.2,0,s.m.frames-rSize());draw()}
  refreshTransport()
}
function cursor(){
  if(!s||!$('cursor'))return
  const f=activeFrame()
  if(tr.active&&!drag&&(pct(f)<0||pct(f)>100.001)&&s.zoom>1){
    const left=clamp(f-rSize()*.1,0,s.m.frames-rSize())
    if(left!==s.left){s.left=left;draw();return}
  }
  $('cursor').style.transform=`translateX(${pct(f)*$('overlay').clientWidth/100}px)`
  $('clock').textContent=time(f)
}
function refreshTransport(){
  inner('play',tr.waiting?ic('LoaderCircle','spin'):ic(tr.active?'Pause':'Play'))
  $('play').setAttribute('aria-label',tr.active?'Pause':'Play')
  if(s){pressed($('loop'),s.loop);cursor()}
}
function animation(){if(tr.active)cursor();requestAnimationFrame(animation)}
animation()

function paint(){
  if(!s)return
  $('undo').disabled=!s.past.length;$('redo').disabled=!s.future.length
  syncMix();editBar();list();draw()
}
function mode(key,keep=false){
  if(key==='reference'&&!s.m.reference)return
  const was=s.mode
  if(!keep)s.snapshot=null
  s.mode=key
  if((was==='reference')!==(key==='reference'))tr.rebuild()
  syncMix()
}
function editing(){if(s.mode!=='my-mix'||s.snapshot)mode('my-mix')}
function clearAudition(){s.solo.clear();s.muted.clear();s.snapshot=null;syncMix()}
function syncMix(){
  all('[data-mode]').forEach(b=>pressed(b,s.mode===b.dataset.mode))
  const strips=all('.track')
  s.m.stems.forEach((t,i)=>{
    const row=s.mix[i]
    strips[i].classList.toggle('selected',!!s.sel&&s.layer===i)
    strips[i].classList.toggle('dim',!listenTo(s,i))
    if(hasStereo())return
    $('mute'+i).setAttribute('aria-pressed',String(s.muted.has(t.id)))
    $('solo'+i).setAttribute('aria-pressed',String(s.solo.has(t.id)))
    const f=$('fader'+i)
    f.min=Math.min(-36,row.trimDb);f.max=Math.max(12,row.trimDb)
    f.value=row.trimDb;fill(f)
    $('db'+i).textContent=row.silent?'Off':dbText(row.trimDb)
    $('db'+i).classList.toggle('changed',!!(row.silent||row.trimDb))
    f.title=t.name+' · Whole layer · '+dbText(row.trimDb)
  })
  tr.adjust()
  const audition=s.muted.size||s.solo.size||s.snapshot
  show('audition',audition||s.mode==='reference')
  if(audition||s.mode==='reference'){
    const msg=s.mode==='reference'?'Stereo reference only. The mastered level may be louder.':(s.snapshot?'Replaying the mix saved with this note. ':'')+(s.solo.size||s.muted.size?'Temporary listening settings are active.':'')
    inner('audition',ic('Headphones')+'<span>'+msg+'</span><span class="flex"></span><button id="returnMix">Back to my mix</button>')
    poll('returnMix',()=>{clearAudition();mode('my-mix')})
  }
}
function currentRange(i=s.layer){
  return s.sel&&s.mix[i].ranges.find(a=>s.sel.start===a.start&&s.sel.end===a.end)
}
function connectGain(id,i,region){
  const input=$(id)
  input.oninput=()=>{
    if(!sliderStart)sliderStart=snap()
    const value=+input.value
    try{
      if(region){
        setRange(s.mix[i],s.sel,s.m.sampleRate,value,false)
        $('rangeDb').textContent=dbText(value);fill(input);marks()
      }else{Object.assign(s.mix[i],{trimDb:value,silent:false})}
      editing();syncMix()
    }catch(err){issue(err);input.value=currentRange(i)?.deltaDb||0;fill(input)}
  }
  input.onchange=()=>{const old=sliderStart;sliderStart=null;record(old)}
}
function editBar(){
  show('edit',!!s.sel)
  if(!s.sel){inner('edit','');return}
  const i=s.layer,r=currentRange(),v=r?.deltaDb||0
  inner('edit',`<button id="rangeTime" class="when" title="Change range times">${labelFor(s.sel,2)} ${ic('Pencil')}</button>
    ${hasStereo()?'':layers()+`<div class="row">${rangeSlider('rangeGain',v,'Selection level')}<button class="value" id="rangeDb">${r?.silent?'Off':dbText(v)}</button></div>
    <button id="silence">${r?.silent?'Unmute':'Silence'}</button>${btn('resetRange','RotateCcw','Reset selection level')}`}
    <button id="noteSelection">${ic('MessageSquarePlus')} Note</button>${btn('clearRange','X','Clear selection')}`)
  if(!hasStereo()){
    $('layerSelect').onchange=e=>{s.layer=+e.target.value;editBar();syncMix()}
    connectGain('rangeGain',i,true)
    poll('rangeDb',()=>layerDialog(i,true))
    poll('silence',()=>{try{editing();change(()=>setRange(s.mix[i],s.sel,s.m.sampleRate,v,!r?.silent))}catch(e){issue(e)}})
    $('resetRange').disabled=!r
    poll('resetRange',()=>change(()=>setRange(s.mix[i],s.sel,s.m.sampleRate,0,false)))
  }
  poll('noteSelection',()=>noteDialog(null,true))
  poll('rangeTime',rangeDialog)
  poll('clearRange',clearSelection)
}
function clearSelection(){s.sel=null;s.loop=false;tr.rebuild();refreshTransport();editBar();shade();syncMix()}
function layerDialog(i,region=false){
  const t=s.m.stems[i],x=region?currentRange(i):s.mix[i],db=(region?x?.deltaDb:x.trimDb)||0
  dialog(t.name,`<p>${esc(t.description||t.group||'')}${t.origin==='estimated'?' · Estimated separation':''}</p>
    ${!hasStereo()?`<label>${region?'Selection · '+labelFor(s.sel,2):'Whole layer'} · dB<input type="number" id="number" step=".1" min="-120" max="24" value="${db}"></label>
    <div class="choices"><button id="off">${x?.silent?'Restore audio':'Silence'}</button><button id="reset">Reset level</button></div>`:''}
    <div class="actions"><button id="layerNote">${ic('MessageSquarePlus')} Add note</button>${!hasStereo()?'<button class="main" id="done">Apply</button>':''}</div>`)
  poll('layerNote',()=>noteDialog(null,!!s.sel,i))
  if(hasStereo())return
  function apply(v,off){
    try{
      ensure(Number.isFinite(v)&&v>=-120&&v<=24,'Enter a level between −120 and +24 dB.')
      editing()
      change(()=>{if(region)setRange(s.mix[i],s.sel,s.m.sampleRate,v,off);else Object.assign(s.mix[i],{trimDb:v,silent:off})});hide()
    }catch(e){issue(e)}
  }
  poll('off',()=>apply(db,!x?.silent));poll('reset',()=>apply(0,false))
  poll('done',()=>apply($('number').valueAsNumber,false))
  $('number').onkeydown=e=>{if(e.key==='Enter')$('done').click()}
}
function rangeDialog(){
  const start=Math.min(activeFrame(),s.m.frames-2)
  const p=s.sel||{start,end:Math.min(start+s.m.sampleRate*4,s.m.frames)}
  dialog('Select a passage',`${layers('rangeLayer')}${times(p)}<p>Use minutes and seconds, or total seconds. You can also drag across a waveform.</p><div class="actions"><button id="makeRange" class="main">Select range</button></div>`)
  poll('makeRange',()=>{try{const t=readTimes(p);ensure(t.end&&t.end-t.start>=2,'Add an end time.');selectRange(t,+$('rangeLayer').value);hide()}catch(e){issue(e)}})
}
function goDialog(){
  const markers=s.m.markers||[]
  dialog('Go to time',`<div class="group"><input id="where" value="${time(activeFrame(),3)}" aria-label="Time"><button id="goTime" class="main">Go</button></div>${markers.length?'<h3>Sections</h3>':''}<div class="choices">${markers.map((m,i)=>`<button data-target="${i}">${time(m.frame,0)} · ${esc(m.name)}</button>`).join('')}</div>`)
  poll('goTime',()=>{try{jump(frameInput('where',true));hide()}catch(e){issue(e)}})
  $('where').onkeydown=e=>{if(e.key==='Enter')$('goTime').click()}
  all('[data-target]').forEach(b=>b.onclick=()=>{jump(markers[+b.dataset.target].frame);hide()})
}
function noteDialog(existing=null,useRange=false,idx=null){
  const p=existing||((useRange&&s.sel)?clone(s.sel):{start:Math.min(activeFrame(),s.m.frames-1)})
  const ids=new Set(existing?existing.stemIds:idx!=null?[s.m.stems[idx].id]:useRange&&s.sel&&!hasStereo()?[s.m.stems[s.layer].id]:s.solo.size?[...s.solo]:[])
  let kind=existing?.kind||'change'
  const ctx=existing?clone(existing):{id:uid(),heard:s.mode}
  if(!existing&&s.mode==='my-mix')ctx.mixAtMark=clone(s.snapshot||s.mix)
  if(!existing&&s.mode!=='reference'&&(s.solo.size||s.muted.size))ctx.audition={soloIds:[...s.solo],mutedIds:[...s.muted]}
  dialog(existing?'Edit note '+existing.number:'Add note',`<div class="choices" id="kinds"><button data-kind="change">Change</button><button data-kind="keep">Keep</button><button data-kind="question">Question</button></div>
  <textarea id="memo" placeholder="What do you hear? What should change?" aria-label="Note" maxlength="8000">${esc(existing?.text||'')}</textarea>
  ${times(p)}<div class="labeltxt">Applies to</div>
  <div class="choices" id="targets"><button id="whole">Full mix</button>${hasStereo()?'':s.m.stems.map((t,i)=>`<button data-stem="${i}">${esc(t.name)}</button>`).join('')}</div>
  ${existing?.reply?'<div class="labeltxt">Reply from your agent</div><div class="choices"><button id="forget">Remove reply</button></div>':''}
  <div class="actions">${existing?'<button class="danger" id="delete">Delete</button>':''}<div class="flex"></div><button id="cancel">Cancel</button><button id="saveNote" class="main">Save note</button></div>`)
  const checked=()=>{
    all('[data-kind]').forEach(b=>pressed(b,kind===b.dataset.kind))
    pressed($('whole'),ids.size===0)
    all('[data-stem]').forEach(b=>pressed(b,ids.has(s.m.stems[+b.dataset.stem].id)))
  }
  checked()
  all('[data-kind]').forEach(b=>b.onclick=()=>{kind=b.dataset.kind;checked()})
  poll('whole',()=>{ids.clear();checked()})
  all('[data-stem]').forEach(b=>b.onclick=()=>{const id=s.m.stems[+b.dataset.stem].id;ids.has(id)?ids.delete(id):ids.add(id);checked()})
  if(existing)poll('delete',()=>{change(()=>s.notes=s.notes.filter(n=>n.id!==existing.id));hide();toast('Note deleted. Undo to restore.')})
  if(existing?.reply)poll('forget',()=>{change(()=>{delete s.notes.find(n=>n.id===existing.id).reply});hide();toast('Reply removed. Undo to restore.')})
  poll('cancel',hide)
  poll('saveNote',()=>{
    try{
      const text=$('memo').value.trim()
      ensure(text,'Write a note before saving.')
      const range=readTimes(p)
      delete ctx.end
      // The counter sits outside undo, so a number is never given to a second note.
      if(!existing){ensure(s.lastNote<maxNote,'This review has no note numbers left.');ctx.number=++s.lastNote}
      const note={...ctx,...range,text,kind,stemIds:[...ids]}
      tab='notes'
      change(()=>{if(existing)s.notes[s.notes.indexOf(existing)]=note;else s.notes.push(note);s.notes.sort((a,b)=>a.start-b.start)})
      hide();list();toast('Note '+note.number+' saved at '+time(range.start,2))
    }catch(e){issue(e)}
  })
  $('memo').onkeydown=e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey))$('saveNote').click()}
  $('memo').focus()
}
function replay(n){
  tr.pause()
  s.muted=new Set(n.audition?.mutedIds);s.solo=new Set(n.audition?.soloIds)
  s.snapshot=n.mixAtMark?fullMix(s.m).map(x=>n.mixAtMark.find(y=>x.stemId===y.stemId)||x):null
  mode(n.heard,true)
  s.layer=Math.max(0,s.m.stems.findIndex(t=>n.stemIds.includes(t.id)))
  s.sel=n.end!=null?{start:n.start,end:n.end}:null
  s.loop=!!s.sel&&seconds(n.end-n.start)>.08
  jump(s.sel?n.start:Math.max(0,n.start-s.m.sampleRate*1.5));paint();tr.start(s)
}
function edits(){
  const out=[]
  for(const [i,row] of s.mix.entries()){
    if(row.silent||row.trimDb)out.push({i,value:row.silent?'Silenced':dbText(row.trimDb)})
    for(const r of row.ranges)out.push({i,r,value:r.silent?'Silenced':dbText(r.deltaDb)})
  }
  return out
}
const badge=n=>`<span class="num ${n.kind}">${n.number}</span>`
function replyLine(n){
  if(!n.reply)return ''
  const {status='',text}=n.reply
  const [icon,label]=status==='done'&&n.kind==='keep'?['CheckCheck','Kept']:{done:['CheckCircle2','Done'],partly:['Half','Partly done'],question:['CircleHelp','Question for you']}[status]||['MessageCircle','Reply']
  return `<div class="reply ${status}">${ic(icon)}<p><strong>${label}</strong>${text?' · '+esc(text):''}</p></div>`
}
function list(){
  const changes=edits()
  $('noteCount').textContent=s.notes.length;$('editCount').textContent=changes.length
  all('[data-tab]').forEach(b=>b.setAttribute('aria-selected',String(tab===b.dataset.tab)))
  const notes=tab==='notes'
  let html=''
  if(notes){
    for(const [i,n] of s.notes.entries()){
      const scope=n.stemIds.map(id=>s.m.stems.find(t=>t.id===id).name).join(', ')||'Full mix'
      html+=`<div class="item">${badge(n)}<button class="jump" id="listen${i}">${ic('Play')} ${time(n.start)}</button><div class="content"><div class="quiet"><span class="tag ${n.kind}">${n.kind}</span> · ${esc(scope)}${n.end?' · '+labelFor(n):''}</div><p>${esc(n.text)}</p>${replyLine(n)}</div>${btn('editNote'+i,'Pencil','Edit note '+n.number)}</div>`
    }
  }else{
    for(const [j,c] of changes.entries()){
      html+=`<div class="item"><button id="find${j}" class="jump">${c.r?time(c.r.start):'Layer'}</button><div class="content">${esc(s.m.stems[c.i].name)} · ${c.value}<div class="quiet">${c.r?labelFor(c.r,3):'Whole layer'}</div></div>${btn('remove'+j,'RotateCcw','Undo this edit')}</div>`
    }
  }
  inner('list',html||`<div class="empty">${notes?'No notes yet. Use <strong>Mark now</strong> while listening or select a passage to add one.':hasStereo()?'This stereo file supports notes only.':'No saved changes yet. Move a fader or adjust a selection. Mute and solo are temporary.'}</div>`)
  if(notes)s.notes.forEach((n,i)=>{poll('listen'+i,()=>replay(n));poll('editNote'+i,()=>noteDialog(n))})
  else changes.forEach((c,j)=>{
    poll('find'+j,()=>{if(c.r){selectRange(c.r,c.i);$('edit').scrollIntoView({block:'center'})}else layerDialog(c.i)})
    poll('remove'+j,()=>change(()=>{const x=s.mix[c.i];if(c.r)x.ranges.splice(x.ranges.indexOf(c.r),1);else Object.assign(x,{trimDb:0,silent:false})}))
  })
}

function choose(kind){
  hide()
  const pick=$('pick')
  pick.value=''
  pick.accept=kind==='review'?'.json,application/json':'.zip,.wav,.flac,.mp3,.m4a,.ogg,audio/*,application/zip'
  pick.onchange=()=>{if(pick.files.length)openFile(pick.files[0],kind)}
  pick.click()
}
function openMenu(comparison=false){
  dialog(comparison?'Compare versions':'Open a session',`${comparison?'<p>Open a second package or stereo file. Switch A and B at the same elapsed time. Check that the arrangements line up.</p>':''}
    ${opt('package',comparison?'Choose version B':'Open a mix or audio file','A .mix.zip package, or a stereo file for notes','FileMusic')}
    ${s&&!comparison?opt('import','Import review','Restore a .review.json for this exact package','FileJson2'):''}
    ${!s?.builtin?opt('sample','Give Me Tonight · V1','Five original instrumental layers and master','Disc3'):''}
    <p>Files you open stay in this browser. Reviews save locally. Export a copy before switching devices.</p>`)
  poll('package',()=>choose(comparison?'compare':'open'))
  if($('import'))poll('import',()=>choose('review'))
  if($('sample'))poll('sample',()=>openFile(null,comparison?'compare':'open'))
}
async function openFile(file,kind){
  if(kind==='review'||file?.name.toLowerCase().endsWith('.json')){
    try{
      ensure(s,'Open the matching package first.')
      ensure(file.size<=16*1024**2,'Review exceeds 16 MB.')
      const data=JSON.parse(await file.text())
      let next
      try{next=unpack(s,data)}catch(e){
        if(Array.isArray(data?.notes)&&data?.base?.manifestSha256!==s.hash){
          dialog('Different base package','<p>'+esc(e.message)+'</p><p>Read-only notes · '+esc(data.base?.projectId)+' · V'+esc(data.base?.revision)+'</p>'+data.notes.slice(0,200).map(n=>'<p>'+esc(n?.text)+'</p>').join(''))
          return
        }
        throw e
      }
      dialog('Restore review?',`<p>This replaces the current review. The imported review has ${next.notes.length} notes and ${data.mix.length} adjusted layers. You can undo the import.</p><div class="actions"><button id="cancel">Cancel</button><button class="main" id="restore">Restore review</button></div>`)
      poll('cancel',hide);poll('restore',()=>{
        clearAudition();mode('my-mix');clearSelection()
        const old=snap()
        Object.assign(s,next,{lastNote:Math.max(s.lastNote,next.lastNote)})
        if(!eq(old,snap())){s.past.push(old);s.future=[]}
        store();tab='notes';paint();hide();toast('Review restored')
      })
    }catch(e){dialog('Cannot import review','<p>'+esc(e.message)+'</p>')}
    return
  }
  tr.pause()
  const current=++task
  dialog('Opening session','<p id="progress">Checking files…</p><progress></progress>',false)
  try{
    const next=initState(file?await loadFile(file,msg=>{$('progress').textContent=msg}):await demo())
    if(task!==current){next.close();return}
    if(s&&kind==='compare'){
      if(s.hash===next.hash){next.close();throw Error('This is the current version. Choose a different file to compare.')}
      for(const other of sets)if(other!==s)other.close()
      sets=[s,next];compareBar();hide();toast('Version B is ready. Switch between A and B above the timeline.');return
    }
    for(const other of sets)other.close()
    sets=[next];activate(next);hide()
  }catch(e){dialog('Could not open this file','<p>'+esc(e.message)+'</p><p>Choose a Stem Review 0.1 ZIP, a playable stereo file or a matching review JSON.</p>')}
}
function download(blob,name){
  const link=document.createElement('a'),url=URL.createObjectURL(blob)
  link.href=url;link.download=name;document.body.append(link);link.click();link.remove()
  setTimeout(()=>URL.revokeObjectURL(url),120000)
}
function baseName(){return (s.m.title.replace(/[^A-Za-z0-9_-]+/g,'-').replace(/^-|-$/g,'').slice(0,100)||'Mix')+'-V'+s.m.revision}
function exportDialog(){
  const n=edits().length
  dialog('Export',`<p>${esc(s.m.title)} · ${s.notes.length} note${s.notes.length===1?'':'s'} · ${n} mix change${n===1?'':'s'}</p>
  ${opt('json','Review JSON','Levels, silences and notes for the producer','FileJson2')}
  ${hasStereo()?'':opt('wav','Stereo WAV','24-bit lossless · '+s.m.sampleRate/1000+' kHz · '+Math.ceil(s.m.frames*6/1e6)+' MB','FileAudio2')}
  <p>${hasStereo()?'Keep the original stereo file with your notes.':'Audio exports use My mix. Solo, mute, monitor volume and the mastered reference are excluded.'}</p>`)
  poll('json',()=>{
    download(new Blob([JSON.stringify(pack(s),null,2)],{type:'application/json'}),baseName()+'.review.json')
    hide();toast('Share this JSON with the matching base audio.')
  })
  if(!hasStereo())poll('wav',()=>exportAudio('wav'))
}
// The review as text or files for an AI agent, and a place to paste its answer back.
function agentDialog(){
  const a=s.agent,facts=new Map(),pics=new Map()
  if(!s.notes.length&&!edits().length){
    dialog('Copy for agent','<p>Nothing to send yet. Add a note or change a level first. Then this turns your review into plain instructions any AI agent can follow.</p>');return
  }
  const check=(id,title,sub)=>`<label class="check"><input type="checkbox" id="${id}" ${a[id]?'checked':''}><span><strong>${title}</strong><span class="quiet">${sub}</span></span></label>`
  const file=(icon,name,sub)=>`<div class="file">${ic(icon)}<span>${name}<span class="quiet">${sub}</span></span></div>`
  const views={chat:'Paste into a chat',files:'Save as files',...s.notes.length?{reply:'Paste its reply'}:{}}
  dialog('Copy for agent',`<p>Your notes as plain instructions any AI agent can follow.</p><div class="agent">
    <div class="send"><div class="sendHead"><strong id="sendTitle"></strong><span id="sendCount"></span></div><div id="sendNotes"></div>
    <div id="sendMore">${check('facts','Measurements','How loud and how bright each passage is, for agents that can’t hear.')}${check('exact','Exact data','The precise positions and levels, for scripts.')}</div></div>
    <div class="segment">${Object.entries(views).map(([k,name])=>`<button data-view="${k}">${name}</button>`).join('')}</div>
    <div class="out" id="out"></div>
    <div class="finish"><span id="hint" role="status"></span><button class="main" id="send"></button></div></div>`,true,true)
  const box=$('modal').querySelector('.agent'),live=()=>box.isConnected&&$('modal').open
  const chosen=()=>s.notes.filter(n=>!a.skip.has(n.id)),pictureName=n=>'pictures/note-'+n.number+'.png'
  let text='',replies=new Map(),busy=false,failed=false,sent=false,note=''
  const jobs=()=>failed||a.view==='reply'?[]:chosen().flatMap(n=>[
    a.facts&&!facts.has(n.id)&&(async()=>facts.set(n.id,await measure(s,n,live))),
    a.view==='files'&&!pics.has(n.id)&&(async()=>pics.set(n.id,await picture(s,n,live)))
  ]).filter(Boolean)
  // Reads the audio one note at a time, and picks up any change to the ticks on the way.
  async function work(){
    sent=false;note='';update()
    if(busy)return
    busy=true
    try{while(live()&&jobs().length){await jobs()[0]();if(live())update()}}
    catch(e){if(live()){console.error(e);failed=true;update()}}
    busy=false
  }
  function rows(){
    const reply=a.view==='reply'
    inner('sendNotes',s.notes.map((n,i)=>{
      const about=`${badge(n)}<span><span class="quiet">${esc([time(n.start),section(s.m,{start:n.start})].filter(Boolean).join(' · '))}</span><span class="memo">${esc(n.text)}</span>${reply?replyLine({...n,reply:replies.get(n.number)}):''}</span>`
      return reply?`<div class="check pick">${about}</div>`:`<label class="check pick"><input type="checkbox" data-send="${i}" ${a.skip.has(n.id)?'':'checked'}>${about}</label>`
    }).join('')||'<p>No notes yet. This sends your level changes.</p>')
    all('[data-send]').forEach(b=>b.onchange=()=>{const {id}=s.notes[+b.dataset.send];b.checked?a.skip.delete(id):a.skip.add(id);work()})
  }
  function paintBrief(){
    const [main,data]=text.split(/\n(?=## Exact data\n)/),lines=main.split('\n')
    const kind=l=>l?.match(/^## Note \d+: (KEEP|CHANGE|QUESTION)$/)?.[1].toLowerCase()
    inner('brief',lines.map((l,i)=>l[0]==='#'?`<b class="${kind(l)||''}">${esc(l)}</b>`:kind(lines[i-1])?`<i>${esc(l)}</i>`:esc(l)).join('\n')+(data?'\n<i>'+esc(data)+'</i>':''))
  }
  function update(){
    const list=chosen(),left=jobs().length,files=a.view==='files'
    let hint,ready=!left,label,icon=sent?'Check':'Copy'
    $('sendTitle').textContent=a.view==='reply'?'Your notes':'Notes to send'
    if(a.view==='reply'){
      const found=findReplies(a.answer,s.notes),wrong=found.unknown
      replies=found.replies;ready=replies.size>0;label='Add replies';icon='Check';rows()
      $('sendCount').textContent=s.notes.length
      hint=!a.answer.trim()?'':(ready?`Found replies to ${replies.size} of ${s.notes.length} notes.`:`No replies found. Each one should start like this: Note ${s.notes[0].number}: done.`)+(wrong.length?` You have no note ${wrong.slice(0,5).join(' or ')}.`:'')
    }else{
      const drawn=list.filter(n=>pics.has(n.id)),total=list.length*(a.facts+files),empty=!list.length&&!edits().length
      $('sendCount').textContent=s.notes.length?list.length+' of '+s.notes.length:''
      text=brief(s,{notes:list,facts:a.facts?facts:null,exact:a.exact,files:files?['review.json: the exact positions and levels in the Stem Review format.',...drawn.length?[`pictures/: what each passage sounds like as a picture, named by note, such as ${pictureName(drawn[0])}.`]:[]]:[]})
      if(empty)ready=false
      if(files){
        inner('thumbs',drawn.map(n=>`<figure><img src="${pics.get(n.id).thumb}" alt="Picture of the sound in note ${n.number}"><figcaption>Note ${n.number}</figcaption></figure>`).join(''))
        label=sent?'Saved':'Save files';icon=sent?'Check':'Download'
      }else{if($('brief').textContent!==text)paintBrief();label=sent?'Copied':'Copy brief'}
      hint=empty?'Tick at least one note.':left?`${files?'Reading':'Measuring'} the audio, ${total-left+1} of ${total}…`:
        sent?files?'Unzip it, then point your agent at the folder.':'Now paste it into ChatGPT, Claude, Gemini or any other agent. Bring its answer back to “Paste its reply”.':
        failed?'The audio could not be read, so some measurements are missing.':files?'Best for agents that can open files.':'Works in any chat. No upload needed.'
    }
    $('hint').textContent=note||hint;$('hint').classList.toggle('on',sent)
    inner('send',ic(icon)+label);$('send').disabled=!ready
  }
  function view(k){
    a.view=k
    all('[data-view]').forEach(b=>pressed(b,b.dataset.view===k))
    show('sendMore',k!=='reply')
    inner('out',{chat:'<pre id="brief" tabindex="0" role="region" aria-label="Brief"></pre>',
      files:`<div class="files">${file('NotebookPen','brief.md','The same text you’d paste into a chat')}${file('FileJson2','review.json','Exact positions and levels')}${s.notes.length?file('AudioWaveform','pictures/','What each passage sounds like, drawn for agents that can see but not hear'):''}<div id="thumbs"></div></div>`,
      reply:'<label for="answer">Paste the agent’s whole answer. Each reply goes to your note with the same number.</label><textarea id="answer" spellcheck="false"></textarea>'}[k])
    if(k==='reply'){$('answer').value=a.answer;$('answer').oninput=()=>{a.answer=$('answer').value;update()};$('answer').focus()}
    else rows()
    work()
  }
  async function copy(){
    try{await navigator.clipboard.writeText(text);sent=true}
    catch{
      getSelection().selectAllChildren($('brief'))
      sent=document.execCommand('copy')
      if(!sent)note='Your browser blocked copying. The text is selected, so press ⌘C or Ctrl+C.'
    }
    if(live())update()
  }
  function save(){
    const name=baseName()+'-for-agent',list=chosen()
    const contents=[['brief.md',text],['review.json',JSON.stringify(pack({...s,notes:list}),null,2)],...list.filter(n=>pics.has(n.id)).map(n=>[pictureName(n),pics.get(n.id).png])]
    download(zip(contents.map(([path,data])=>[name+'/'+path,data])),name+'.zip')
    sent=true;update()
  }
  function add(){
    const n=replies.size
    tab='notes';change(()=>{for(const x of s.notes)if(replies.has(x.number))x.reply=replies.get(x.number)})
    a.answer='';a.view='chat';hide();list();toast(`${n} ${n===1?'reply':'replies'} added. Undo to remove.`)
    $('list').scrollIntoView({block:'nearest'})
  }
  for(const k of ['facts','exact'])$(k).onchange=()=>{a[k]=$(k).checked;work()}
  all('[data-view]').forEach(b=>b.onclick=()=>view(b.dataset.view))
  poll('send',()=>({chat:copy,files:save,reply:add})[a.view]())
  view(views[a.view]?a.view:'chat')
}
async function exportAudio(type,scale=1){
  tr.pause()
  const id=++task
  dialog('Rendering '+type.toUpperCase(),'<p id="progress">Preparing audio…</p><progress max="1" id="meter"></progress><div class="actions"><button id="cancel">Cancel</button></div>',false)
  poll('cancel',()=>{task++;hide()})
  try{
    const result=await render(s,type,f=>{
      ensure(id===task,'Canceled')
      $('meter').value=f;$('progress').textContent='Rendering My mix · '+Math.round(f*100)+'%'
    },scale)
    if(id!==task)return
    if(!result.blob){
      const db=Math.ceil((20*Math.log10(result.peak)+.3)*10)/10
      dialog('The mix would clip',`<p>Peak +${(20*Math.log10(result.peak)).toFixed(2)} dBFS. Reduce the entire export by ${db.toFixed(1)} dB? Your review settings will stay unchanged.</p><div class="actions"><button id="cancel">Cancel</button><button class="main" id="attenuate">Reduce and export</button></div>`)
      poll('cancel',hide);poll('attenuate',()=>exportAudio(type,10**(-db/20)));return
    }
    const name=baseName()+'-My-Mix.'+type
    dialog('Your mix is ready',`<p>${esc(name)} · ${(result.blob.size/1e6).toFixed(1)} MB</p>${result.stemPeak>1?'<p>A layer exceeds 0 dBFS. Tell the producer before printing separate stems.</p>':''}<div class="actions"><button class="main" id="saveAudio">${ic('Download')} Save ${type.toUpperCase()}</button></div>`)
    poll('saveAudio',()=>{download(result.blob,name);hide()})
  }catch(e){if(id===task)dialog('Export stopped','<p>'+esc(e.message)+'</p>')}
}
function help(){
  dialog('How to review a mix',`<p>Tap a waveform to seek. Drag across a layer or choose <b>Select range</b> to set a passage. Use the level control below the last layer for that range. Each left fader adjusts the whole layer.</p>
  <p><b>M</b> and <b>S</b> mute and solo for listening. Tap a layer name for permanent silence or an exact level. <b>Mark now</b> pins the current time. <b>Add note</b> uses the selection.</p>
  <p>Download your JSON and keep the matching package. Reopen the same audio to recover a local draft. Clearing browser data can erase drafts.</p>
  <p><b>Copy for agent</b> turns your notes into plain text for ChatGPT, Claude, Gemini or any other agent. Paste its answer back there to see each reply under your note.</p>
  <h3>Keyboard shortcuts</h3><p><kbd>Space</kbd> Play / pause &nbsp; <kbd>N</kbd> Mark now &nbsp; <kbd>L</kbd> Loop</p>
  <p><kbd>R</kbd> Select range &nbsp; <kbd>1</kbd> Original &nbsp; <kbd>2</kbd> My mix &nbsp; <kbd>3</kbd> Master</p>
  <p><kbd>A</kbd> / <kbd>B</kbd> Compare &nbsp; <kbd>←</kbd> / <kbd>→</kbd> Seek 5 seconds</p>
  <h3>Producer tools</h3>
  <p>Attach both files to a new music thread before creating the track. Ask it to keep layers separate, then package them with the included Python tool.</p>
  <div class="choices"><a class="btn" download="PRODUCER.md" href="./PRODUCER.md">${ic('BookOpen')} Guide</a><a class="btn" download="stem_pack.py" href="./stem_pack.py">${ic('FileCode2')} ZIP exporter</a></div>`)
}
poll('open',()=>openMenu());poll('compare',()=>openMenu(true));poll('export',exportDialog);poll('agent',agentDialog)
for(const id of ['guide','help','shortcuts'])poll(id,help)
for(const b of all('[data-mode]'))b.onclick=()=>mode(b.dataset.mode)
for(const b of all('[data-tab]'))b.onclick=()=>{tab=b.dataset.tab;list()}
poll('undo',()=>historyStep(true));poll('redo',()=>historyStep(false))
poll('select',rangeDialog);poll('go',goDialog)
poll('mark',()=>noteDialog());poll('add',()=>noteDialog(null,true))
poll('play',()=>tr.active?tr.pause():tr.start(s))
poll('start',()=>jump(0));poll('back',()=>jump(Math.max(0,activeFrame()-s.m.sampleRate*5)));poll('next',()=>jump(Math.min(s.m.frames,activeFrame()+s.m.sampleRate*5)))
poll('loop',()=>{
  if(!s.loop&&s.sel&&seconds(s.sel.end-s.sel.start)<.08){toast('Select a passage of at least 80 ms to loop.');return}
  s.loop=!s.loop
  if(s.loop&&s.sel)jump(s.sel.start);else tr.rebuild()
  refreshTransport()
  if(s.loop)toast(s.sel?'Looping '+labelFor(s.sel):'Looping the entire song')
})
poll('layers',()=>{
  dialog('Layers',s.m.stems.map((t,i)=>opt('pick'+i,esc(t.name),esc(t.description||t.group||t.origin),symbol(t))).join(''))
  s.m.stems.forEach((t,i)=>poll('pick'+i,()=>layerDialog(i)))
})
let prior=82
function monitor(){
  fill($('volume'))
  const v=+$('volume').value;tr.setVolume(v/100)
  if(v)prior=v
  inner('speaker',ic(v?'Volume2':'VolumeX'))
}
$('volume').oninput=monitor
poll('speaker',()=>{$('volume').value=+$('volume').value?0:prior;monitor()})
function zoom(factor){
  const f=activeFrame(),x=clamp((f-s.left)/rSize(),0,1)
  s.zoom=clamp(s.zoom*factor,1,128)
  s.left=clamp(f-x*rSize(),0,s.m.frames-rSize());draw()
}
poll('plus',()=>zoom(2));poll('minus',()=>zoom(.5));poll('fit',()=>zoom(0))
$('scroll').firstElementChild.oninput=e=>{s.left=(s.m.frames-rSize())*(e.target.value/10000);draw()}
window.onresize=()=>draw()
document.addEventListener('keydown',e=>{
  if($('modal').open||!s||['TEXTAREA','SELECT'].includes(e.target.tagName)||e.target.tagName==='INPUT'&&e.target.type!=='range')return
  const k=e.key.toLowerCase()
  if(e.metaKey||e.ctrlKey){if(k==='z'){e.preventDefault();historyStep(!e.shiftKey)}return}
  if(e.target.type==='range'&&k.startsWith('arrow'))return
  const id={' ':'play','n':'mark','l':'loop','r':'select','arrowleft':'back','arrowright':'next','?':'help','+':'plus','=':'plus','-':'minus','a':'version0','b':'version1'}[k]
  if(id&&$(id)&&!$(id).closest('[hidden]')){e.preventDefault();$(id).click()}
  if(['1','2','3'].includes(k)&&!hasStereo())mode(['original','my-mix','reference'][+k-1])
  if(k==='escape'){clearSelection();clearAudition()}
})
window.ondragover=e=>e.preventDefault()
window.ondrop=e=>{e.preventDefault();if(!$('modal').open&&e.dataTransfer.files[0])openFile(e.dataTransfer.files[0],'open')}
$('export').disabled=$('agent').disabled=true
async function boot(){
  const id=++task
  try{
    const song=initState(await demo())
    if(id!==task)return
    sets=[song];activate(song)
  }catch(e){console.error(e);inner('initial','<p>'+esc(e.message)+'</p><button id="retry">Retry</button>');poll('retry',boot)}
}
boot()

