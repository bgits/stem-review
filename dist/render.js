import {mixBlock,clamp} from './core.js'
export function header(n,rate){
  const buf=new ArrayBuffer(44),v=new DataView(buf)
  function text(i,s){[...s].forEach((c,j)=>v.setUint8(i+j,c.charCodeAt(0)))}
  const u=(i,x)=>v.setUint32(i,x,true)
  text(0,'RIFF');u(4,n*6+36);text(8,'WAVEfmt ');u(16,16)
  v.setUint16(20,1,true);v.setUint16(22,2,true);u(24,rate);u(28,rate*6)
  v.setUint16(32,6,true);v.setUint16(34,24,true);text(36,'data');u(40,n*6)
  return buf
}
export function pcm(left,right,scale){
  const data=new Uint8Array(left.length*6)
  for(let i=0,p=0;i<left.length;i++){
    const l=clamp(Math.round(left[i]*scale*8388608),-8388608,8388607),r=clamp(Math.round(right[i]*scale*8388608),-8388608,8388607)
    data[p++]=l;data[p++]=l>>8;data[p++]=l>>16
    data[p++]=r;data[p++]=r>>8;data[p++]=r>>16
  }
  return data
}
export async function render(s,format,progress,scale=1){
  const {sampleRate:rate,frames}=s.m, block=rate*2
  if(format!=='wav') throw Error('Choose a WAV export.')
  const chunks=[header(frames,rate)]
  let peak=0,stemPeak=0
  for(let i=0;i*block<frames;i++){
    progress(i*block/frames)
    const arrays=await Promise.all(s.m.stems.map((_,t)=>s.read(t,i)))
    const b=mixBlock(arrays,s.mix,i*block)
    peak=Math.max(peak,b.peak);stemPeak=Math.max(stemPeak,b.stemPeak)
    if(peak*scale<=1){
      const data=pcm(b.left,b.right,scale)
      chunks.push(new Blob([data]))
    }
    await new Promise(r=>setTimeout(r,0))
  }
  if(peak*scale>1)return {peak,stemPeak}
  return {peak,stemPeak,blob:new Blob(chunks,{type:'audio/wav'})}
}
