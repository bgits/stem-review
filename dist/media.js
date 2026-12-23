import {files,checkManifest,ensure,uid} from './core.js'

const hex=b=>Array.from(b,n=>n.toString(16).padStart(2,'0')).join('')
export async function digest(file) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())))
}
const view=async(file,start,n)=>new DataView(await file.slice(start,start+n).arrayBuffer())
const crcTable=Uint32Array.from({length:256},(_,v)=>{
  for(let k=0;k<8;k++)v=v&1?(v>>>1)^0xedb88320:v>>>1
  return v
})
const checksum=bytes=>{
  let sum=0xffffffff
  for(const x of bytes)sum=(sum>>>8)^crcTable[(sum^x)&255]
  return (sum^0xffffffff)>>>0
}
// Writes a ZIP of [path, text or bytes] pairs without compressing them.
export function zip(files){
  const now=new Date(),stamp=((now.getFullYear()-1980)<<25|(now.getMonth()+1)<<21|now.getDate()<<16|now.getHours()<<11|now.getMinutes()<<5|now.getSeconds()>>1)>>>0
  const text=new TextEncoder(),body=[],directory=[]
  const record=(...fields)=>{
    const v=new DataView(new ArrayBuffer(fields.reduce((n,[size])=>n+size,0)))
    let at=0
    for(const [size,x] of fields){size===4?v.setUint32(at,x,true):v.setUint16(at,x,true);at+=size}
    return v
  }
  let at=0,size=0
  for(const [path,data] of files){
    const name=text.encode(path),bytes=typeof data==='string'?text.encode(data):data,n=bytes.length
    const shared=[[2,20],[2,2048],[2,0],[4,stamp],[4,checksum(bytes)],[4,n],[4,n],[2,name.length],[2,0]]
    directory.push(record([4,0x02014b50],[2,20],...shared,[2,0],[2,0],[2,0],[4,0],[4,at]),name)
    body.push(record([4,0x04034b50],...shared),name,bytes)
    at+=30+name.length+n;size+=46+name.length
  }
  return new Blob([...body,...directory,record([4,0x06054b50],[2,0],[2,0],[2,files.length],[2,files.length],[4,size],[4,at],[2,0])],{type:'application/zip'})
}
async function* entries(file){
  const endStart=Math.max(0,file.size-65557)
  const end=await view(file,endStart,file.size-endStart)
  let footer=end.byteLength-22
  while(footer>=0&&!(end.getUint32(footer,true)===0x06054b50&&footer+22+end.getUint16(footer+20,true)===end.byteLength))footer--
  ensure(footer>=0&&end.getUint32(footer+4,true)===0,'Use one standard ZIP file.')
  const count=end.getUint16(footer+10,true),dirsize=end.getUint32(footer+12,true),at=end.getUint32(footer+16,true)
  ensure(count<=400&&dirsize<=2**21&&at+dirsize<=footer+endStart,'ZIP directory too large or malformed.')
  const d=await view(file,at,dirsize), text=new TextDecoder('utf-8',{fatal:true})
  for(let i=0,p=0;i<count;i++){
    ensure(p+46<=dirsize&&d.getUint32(p,true)===0x02014b50,'Invalid ZIP directory.')
    const flags=d.getUint16(p+8,true),method=d.getUint16(p+10,true),crc=d.getUint32(p+16,true)
    const size=d.getUint32(p+20,true),uncompressedSize=d.getUint32(p+24,true),n=d.getUint16(p+28,true),offset=d.getUint32(p+42,true)
    const filename=text.decode(new Uint8Array(d.buffer,p+46,n))
    p+=46+n+d.getUint16(p+30,true)+d.getUint16(p+32,true)
    yield {filename,directory:filename.endsWith('/'),encrypted:!!(flags&1),uncompressedSize,async getData(){
      ensure([0,8].includes(method)&&offset+30<=at,'Use stored or deflated ZIP entries.')
      const h=await view(file,offset,30)
      ensure(h.getUint32(0,true)===0x04034b50&&h.getUint16(8,true)===method,'Invalid ZIP entry.')
      const dataAt=offset+30+h.getUint16(26,true)+h.getUint16(28,true)
      ensure(dataAt+size<=at,'Truncated ZIP entry.')
      const data=file.slice(dataAt,dataAt+size)
      let stream=data.stream()
      if(method===8)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'))
      const reader=stream.getReader(),chunks=[]
      let read=0,sum=0xffffffff
      try {
        while(true){
          const {value,done}=await reader.read()
          if(done)break
          read+=value.length
          ensure(read<=uncompressedSize,'Expanded entry exceeds declared size.')
          for(let j=0;j<value.length;j++)sum=(sum>>>8)^crcTable[(sum^value[j])&255]
          if(method===8)chunks.push(new Blob([value]))
        }
      }finally{await reader.cancel()}
      ensure(read===uncompressedSize&&((sum^0xffffffff)>>>0)===crc,'Corrupt ZIP entry.')
      return method===8?new Blob(chunks):data
    }}
  }
}
async function get(url){
  const res=await fetch(url)
  ensure(res.ok,'Could not load the built-in song. Check the connection and retry.')
  return res.blob()
}
export function decode(file,frames,sampleRate,block,accept){
  return new Promise((yes,no)=>{
    const worker=new Worker('./decode-worker.js')
    const fail=e=>{worker.terminate();no(e)}
    let next=0,pending=[]
    worker.onerror=e=>fail(Error(e.message||'Could not start the lossless decoder.'))
    worker.onmessage=({data:d})=>{
      try{
        if(d.error)throw Error(d.error)
        if(d.done){
          worker.terminate()
          ensure(next===Math.ceil(frames/block),'Audio stream ended early.')
          Promise.all(pending).then(yes,no)
        }else{
          ensure(d.index===next++,'Out-of-order block.')
          const op=accept(d)
          if(op?.then){op.catch(fail);pending.push(op)}
        }
      }catch(e){fail(e)}
    }
    worker.postMessage({file,frames,sampleRate,block})
  })
}
// IndexedDB is scratch space for decoded audio only. User reviews persist separately.
const dbName='stem-review-pcm-v1'
function openDB(){
  return new Promise((yes,no)=>{
    const req=indexedDB.open(dbName,1)
    req.onupgradeneeded=()=>req.result.createObjectStore('blocks')
    req.onsuccess=()=>yes(req.result);req.onerror=()=>no(req.error)
  })
}
async function storage(){
  const db=await openDB(), key=uid()
  const tx=(mode,f)=>new Promise((yes,no)=>{
    const t=db.transaction('blocks',mode),q=f(t.objectStore('blocks'))
    t.oncomplete=()=>yes(q.result)
    t.onabort=()=>no(Error('The local audio cache is full or unavailable. Free some device space and reopen the package.'))
  })
  const old=await tx('readonly',s=>s.getAllKeys(IDBKeyRange.bound('!','!~')))
  const now=Date.now()
  for(const k of old){
    const [,stamp,prev]=k.split('|')
    if(now-Number(stamp)>86400000){
      await tx('readwrite',s=>s.delete(IDBKeyRange.bound(prev,prev+'~')))
      await tx('readwrite',s=>s.delete(k))
    }
  }
  const tag='!|'+now+'|'+key
  await tx('readwrite',s=>s.put(1,tag))
  return {put:(i,j,b)=>tx('readwrite',s=>s.put(b,key+':'+i+':'+j)),read:(i,j)=>tx('readonly',s=>s.get(key+':'+i+':'+j)),async close(){
    await tx('readwrite',s=>{s.delete(tag);return s.delete(IDBKeyRange.bound(key,key+'~'))});db.close()
  }}
}
export async function demo(){
  const [man,waves,table]=await Promise.all(['manifest.json','peaks.json','hashes.json'].map(k=>get('./song/'+k)))
  const m=checkManifest(JSON.parse(await man.text())),hash=await digest(man), peaks=JSON.parse(await waves.text()), hashes=JSON.parse(await table.text())
  ensure(hash==='7cbab249380a5aa01af46b0d6fac619759fc4e88d7836dde6b924bd743b8ecc6','Stale demo metadata. Refresh to try again.')
  const cache=new Map(), sr=m.sampleRate, block=sr*2
  async function segment(i,j){
    const part=i+'-'+j+'.flac',file=await get('./song/'+part)
    ensure((await digest(file))===hashes[part],'Could not verify song segment. Check the connection and retry.')
    const out=[]
    await decode(file,Math.min(sr*10,m.frames-j*sr*10),sr,block,x=>{out.push(x)})
    return out
  }
  return {m,hash,peaks,builtin:true,async read(i,j){
    const n=Math.floor(j/5),k=i+'-'+n
    if(!cache.has(k)){
      const promise=segment(i,n).catch(e=>{cache.delete(k);throw e})
      cache.set(k,promise)
      while(cache.size>18)cache.delete(cache.keys().next().value)
    }
    return (await cache.get(k))[j%5]
  },close(){cache.clear()}}
}
function addPeaks(out,block,f0,frames){
  const {left:l,right:r}=block
  const k=out.length/frames
  for(let i=0;i<l.length;i++){
    const b=Math.floor((f0+i)*k)
    out[b]=Math.max(out[b],Math.abs(l[i]),Math.abs(r[i]))
  }
}
function norm(p){
  let peak=.000001
  for(const x of p)peak=Math.max(peak,x)
  return p.map(x=>x/peak)
}
async function loose(file,progress){
  progress('Reading stereo audio…')
  ensure(file.size<320*1024**2,'Open stereo files under 320 MB, or prepare a review package instead.')
  const hash=await digest(file), ac=new OfflineAudioContext(2,1,44100)
  const audio=await ac.decodeAudioData(await file.arrayBuffer())
  const frames=audio.length,sampleRate=audio.sampleRate
  const m={format:'stem-review',version:'0.1',title:file.name.replace(/\.[^.]+$/,''),projectId:'stereo-'+hash.slice(0,16),revision:1,sampleRate,frames,stems:[{name:'Stereo mix',id:'stereo',origin:'stereo-only',file:file.name,sha256:hash}]}
  const peaks=new Float32Array(8192)
  const store=await storage()
  try{
    for(let j=0,pos=0;pos<frames;j++,pos+=2*sampleRate){
      const data={left:audio.getChannelData(0).slice(pos,pos+2*sampleRate),right:audio.getChannelData(audio.numberOfChannels>1?1:0).slice(pos,pos+2*sampleRate)}
      addPeaks(peaks,data,pos,frames); await store.put(0,j,data)
    }
    return {m,hash,peaks:[norm(peaks)],...store,loose:true}
  }catch(e){await store.close();throw e}
}
export async function loadFile(file,progress){
  if(!/\.zip$/i.test(file.name))return loose(file,progress)
  progress('Checking package…')

  let store
  try{
    const lookup=new Map()
    for await (const e of entries(file)){
      if(e.directory)continue
      ensure(!e.encrypted&&!lookup.has(e.filename)&&!e.filename.split('/').includes('..')&&!e.filename.startsWith('/')&&!e.filename.includes('\\'),'Invalid ZIP paths, encryption or duplicate entries.')
      lookup.set(e.filename,e)
      ensure(lookup.size<=300,'Too many files in the package.')
    }
    const entry=lookup.get('manifest.json')
    ensure(entry&&entry.uncompressedSize<=2**20,'Missing manifest.json at the ZIP root. Use the producer guide in Help.')
    const raw=await entry.getData(),hash=await digest(raw)
    const m=checkManifest(JSON.parse(await raw.text())),peaks=[],tracks=files(m)
    const block=m.sampleRate*2
    for(const t of tracks)ensure(lookup.get(t.file)?.uncompressedSize<=8*m.frames+16777216,'Missing or oversized file: '+t.file)
    store=await storage()
    for(const [i,t] of tracks.entries()){
      const label=(i+1)+' / '+tracks.length+' · '+(t.name||'Reference')
      progress('Verifying '+label)
      const file=await lookup.get(t.file).getData()
      ensure(await digest(file)===t.sha256,'Incorrect checksum for '+t.file+'. Re-export the package.')
      const out=new Float32Array(16384)
      progress('Preparing '+label)
      await decode(file,m.frames,m.sampleRate,block,d=>{
        addPeaks(out,d,d.index*block,m.frames)
        return store.put(i,d.index,d)
      })
      peaks.push(norm(out))
    }
    return {m,hash,peaks,...store}
  }catch(e){if(store)await store.close();throw e}
}
