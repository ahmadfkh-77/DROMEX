import {hmac} from '@noble/hashes/hmac';
import {sha256} from '@noble/hashes/sha256';

/**
 * PBKDF2-HMAC-SHA256 with a 32-byte key: the standard function, giving the same key as before for the same password, salt and number
 * of rounds. It is written out here because the phone runs JavaScript without a compiler, where the general-purpose version spends most
 * of its time creating objects for every one of the 310,000 rounds. This one keeps everything in plain numbers, and it pauses often
 * enough for the screen to repaint. tests/backup-speed.test.ts compares it with Node's own implementation.
 */
export async function pbkdf2Sha256(password:Uint8Array,salt:Uint8Array,iterations:number,onProgress?:(fraction:number)=>void):Promise<Uint8Array>{
  const key=new Uint8Array(64);
  key.set(password.length>64?sha256(password):password);
  const inner=new Int32Array(8),outer=new Int32Array(8),block=new Int32Array(64),digest=new Int32Array(8);
  for(const[state,mask]of[[inner,0x36],[outer,0x5c]] as const){
    for(let word=0;word<16;word+=1)block[word]=((key[word*4]!^mask)<<24)|((key[word*4+1]!^mask)<<16)|((key[word*4+2]!^mask)<<8)|(key[word*4+3]!^mask);
    compress(INITIAL,block,state);
  }
  // The first round hashes the salt, which can be any length, so it uses the general implementation.
  const message=new Uint8Array(salt.length+4);message.set(salt);message[salt.length+3]=1;
  const first=hmac(sha256,password,message);
  const current=new Int32Array(8),total=new Int32Array(8);
  for(let word=0;word<8;word+=1){current[word]=(first[word*4]!<<24)|(first[word*4+1]!<<16)|(first[word*4+2]!<<8)|first[word*4+3]!;total[word]=current[word]!;}

  let done=1,paused=Date.now();
  while(done<iterations){
    const stop=Math.min(iterations,done+500);
    for(;done<stop;done+=1){
      // Each later round is two one-block hashes of a 32-byte value: the value, the padding bit, and the length (96 bytes).
      for(let word=0;word<8;word+=1)block[word]=current[word]!;
      pad(block);compress(inner,block,digest);
      for(let word=0;word<8;word+=1)block[word]=digest[word]!;
      pad(block);compress(outer,block,current);
      for(let word=0;word<8;word+=1)total[word]=total[word]!^current[word]!;
    }
    if(Date.now()-paused>=100){onProgress?.(done/iterations);await new Promise<void>(resolve=>setTimeout(resolve,0));paused=Date.now();}
  }

  const result=new Uint8Array(32);
  for(let word=0;word<8;word+=1){const value=total[word]!;result[word*4]=value>>>24;result[word*4+1]=value>>>16;result[word*4+2]=value>>>8;result[word*4+3]=value;}
  for(const secret of [key,inner,outer,block,digest,current,total,first,message])secret.fill(0);
  onProgress?.(1);
  return result;
}

function pad(block:Int32Array){block[8]=0x80000000|0;block[9]=0;block[10]=0;block[11]=0;block[12]=0;block[13]=0;block[14]=0;block[15]=768;}

/** The SHA-256 compression function: mixes one 64-byte block (the first 16 words of `w`) into `state` and writes the result to `out`. */
function compress(state:Int32Array,w:Int32Array,out:Int32Array){
  for(let t=16;t<64;t+=1){
    const x=w[t-15]!,y=w[t-2]!;
    w[t]=(w[t-16]!+(((x>>>7)|(x<<25))^((x>>>18)|(x<<14))^(x>>>3))+w[t-7]!+(((y>>>17)|(y<<15))^((y>>>19)|(y<<13))^(y>>>10)))|0;
  }
  let a=state[0]!,b=state[1]!,c=state[2]!,d=state[3]!,e=state[4]!,f=state[5]!,g=state[6]!,h=state[7]!;
  for(let t=0;t<64;t+=1){
    const t1=(h+(((e>>>6)|(e<<26))^((e>>>11)|(e<<21))^((e>>>25)|(e<<7)))+(g^(e&(f^g)))+K[t]!+w[t]!)|0;
    const t2=((((a>>>2)|(a<<30))^((a>>>13)|(a<<19))^((a>>>22)|(a<<10)))+((a&b)|(c&(a|b))))|0;
    h=g;g=f;f=e;e=(d+t1)|0;d=c;c=b;b=a;a=(t1+t2)|0;
  }
  out[0]=state[0]!+a;out[1]=state[1]!+b;out[2]=state[2]!+c;out[3]=state[3]!+d;out[4]=state[4]!+e;out[5]=state[5]!+f;out[6]=state[6]!+g;out[7]=state[7]!+h;
}

const INITIAL=Int32Array.from([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
const K=Int32Array.from([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
]);
