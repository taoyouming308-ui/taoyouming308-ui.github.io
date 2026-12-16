// Request authorization and the evidence row lookup must happen BEFORE every call.
// Keep only one immutable, verified Word package in this worker, never a response,
// signed link, extracted page, or user credential. Cold workers read normally.
export function createVoucherArchiveReader(now = Date.now) {
  const maxBytes = 12 * 1024 * 1024;
  const ttl = 30000;
  let recent;
  function discard(entry) {
    if (recent !== entry) return;
    clearTimeout(entry.timer);
    recent = undefined;
  }
  return async function read(scope, evidence, download, parse, digest) {
    const size = Number(evidence.size_bytes);
    const hash = evidence.sha256;
    const cacheable = scope.every(Boolean) && size > 0 && size <= maxBytes && /^[a-f0-9]{64}$/.test(hash);
    if (!cacheable) return parse(await download());
    const key = JSON.stringify([...scope, evidence.id, evidence.bucket_id, evidence.object_path, size, hash]);
    if (recent && recent.expires <= now()) discard(recent);
    if (recent && recent.key === key) return recent.promise;
    if (recent) discard(recent);
    const entry = { key, expires: now() + ttl };
    recent = entry;
    entry.timer = setTimeout(() => discard(entry), ttl);
    entry.timer.unref?.();
    entry.promise = (async () => {
      const bytes = await download();
      if (bytes.byteLength !== size || await digest(bytes) !== hash) {
        throw new Error('原始凭证包与登记版本不一致，请核对原件');
      }
      return parse(bytes);
    })().catch(error => { discard(entry); throw error; });
    return entry.promise;
  };
}

// Storage image transformations are optional. Sign only supported, large scans.
// A failed or unsupported transform must never block the independent original.
export async function voucherPreviewURL(enabled, requested, file, sign) {
  if (!enabled || requested !== true || !(Number(file.size_bytes) >= 512 * 1024)
      || !/^image\/(jpeg|png|webp)$/i.test(file.mime_type || '')) return '';
  try {
    const url = await sign({ width: 800, height: 1000, resize: 'contain', quality: 72, format: 'origin' });
    return new URL(url).pathname.includes('/render/image/sign/') ? url : '';
  } catch { return ''; }
}
