// Levels, tone and pictures of a passage, for agents that can't hear it. Everything is measured with the reviewer's mix.
import {mixBlock,changed,clamp,seconds,ensure} from './core.js'
import {layer,span} from './brief.js'

const N=4096,silent=-70
const hann=Float32Array.from({length:N},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/N))
const cos=hann.map((_,i)=>Math.cos(2*Math.PI*i/N)),sin=hann.map((_,i)=>Math.sin(2*Math.PI*i/N))
const order=new Uint16Array(N)
for(let i=0;i<N;i++)order[i]=order[i>>1]>>1|(i&1?N/2:0)
// Power per frequency bin. Left goes in as the real part and right as the imaginary part, so one pass covers both.
function spectrum(left,right,at){
  const re=new Float32Array(N),im=new Float32Array(N),out=new Float32Array(N/2)
  for(let i=0;i<N;i++){re[order[i]]=(left[at+i]||0)*hann[i];im[order[i]]=(right[at+i]||0)*hann[i]}
  for(let half=1;half<N;half*=2){
    const step=N/half/2
    for(let i=0;i<N;i+=half*2)for(let a=i,k=0;a<i+half;a++,k+=step){
      const b=a+half,x=re[b]*cos[k]+im[b]*sin[k],y=im[b]*cos[k]-re[b]*sin[k]
      re[b]=re[a]-x;im[b]=im[a]-y;re[a]+=x;im[a]+=y
    }
  }
  for(let k=1;k<N/2;k++)out[k]=(re[k]**2+im[k]**2+re[N-k]**2+im[N-k]**2)/2
  return out
}
const db=power=>power>0?10*Math.log10(power):-Infinity
const energy=({left,right},from=0,to=left.length)=>{
  let sum=0
  for(let i=from;i<to;i++)sum+=left[i]**2+right[i]**2
  return sum
}
const gauge=()=>({sum:0,frames:0,tone:[0,0,0]})
const level=g=>db(g.sum/g.frames/2)
const heard=(part,row,at)=>changed(row)?mixBlock([part],[row],at):part
// Two-second blocks that cover a range. A passage over a minute is measured from 30 of them, evenly spread.
async function* blocks(s,{start,end},ids,live,all=false){
  const size=s.m.sampleRate*2,first=Math.floor(start/size),count=Math.ceil(end/size)-first
  const n=all||count<=31?count:30
  for(let k=0;k<n;k++){
    const j=first+(n===count?k:Math.round(k*(count-1)/(n-1))),from=Math.max(start,j*size),to=Math.min(end,(j+1)*size)
    const read=await Promise.all(ids.map(i=>s.read(i,j)))
    ensure(live(),'Canceled')
    yield {at:from,parts:read.map(({left,right})=>({left:left.subarray(from-j*size,to-j*size),right:right.subarray(from-j*size,to-j*size)}))}
    await new Promise(r=>setTimeout(r,0))
  }
}
async function loudness(s,range,ids,live){
  const g=gauge()
  for await(const {at,parts} of blocks(s,range,ids,live)){
    const mix=mixBlock(parts,ids.map(i=>s.mix[i]),at)
    g.sum+=energy(mix);g.frames+=mix.left.length
  }
  return level(g)
}
const num=x=>String(+x.toFixed(1)||0)
const loud=x=>x<silent?'silent':'at '+num(x)+' dB'
const names=['low','mid','high']
function shares({tone:[a,b,c]}){const pc=x=>Math.round(100*x/(a+b+c)),low=pc(a),mid=Math.min(pc(b),100-low);return [low,mid,100-low-mid]}
function full(g){return level(g)<silent?'':` (${shares(g).map((x,i)=>x+'% '+names[i]).join(', ')})`}
function main(g){const x=shares(g),i=x.indexOf(Math.max(...x));return ` (${x[i]}% ${names[i]})`}
function change(before,after,what){
  const a=level(before),b=level(after)
  if(a<silent||Math.abs(a-b)<.05)return loud(b)
  return `${loud(a)} before my ${what}, ${b<silent?'silent':num(b)+' dB'} after`
}
const some=(list,word)=>list.length>8?list.slice(0,8).join(', ')+` and ${list.length-8} ${word}`:list.join(', ')
function compare(here,there,frames,rate,side){
  const d=there-here,t=+(frames/rate).toFixed(1)
  const how=there<silent?'silent':Math.abs(d)<1?'about as loud':num(Math.abs(d))+' dB '+(d>0?'louder':'quieter')
  return `${how} in the ${t===1?'second':t+' seconds'} ${side}`
}
// The quietest stretch, in 10 ms steps. Short dips between drum hits don't count.
function gap(steps,from,rate,floor){
  let best=0,end=0,run=0
  steps.forEach((x,i)=>{run=x<floor?run+1:0;if(run>best){best=run;end=i+1}})
  if(best<15||best===steps.length)return ''
  const at=i=>seconds((from+i*rate/100)/rate,2)
  return ` Longest gap below ${num(floor)} dB: ${at(end-best)} to ${at(end)} (${(best/100).toFixed(2)} seconds).`
}
async function describe(s,n,live){
  const {m}=s,rate=m.sampleRate,ids=m.stems.map((_,i)=>i),point=n.end==null
  const range=point?{start:Math.max(0,n.start-rate*2),end:Math.min(m.frames,n.start+rate*2)}:{start:n.start,end:n.end}
  const length=range.end-range.start,sampled=Math.ceil(range.end/rate/2)-Math.floor(range.start/rate/2)>31
  const before=ids.map(gauge),after=ids.map(gauge),plain=gauge(),mixed=gauge(),steps=[]
  const flat=s.mix.map(({stemId})=>({stemId,trimDb:0,silent:false,ranges:[]})),edited=s.mix.some(changed)
  const hop=Math.max(N/2,Math.ceil(Math.min(length,rate*60)/400))
  const add=(g,x,tone)=>{
    g.sum+=energy(x);g.frames+=x.left.length
    if(tone)for(let p=0;p===0||p+N<=x.left.length;p+=hop)spectrum(x.left,x.right,p).forEach((v,k)=>{const hz=k*rate/N;g.tone[hz<250?0:hz<4000?1:2]+=v})
  }
  for await(const {at,parts} of blocks(s,range,ids,live)){
    parts.forEach((x,i)=>{add(after[i],heard(x,s.mix[i],at),true);if(changed(s.mix[i]))add(before[i],x)})
    const sum=mixBlock(parts,s.mix,at)
    add(mixed,sum,true)
    if(edited)add(plain,mixBlock(parts,flat,at))
    if(!sampled)for(let p=0,k=rate/100;p+k<=sum.left.length;p+=k)steps.push(db(energy(sum,p,p+k)/k/2))
  }
  ids.forEach(i=>{if(!changed(s.mix[i]))before[i]=after[i]})
  const own=ids.filter(i=>n.stemIds.includes(m.stems[i].id)),solo=m.stems[0].origin==='stereo-only',name=i=>layer(m,m.stems[i].id)
  const whole=change(edited?plain:mixed,mixed,'level changes')+full(mixed)
  let text=own.length?own.map(i=>`${name(i)} ${change(before[i],after[i],'edit')}${full(after[i])}`).join('; '):'full mix '+whole
  text+='.'
  if(!point&&own.length<2){
    const list=own.length?own:ids,here=level(own.length?after[own[0]]:mixed),w=clamp(length,rate,rate*4),sides=[]
    for(const [side,a,b] of [['before',Math.max(0,n.start-w),n.start],['after',n.end,Math.min(m.frames,n.end+w)]])
      if(b-a>=rate/2&&here>=silent)sides.push(compare(here,await loudness(s,{start:a,end:b},list,live),b-a,rate,side))
    if(sides.length)text+=` ${own.length?'This layer':'The full mix'} is ${sides.join(' and ')}.`
  }
  if(!solo){
    const rest=ids.filter(i=>!own.includes(i)).sort((a,b)=>level(after[b])-level(after[a]))
    const on=rest.filter(i=>level(after[i])>=silent),off=rest.filter(i=>level(after[i])<silent)
    if(on.length)text+=` ${own.length?'Also playing':'Playing'}: ${some(on.map(i=>`${name(i)} ${loud(level(after[i]))}${main(after[i])}`),'quieter layers')}.`
    if(off.length)text+=` Silent: ${some(off.map(name),'more')}.`
    if(own.length)text+=` Full mix ${whole}.`
  }
  if(!sampled&&level(mixed)>=silent)text+=gap(steps,range.start,rate,Math.min(-50,level(mixed)-20))
  return `Measured${point?' from '+span(m,range):''}${sampled?' from 30 short samples':''}: ${text}`
}
// Results stay with the song, so reopening the dialog is instant until the note or the mix changes.
const cache=new WeakMap()
export async function measure(s,n,live=()=>true){
  if(!cache.has(s))cache.set(s,new Map())
  const known=cache.get(s),key=JSON.stringify([n.start,n.end,n.stemIds,s.mix])
  if(!known.has(key))known.set(key,await describe(s,n,live))
  return known.get(key)
}

const shade=[[0,19,20,23],[.3,31,58,44],[.6,95,154,74],[.86,187,248,138],[1,246,255,238]]
function colour(v){
  const i=Math.max(1,shade.findIndex(x=>v<=x[0])),[a,...p]=shade[i-1],[b,...q]=shade[i]
  return p.map((x,k)=>x+(q[k]-x)*(v-a)/(b-a))
}
// A spectrogram of the note's layers, or of the full mix: time runs left to right, low notes sit at the bottom.
export async function picture(s,n,live=()=>true){
  const {m}=s,rate=m.sampleRate,W=960,H=360,ids=m.stems.map((_,i)=>i).filter(i=>!n.stemIds.length||n.stemIds.includes(m.stems[i].id))
  const pad=n.end==null?rate*2:Math.max(rate/5,(n.end-n.start)*.06),start=Math.max(0,Math.round(n.start-pad)),end=Math.min(m.frames,Math.round((n.end??n.start)+pad))
  const plot=document.createElement('canvas');plot.width=W;plot.height=H
  const ctx=plot.getContext('2d'),image=ctx.createImageData(W,H),bin=Array.from({length:H+1},(_,y)=>45*(16000/45)**(1-y/H)*N/rate)
  const paint=(x,power)=>{
    for(let y=0;y<H;y++){
      const hi=bin[y],lo=bin[y+1],a=Math.ceil(lo),b=Math.min(Math.floor(hi),N/2-1),k=Math.min(Math.floor(lo),N/2-2)
      let v=power[k]+(power[k+1]-power[k])*(lo-k)
      for(let j=a;j<=b;j++)v=Math.max(v,power[j])
      image.data.set([...colour(clamp((db(v/2/(N/4)**2)+88)/62,0,1)),255],(y*W+x)*4)
    }
  }
  const at=x=>Math.round(start+(x+.5)*(end-start)/W)-N/2
  let x=0,left=new Float64Array(N),right=left,edge=start
  for await(const {at:from,parts} of blocks(s,{start,end},ids,live,true)){
    const mix=mixBlock(parts,ids.map(i=>s.mix[i]),from),size=mix.left.length
    // Keep the end of the last block, so a window can straddle two of them.
    const l=new Float64Array(N+size),r=new Float64Array(N+size)
    l.set(left);r.set(right);l.set(mix.left,N);r.set(mix.right,N)
    for(edge=from+size;x<W&&(at(x)+N<=edge||edge>=end);x++)paint(x,spectrum(l,r,at(x)-from+N))
    left=l.slice(-N);right=r.slice(-N)
  }
  ctx.putImageData(image,0,0)
  const card=document.createElement('canvas'),X=74,Y=62;card.width=W+X+26;card.height=H+Y+74
  const c=card.getContext('2d'),place=f=>X+(f-start)/(end-start)*W
  c.fillStyle='#131417';c.fillRect(0,0,card.width,card.height);c.drawImage(plot,X,Y)
  c.fillStyle='#fafafa';c.font='700 22px DM, sans-serif'
  c.fillText(`Note ${n.number}: ${n.stemIds.map(id=>layer(m,id)).join(' and ')||'Full mix'}, ${span(m,n)}`,X,38,W)
  c.fillStyle='#b6bac1';c.font='15px DM, sans-serif';c.textAlign='right'
  for(const hz of [100,250,1000,4000,10000]){const y=Y+H*(1-Math.log(hz/45)/Math.log(16000/45));c.fillText(hz<1000?hz+' Hz':hz/1000+' kHz',X-10,y+5);c.fillRect(X-6,y,6,1)}
  c.textAlign='center'
  const step=[.1,.25,.5,1,2,5,10,30,60,300,600].find(v=>(end-start)/rate/v<=10)||1800
  for(let t=Math.ceil(start/rate/step)*step;t*rate<=end;t+=step){const p=place(t*rate);c.fillRect(p,Y+H,1,6);c.fillText(seconds(t,step<1?2:0),p,Y+H+24)}
  c.textAlign='left';c.fillText('Brighter is louder. The white line'+(n.end==null?' marks the note.':'s mark the start and end of the note.'),X,Y+H+54)
  c.fillStyle='#ffffff'
  for(const f of [n.start,n.end])if(f!=null)c.fillRect(place(f)-1,Y,2,H)
  const small=document.createElement('canvas');small.width=320;small.height=120;small.getContext('2d').drawImage(plot,0,0,320,120)
  const blob=await new Promise(yes=>card.toBlob(yes,'image/png'))
  return {png:new Uint8Array(await blob.arrayBuffer()),thumb:small.toDataURL('image/jpeg',.85)}
}
