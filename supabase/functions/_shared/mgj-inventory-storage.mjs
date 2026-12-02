// Read existing private project storage only. This module never uploads or writes.
import {createVerifiedMgjInventoryReader} from './mgj-inventory-envelope.mjs';
const COMPANY='02463a53-dfdb-4291-b04d-dd1d85f9d998';
const STORES={
  'ea7e281f-a254-4664-bb03-cf1acf48d79d':'1009951',
  '8d057980-ff8f-4b2c-9c7f-4dd23a568f35':'1837032',
};
const MAX_ENVELOPE_BYTES=3*1024*1024;
async function boundedJson(response,signal) {
  if(!response.ok || !response.body)throw Error('inventory_source_unavailable');
  const reader=response.body.getReader(),parts=[];let length=0;
  const abort=()=>{reader.cancel().catch(()=>{});};
  if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
  try {
    while(true){const part=await reader.read();if(part.done)break;length+=part.value.length;if(length>MAX_ENVELOPE_BYTES){await reader.cancel();throw Error('inventory_source_too_large');}parts.push(part.value);}
  }finally{signal?.removeEventListener('abort',abort);reader.releaseLock();}
  const bytes=new Uint8Array(length);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
export function configuredMgjInventorySource({store,supabaseUrl,serviceKey,publicKey,keyId,fetchImpl=globalThis.fetch,webCrypto=globalThis.crypto}) {
  if(!publicKey || !keyId)return null; // Deliberately disabled until owner-approved provisioning.
  const mgjShopId=store?.company_id===COMPANY?STORES[store.id]:null;
  if(!mgjShopId || !serviceKey)throw Error('inventory_source_scope_unconfigured');
  const url=new URL(supabaseUrl);
  if(url.protocol!=='https:' || url.hostname!=='pdssrmpeiuwvxzsgschm.supabase.co' || url.port || url.username || url.password || url.search || url.hash || !['','/'].includes(url.pathname))throw Error('inventory_source_origin_unverified');
  const mapping={storeId:store.id,companyId:COMPANY,mgjShopId,verified:true};
  const objectPath=[COMPANY,store.id,'inventory-read-v2','current.json'].map(encodeURIComponent).join('/');
  const readEnvelope=async scope=>{
    if(scope.storeId!==mapping.storeId || scope.companyId!==mapping.companyId || scope.mgjShopId!==mapping.mgjShopId)throw Error('inventory_source_scope_mismatch');
    const response=await fetchImpl(url.origin+'/storage/v1/object/zysyr-reports/'+objectPath,{method:'GET',redirect:'error',cache:'no-store',signal:scope.signal,
      headers:{apikey:serviceKey,Authorization:'Bearer '+serviceKey,Accept:'application/json'}});
    return boundedJson(response,scope.signal);
  };
  return {mapping,reader:createVerifiedMgjInventoryReader({readEnvelope,publicKey,keyId,webCrypto})};
}
