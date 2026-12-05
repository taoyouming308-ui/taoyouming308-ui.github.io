// Source trust must be configured by the server. No keys/URLs come from a client.
const DOMAIN='mgj-inventory-read-v2\n';
const MAX_BODY_BYTES=2*1024*1024;
function decode(x,max) {
  if (typeof x!=='string' || x.length>Math.ceil(max*4/3)+4 || !/^[A-Za-z0-9_-]+$/.test(x)) throw Error('invalid_source_encoding');
  const bytes=Uint8Array.from(atob(x.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(x.length/4)*4,'=')),c=>c.charCodeAt(0));
  if (bytes.length>max) throw Error('source_too_large');
  return bytes;
}
export function createVerifiedMgjInventoryReader({readEnvelope,publicKey,keyId,webCrypto=globalThis.crypto,requireCanonicalBody=false}) {
  if (typeof readEnvelope!=='function' || !/^[A-Za-z0-9_-]{1,64}$/.test(keyId)) throw Error('source_not_configured');
  const rawKey=decode(publicKey,32);if(rawKey.length!==32)throw Error('invalid_source_key');
  let imported;
  return async function(scope) {
    if(scope.signal?.aborted)throw Error('inventory_aborted');
    const envelope=await readEnvelope(scope);
    if(scope.signal?.aborted)throw Error('inventory_aborted');
    if (envelope === null) return null; // Private relay has not received a state for this store.
    if (!envelope || Array.isArray(envelope) || Object.keys(envelope).some(k=>!['version','keyId','payload','signature'].includes(k)) || envelope.version!==2 || envelope.keyId!==keyId) throw Error('untrusted_inventory_source');
    const body=decode(envelope.payload,MAX_BODY_BYTES),signature=decode(envelope.signature,64);
    if(signature.length!==64)throw Error('invalid_source_signature');
    imported ||= webCrypto.subtle.importKey('raw',rawKey,{name:'Ed25519'},false,['verify']);
    const prefix=new TextEncoder().encode(DOMAIN+keyId+'\n'),signed=new Uint8Array(prefix.length+body.length);signed.set(prefix);signed.set(body,prefix.length);
    if(!await webCrypto.subtle.verify('Ed25519',await imported,signature,signed))throw Error('untrusted_inventory_signature');
    if(scope.signal?.aborted)throw Error('inventory_aborted');
    const rawBody=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(body);
    const batch=JSON.parse(rawBody);
    if(requireCanonicalBody && JSON.stringify(batch)!==rawBody)throw Error('noncanonical_inventory_source');
    if(batch.storeId!==scope.storeId || batch.companyId!==scope.companyId || batch.mgjShopId!==scope.mgjShopId)throw Error('cross_store_inventory_source');
    return batch; // Projection, freshness and all row checks run after verification.
  };
}
