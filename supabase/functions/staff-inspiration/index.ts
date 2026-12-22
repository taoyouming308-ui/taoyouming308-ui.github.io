import privateBatch from './batch.json' with {type:'json'};
import {endpoint,sessionVerifier} from './handler.mjs';
const env=(key:string)=>Deno.env.get(key) || '';
Deno.serve(endpoint({
  origin:env('INSPIRATION_APP_ORIGIN') || 'https://taoyouming308-ui.github.io',
  verify:sessionVerifier(env('SUPABASE_URL'),env('SUPABASE_ANON_KEY')),
  read:async()=>{
    const raw=env('INSPIRATION_BATCH_1222') || privateBatch.raw;
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw));
    if(Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')!=='3c6a4b2402acb4f88a424f670ce200b6b3f50d597b997cf737248ce2c7338888') throw Error('unexpected batch');
    return JSON.parse(raw);
  }
}));
