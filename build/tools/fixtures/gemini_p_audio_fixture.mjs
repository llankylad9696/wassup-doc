import crypto from "node:crypto";

export function syntheticWav(){const fmt=Buffer.alloc(16);fmt.writeUInt16LE(1,0);fmt.writeUInt16LE(1,2);fmt.writeUInt32LE(48000,4);fmt.writeUInt32LE(96000,8);fmt.writeUInt16LE(2,12);fmt.writeUInt16LE(16,14);const data=Buffer.alloc(64);const chunk=(id,b)=>{const h=Buffer.alloc(8);h.write(id,0,"ascii");h.writeUInt32LE(b.length,4);return Buffer.concat([h,b]);};const body=Buffer.concat([Buffer.from("WAVE"),chunk("fmt ",fmt),chunk("data",data)]);const head=Buffer.alloc(8);head.write("RIFF",0,"ascii");head.writeUInt32LE(body.length,4);return Buffer.concat([head,body]);}
export const hash=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
export const fixtureCredentials=()=>({GEMINI_API_KEY:"synthetic-fixture-key-1",GEMINI_API_KEY_2:"synthetic-fixture-key-2"});
