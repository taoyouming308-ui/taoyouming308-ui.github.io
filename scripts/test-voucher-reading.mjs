import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createVoucherArchiveReader, voucherPreviewURL } from '../supabase/functions/_shared/voucher-reading.mjs';

const bytes = Buffer.from('only synthetic archive data');
const sha = input => createHash('sha256').update(input).digest('hex');
const row = { id: 'a', bucket_id: 'private', object_path: 'a.docx', sha256: sha(bytes), size_bytes: bytes.length };
const scope = ['company', 'store', 'actor', 'finance'];
let now = 0, gets = 0, parses = 0;
const cached = createVoucherArchiveReader(() => now);
const read = (key = scope, file = row) => cached(key, file, async () => {
  gets++;
  return bytes;
}, async () => ({ ordered: ['a.jpg', 'b.jpg'], id: ++parses }), sha);
const [a,b] = await Promise.all([read(),read()]);
assert.equal(a,b);
assert.equal(await read(),a);
assert.equal(gets,1);
assert.equal(parses,1);
now += 30001;
assert.notEqual(await read(),a);
for (let i=0; i<scope.length; i++) {
  const changed = scope.slice();
  changed[i] += '-changed';
  assert.notEqual(await read(),await read(changed));
}
assert.notEqual(await read(),await read(scope,{ ...row, object_path: 'b.docx' }));
await assert.rejects(read(scope,{...row,sha256:'b'.repeat(64)}),/版本不一致/);
assert.ok(await read());
const large = { ...row, size_bytes: 13 * 1024 * 1024 };
assert.notEqual(await read(scope,large),await read(scope,large));
const noAccount = ['company','store','','finance'];
assert.notEqual(await read(noAccount),await read(noAccount));
const jpeg = { mime_type: 'image/jpeg', size_bytes: 1000000 };
const thumbnail = 'https://storage.invalid/storage/v1/render/image/sign/test';
let calls = 0;
async function sign(transform) {
  calls++;
  assert.equal(transform.resize, 'contain');
  assert.equal(transform.format, 'origin');
  return thumbnail;
}
for (const args of [[false,true,jpeg],[true,false,jpeg],[true,true,{...jpeg,size_bytes:100}],[true,true,{...jpeg,mime_type:'application/pdf'}]]) {
  assert.equal(await voucherPreviewURL(...args,sign),'');
}
assert.equal(calls,0);
assert.equal(await voucherPreviewURL(true,true,jpeg,sign),thumbnail);
assert.equal(await voucherPreviewURL(true,true,jpeg,async()=>{throw Error('unsupported')}),'');
assert.equal(await voucherPreviewURL(true,true,jpeg,async()=>thumbnail.replace('render/image','object')),'');
console.log('Scoped voucher archive reuse, expiry, digest, signed preview and fallback checks passed');
