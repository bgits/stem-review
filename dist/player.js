import {wholeGain,localGain,rangePoints,clamp} from './core.js'

export function listenTo(s,i){
  if(s.mode==='reference')return i===s.m.stems.length
  const id=s.m.stems[i]?.id
  return !s.muted.has(id)&&(!s.solo.size||s.solo.has(id))
}
export class Transport {
  constructor(refresh,fail){
    this.refresh=refresh;this.fail=fail;this.volume=.82;this.token=0
    this.active=false;this.waiting=false;this.parts=[]
    this.timer=setInterval(()=>this.tick(),60)
  }
  // Runs at the song's own rate. At any other rate the browser blends neighbouring samples, which dulls the treble.
  audio(rate){
    if(this.rate!==rate){
      const old=this.ctx
      this.ctx=new AudioContext({latencyHint:'interactive',sampleRate:rate});this.rate=rate
      if(old)setTimeout(()=>old.close(),60)
      this.out=this.ctx.createGain();this.out.gain.value=this.volume
      this.meter=this.ctx.createAnalyser();this.meter.fftSize=2048
      this.probe=new Float32Array(this.meter.fftSize)
      this.out.connect(this.meter);this.meter.connect(this.ctx.destination)
      this.ctx.onstatechange=()=>{if(this.ctx.state==='interrupted'&&this.active)this.pause()}
    }
    return this.ctx
  }
  setVolume(v){this.volume=v;if(this.out)this.out.gain.setTargetAtTime(v,this.ctx.currentTime,.008)}
  peak(){
    if(!this.active||!this.meter)return 0
    this.meter.getFloatTimeDomainData(this.probe)
    let max=0
    for(const x of this.probe)max=Math.max(max,Math.abs(x))
    return max
  }
  position(){
    if(!this.s)return 0
    if(!this.active)return this.s.pos
    const t=this.ctx.currentTime,rate=this.s.m.sampleRate
    for(const a of this.parts){
      if(t<a.end)return clamp(a.from+Math.round((t-a.when)*rate),a.from,a.to)
    }
    return this.parts.at(-1)?.to??this.s.pos
  }
  pause(){
    if(this.active)this.s.pos=this.position()
    this.token++
    this.waiting=this.active=false; this.pending=false
    if(this.bus){
      const now=this.ctx.currentTime, bus=this.bus
      bus.gain.cancelScheduledValues(now);bus.gain.setTargetAtTime(0,now,.002)
      for(const a of this.parts)for(const x of a.nodes){try{x.src.stop(now+.012)}catch{}}
      setTimeout(()=>bus.disconnect(),45)
      this.bus=null
    }
    this.parts=[];this.refresh()
  }
  seek(s,pos){
    const live=this.active
    this.pause()
    s.pos=clamp(Math.round(pos),0,s.m.frames)
    if(live)this.start(s)
    else this.refresh()
  }
  start(s){
    this.pause()
    const ac=this.audio(s.m.sampleRate)
    if(ac.state!=='running')ac.resume().catch(e=>this.error(e,this.token))
    this.s=s
    if(s.pos>=s.m.frames)s.pos=0
    if(s.loop&&s.sel&&(s.pos>=s.sel.end||s.pos<s.sel.start))s.pos=s.sel.start
    this.next=s.pos;this.nextAt=null
    this.bus=ac.createGain();this.bus.connect(this.out)
    this.bus.gain.value=0
    this.active=true;this.waiting=true
    this.refresh();this.tick()
  }
  error(e,token){
    if(this.token!==token)return
    this.pause();this.fail(e)
  }
  rebuild(){
    if(this.active){const s=this.s;this.pause();this.start(s)}
  }
  adjust(){
    if(!this.active)return
    for(const a of this.parts)for(const x of a.nodes)this.apply(a,x,false)
  }
  apply(a,x,initial){
    const s=this.s,now=this.ctx.currentTime
    if(a.end<=now)return
    const ref=x.i===s.m.stems.length
    const row=!ref&&s.mode==='my-mix'?(s.snapshot||s.mix)[x.i]:null
    const val=listenTo(s,x.i)?(row?wholeGain(row):1):0
    const start=Math.max(now,a.when)
    const gate=x.level.gain,curve=x.curve.gain
    if(initial||a.when>now)gate.setValueAtTime(val,a.when)
    else {gate.cancelScheduledValues(now);gate.setTargetAtTime(val,now,.003)}
    const sr=s.m.sampleRate, f=a.from+(start-a.when)*sr
    const ranges=row?.ranges||[]
    curve.cancelScheduledValues(start)
    const current=ranges.find(r=>r.start<=f&&f<r.end)
    const at=current?localGain(current,f):1
    if(!initial&&a.when<=now){
      const old=curve.value
      curve.setValueAtTime(old,start)
      curve.linearRampToValueAtTime(at,Math.min(start+.004,a.end))
    }else curve.setValueAtTime(at,start)
    for(const r of ranges){
      if(r.end<f||r.start>=a.to)continue
      for(const [frame,g] of rangePoints(r)){
        if(frame<=f)continue
        const time=a.when+(frame-a.from)/sr
        curve.linearRampToValueAtTime(g,time)
      }
    }
  }
  tick(){
    if(!this.active||this.pending)return
    const s=this.s,now=this.ctx.currentTime
    while(this.parts.length&&this.parts[0].end<=now){
      const a=this.parts.shift()
      s.pos=a.to
      for(const x of a.nodes){x.src.disconnect();x.level.disconnect();x.curve.disconnect()}
    }
    if(this.next>=s.m.frames){
      if(!this.parts.length){this.pause();s.pos=0;this.refresh()}
      return
    }
    if(this.nextAt!==null&&(this.nextAt-now>3.1||this.parts.length>=32))return
    this.pending=true
    const token=this.token
    this.buffer(token).catch(e=>this.error(e,token)).finally(()=>{
      if(this.token===token){this.pending=false;this.tick()}
    })
  }
  async buffer(token){
    const s=this.s, ac=this.ctx, sr=s.m.sampleRate, block=sr*2
    const from=this.next,j=Math.floor(from/block)
    const loop=s.loop&&s.m.frames>0?(s.sel||{start:0,end:s.m.frames}):null
    const to=Math.min((j+1)*block,loop?.end??s.m.frames,s.m.frames)
    if(to<=from){this.next=loop?loop.start:s.m.frames;return}
    const ids=s.mode==='reference'?[s.m.stems.length]:s.m.stems.map((_,i)=>i)
    const arrays=await Promise.all(ids.map(i=>s.read(i,j)))
    if(token!==this.token)return
    const nodes=arrays.map(({left,right},k)=>{
      const buffer=ac.createBuffer(2,left.length,sr)
      buffer.copyToChannel(left,0);buffer.copyToChannel(right,1)
      const src=ac.createBufferSource(),level=ac.createGain(),curve=ac.createGain()
      src.buffer=buffer;src.connect(level);level.connect(curve);curve.connect(this.bus)
      return {src,level,curve,i:ids[k]}
    })
    const now=ac.currentTime
    let when=this.nextAt
    if(when===null||when<now){
      when=Math.ceil((now+.035)*sr)/sr // a whole sample, for the same reason
      this.bus.gain.setValueAtTime(0,when);this.bus.gain.linearRampToValueAtTime(1,when+.005)
    }
    const part={from,to,when,end:when+(to-from)/sr,nodes}
    for(const x of nodes){
      this.apply(part,x,true)
      x.src.start(when,(from-j*block)/sr,(to-from)/sr)
    }
    this.parts.push(part)
    this.next=loop&&to>=loop.end?loop.start:to
    this.nextAt=part.end
    if(this.waiting){this.waiting=false;this.refresh()}
  }
}
