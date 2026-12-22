/* Stem Review. Standalone stereo FLAC and WAV decoder, no external resources. */
(() => {
  "use strict";
  const check = (ok, message="Invalid or truncated FLAC frame.") => { if (!ok) throw new Error(message) };
  const read = async (file, start, end) => new DataView(await file.slice(start, end).arrayBuffer());
  const key = (view, p=0) => String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset+p, 4));
  function validate(channels, rate, count, job) {
    check(channels === 2, "Expected stereo audio.");
    check(rate === job.sampleRate, "The audio sample rate differs from the manifest.");
    check(count === job.frames, "The audio length differs from the manifest.");
  }
  function send(index, left, right) {
    self.postMessage({index, left, right}, [left.buffer, right.buffer]);
  }
  async function wave(job, header) {
    const {file, frames, block} = job;
    const end = 8 + header.getUint32(4,true);
    check(key(header,8) === "WAVE" && end <= file.size, "Invalid or incomplete WAV header.");
    let width=0, format, dataAt, size;
    for (let p=12, i=0; p+8<=end && i<1024; i++) {
      const chunk = await read(file,p,p+8);
      const bytes = chunk.getUint32(4,true);
      p += 8;
      check(p + bytes <= end, "Truncated WAV chunk.");
      if (key(chunk)==="fmt ") {
        check(bytes>=16 && !width, "Invalid WAV format.");
        const view = await read(file,p,p+Math.min(bytes,40));
        format = view.getUint16(0,true);
        if (format===65534) {
          check(bytes>=40 && view.getUint16(16,true)>=22, "Invalid extended WAV format.");
          format=view.getUint32(24,true);
        }
        width = view.getUint16(14,true)/8;
        check((format===1 && (width===2||width===3)) || (format===3&&width===4),
          "Use 16/24-bit PCM WAV or 32-bit float WAV.");
        validate(view.getUint16(2,true),view.getUint32(4,true),frames,job);
        check(view.getUint16(12,true)===width*2, "Incorrect WAV block alignment.");
      } else if (key(chunk)==="data") {
        check(dataAt==null, "Multiple data chunks are unsupported.");
        size=bytes; dataAt=p;
      }
      p += bytes+(bytes&1);
    }
    check(width && dataAt && size===frames*width*2, "Missing or incorrectly sized WAV audio.");
    for (let offset=0,index=0; offset<frames; offset+=block,index++) {
      const length = Math.min(block,frames-offset);
      const at = dataAt + offset*width*2;
      const data=await read(file,at,at+length*width*2);
      const left=new Float32Array(length), right=new Float32Array(length);
      if (width===3) {
        const b=new Uint8Array(data.buffer);
        for (let i=0,p=0;i<length;i++,p+=6) {
          left[i] = ((b[p]<<8)|(b[p+1]<<16)|(b[p+2]<<24))/2147483648;
          right[i] = ((b[p+3]<<8)|(b[p+4]<<16)|(b[p+5]<<24))/2147483648;
        }
      } else if (width===2) {
        for (let i=0,p=0;i<length;i++,p+=4) {
          left[i]=data.getInt16(p,true)/32768; right[i]=data.getInt16(p+2,true)/32768;
        }
      } else {
        for (let i=0,p=0;i<length;i++,p+=8) {
          left[i]=data.getFloat32(p,true); right[i]=data.getFloat32(p+4,true);
          check(Number.isFinite(left[i])&&Number.isFinite(right[i]),"Non-finite WAV value.");
        }
      }
      send(index,left,right);
    }
  }

  // FLAC stores coefficients and residuals most significant bit first.
  class Bits {
    constructor(bytes){ this.b=bytes;this.p=0; }
    get(n){
      if(!n)return 0;
      const p=this.p, i=p>>>3, offset=p&7;
      const a=this.b;
      this.p+=n;
      if(this.p>a.length*8)throw Error("Truncated FLAC data.");
      if(n+offset<=8)return (a[i]>>(8-n-offset))&((1<<n)-1);
      if(n+offset<=32) {
        const v=(a[i]<<24)|(a[i+1]<<16)|(a[i+2]<<8)|a[i+3];
        return (v<<offset)>>>(32-n);
      }
      this.p=p;
      return this.get(n-16)*65536+this.get(16);
    }
    signed(n){return n?(this.get(n)<<(32-n))>>(32-n):0}
    unary(){
      let at=this.p>>>3;
      let b=this.b[at]&(255>>>(this.p&7));
      while(!b) {
        at++;
        if(at>=this.b.length)throw Error("Incomplete FLAC residual.");
        b=this.b[at];
      }
      const pos=(at<<3)+(Math.clz32(b)-24);
      const n=pos-this.p;
      this.p=pos+1;
      return n;
    }
  }
  const fixed=[[0],[1],[2,-1],[3,-3,1],[4,-6,4,-1]];
  function subframe(bits,n,depth,buf) {
    check(bits.get(1)===0);
    const type=bits.get(6), waste=bits.get(1)?bits.unary()+1:0;
    depth-=waste;
    check(depth>0);
    if(type===0)buf.fill(bits.signed(depth),0,n);
    else if(type===1)for(let i=0;i<n;i++)buf[i]=bits.signed(depth);
    else {
      check((type>=8&&type<=12)||type>=32);
      const lpc=type>=32, order=lpc?type-31:type-8;
      check(order<=n);
      for(let i=0;i<order;i++)buf[i]=bits.signed(depth);
      let coef=fixed[order], div=1;
      if(lpc) {
        const q=bits.get(4)+1;
        check(q<16);
        div=2**bits.signed(5);
        coef=new Int32Array(order);
        for(let i=0;i<order;i++)coef[i]=bits.signed(q);
      }
      const method=bits.get(2), parts=1<<bits.get(4), width=n/parts;
      check(method<=1 && Number.isInteger(width) && width>=order);
      const precision=4+method;
      for(let j=0,k=order;j<parts;j++) {
        const rice=bits.get(precision), end=(j+1)*width;
        if(rice===((1<<precision)-1)){
          const raw=bits.get(5);
          for(;k<end;k++)buf[k]=bits.signed(raw);
        } else {
          const weight=2**rice;
          for(;k<end;k++){
            const code=bits.unary()*weight+bits.get(rice);
            buf[k]=(code>>>1)^-(code&1);
          }
        }
      }
      if(order)for(let k=order;k<n;k++){
        let pred=0;
        for(let t=0;t<order;t++)pred+=coef[t]*buf[k-t-1];
        buf[k]+=Math.floor(pred/div);
      }
    }
    if(waste)for(let k=0;k<n;k++)buf[k]<<=waste;
  }
  const crcTable=Uint16Array.from({length:256},(_,v)=>{
    v<<=8;
    for(let k=0;k<8;k++)v=(v&32768)?(v<<1)^0x8005:v<<1;
    return v&65535;
  });
  function decodeFrame(bits,job,depth,a,b){
    const start=bits.p>>>3;
    check(bits.get(15)===0x7ffc,"FLAC sync lost.");
    bits.get(1);
    const size=bits.get(4), freq=bits.get(4), mode=bits.get(4), d=bits.get(3);
    check(bits.get(1)===0&&size!==0&&freq!==15&&[1,8,9,10].includes(mode));
    check([depth,8,12,0,16,20,24,32][d]===depth);
    let code=bits.get(8),extra=0;
    while(code&128){code<<=1;extra++}
    check(extra!==1&&extra<8);
    for(let i=1;i<extra;i++)check((bits.get(8)&0xc0)===0x80);
    const n=size===1?192:size<=5?576<<(size-2):size===6?bits.get(8)+1:size===7?bits.get(16)+1:256<<(size-8);
    check(n<=a.length);
    const hz=freq===12?bits.get(8)*1000:freq===13?bits.get(16):freq===14?bits.get(16)*10:[job.sampleRate,88200,176400,192000,8000,16000,22050,24000,32000,44100,48000,96000][freq];
    check(hz===job.sampleRate);
    bits.get(8);
    subframe(bits,n,depth+(mode===9?1:0),a);
    subframe(bits,n,depth+(mode===8||mode===10?1:0),b);
    bits.p=(bits.p+7)&~7;
    let crc=0;
    for(let i=start;i<bits.p/8;i++)crc=((crc<<8)&65535)^crcTable[(crc>>>8)^bits.b[i]];
    check(crc===bits.get(16),"Damaged FLAC frame.");
    if(mode===8)for(let i=0;i<n;i++)b[i]=a[i]-b[i];
    if(mode===9)for(let i=0;i<n;i++)a[i]+=b[i];
    if(mode===10)for(let i=0;i<n;i++){
      const side=b[i];
      b[i]=a[i]-(side>>1);
      // For odd differences the right channel takes floor(side/2).
      a[i]=b[i]+side;
    }
    return n;
  }
  async function flac(job,header) {
    const {file,frames,block}=job;
    check((header.getUint32(4,false)&0x7fffffff)===34, "Invalid FLAC stream information.");
    const sampleRate=header.getUint32(18,false)>>>12;
    const channels=1+((header.getUint8(20)>>>1)&7);
    const depth=1+((header.getUint16(20,false)>>>4)&31);
    const count=(header.getUint8(21)&15)*4294967296+header.getUint32(22,false);
    validate(channels,sampleRate,count,job);
    check(depth===16||depth===24,"Use 16/24-bit stereo FLAC.");
    const maxFrames=header.getUint16(10,false);
    check(maxFrames>0, "Invalid FLAC block size.");
    let at=42, last=!!(header.getUint8(4)&128);
    for(let i=0;!last && i<1024;i++) {
      check(at+4<=file.size,"Truncated FLAC metadata.");
      const chunk=await read(file,at,at+4);
      last=!!(chunk.getUint8(0)&128);
      at+=4+(chunk.getUint32(0,false)&0xffffff);
    }
    check(last&&at<file.size,"Invalid FLAC metadata or missing audio.");
    const scale=2**(depth-1),a=new Int32Array(maxFrames),b=new Int32Array(maxFrames);
    const frameLimit=header.getUint32(14,false)&0xffffff || 8*maxFrames + 8192;
    const window=Math.max(frameLimit*2,512*1024);
    let left,right,index=0,total=0,used=0;
    while(at<file.size){
      const bytes=new Uint8Array(await file.slice(at,at+window).arrayBuffer());
      const bits=new Bits(bytes);
      while(bits.p<bytes.length*8 && (at+bytes.length===file.size || bits.p/8+frameLimit<=bytes.length)) {
        const n=decodeFrame(bits,job,depth,a,b);
        check(total+n<=frames,"FLAC audio exceeds its declared length.");
        for(let k=0;k<n;k++){
          if(!used){
            left=new Float32Array(Math.min(block,frames-total));right=new Float32Array(left.length);
          }
          left[used]=a[k]/scale;right[used]=b[k]/scale;
          total++;used++;
          if(used===left.length){send(index++,left,right);used=0}
        }
      }
      check(bits.p>0);
      at+=bits.p/8;
    }
    check(total===frames&&used===0,"Incorrect decoded FLAC length.");
  }
  self.onmessage=async ({data:job}) => {
    try {
      const {file,frames,sampleRate,block}=job;
      check(file instanceof Blob && file.size>=42, "Missing or incomplete audio file.");
      check(Number.isSafeInteger(frames)&&frames>0&&
            [44100,48000].includes(sampleRate)&&Number.isSafeInteger(block)&&block>0&&block<=2*sampleRate,
            "Invalid audio block or project format.");
      const header=await read(file,0,42);
      if(key(header)==="RIFF") await wave(job,header);
      else if(key(header)==="fLaC") await flac(job,header);
      else throw new Error("Expected a stereo FLAC or WAV file.");
      self.postMessage({done:true});
    } catch(e) {
      self.postMessage({error:e.message||"Could not decode the audio."});
    }
  };
})();
