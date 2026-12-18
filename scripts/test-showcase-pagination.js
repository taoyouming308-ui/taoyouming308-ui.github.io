// Isolated check of the gallery code from the published employee entry.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('perm-app.html', 'utf8');
const body = html.slice(html.indexOf('    var _catDesc ='), html.indexOf('    function isForegroundFeature('));
const more = {}, urls = [];
let dataset = [], fail = false, active = 'all', rendered = [];
const ctx = vm.createContext({
  document: {getElementById: () => more, querySelector: () => ({getAttribute: () => active})},
  window: { _showcaseItems: [], requestAnimationFrame: f => f(), _renderGrid(filter) {
    rendered = this._showcaseItems.filter(i => filter === 'all' || i.tags.includes(filter));
  }},
  SUPABASE_URL: 'https://example.test', SUPABASE_KEY: 'fixture', esc: String, escAttr: String,
  async fetch(path) {
    const q = new URL(path).searchParams;
    urls.push(path);
    assert.equal(q.get('order'), 'id.desc');
    assert.equal(q.get('status'), 'eq.approved');
    assert.equal(q.get('limit'), '100');
    const before = q.has('id') ? Number(q.get('id').slice(3)) : Infinity;
    return {ok: !fail, status: fail ? 503 : 200, json: () => dataset.filter(row => row.id < before).slice(0,100)};
  }
});
vm.runInContext(body, ctx);
const row = id => ({id, category:'短发', image_url:'https://example.test/' + id, ai_analysis:{
  style_name: '图' + id, source:'pinterest', pin_id:'123456789012345678', secondary_category:'造型烫'
}});
(async () => {
  dataset = Array.from({length:201},(_,i) => row(201-i));
  const read = ctx.loadShowcase();
  assert.equal(ctx.loadShowcase(),read);
  await read;
  assert.equal(urls.length,1);
  assert.equal(rendered.length,100);
  assert.ok(!more.hidden && !more.disabled);
  fail = true;
  await ctx.loadShowcase(true);
  assert.equal(rendered.length,100);
  assert.match(more.textContent,/重试/);
  fail = false;
  active = '造型烫';
  await ctx.loadShowcase(true);
  assert.equal(rendered.length,200);
  await ctx.loadShowcase();
  assert.equal(rendered.length,200);
  await ctx.loadShowcase(true);
  assert.equal(rendered.length,201);
  assert.ok(more.hidden);
  assert.equal(new Set(rendered.map(item => item.img)).size,201);
  assert.match(rendered[0].detail(),/https:\/\/www.pinterest.com\/pin\/123456789012345678\//);
  dataset = [row(202)];
  dataset[0].ai_analysis.pin_id = 'invalid';
  active = 'all';
  await ctx.loadShowcase();
  assert.equal(rendered.length,1);
  assert.doesNotMatch(rendered[0].detail(),/pin-original/);
  dataset = [];
  await ctx.loadShowcase();
  assert.equal(rendered.length,0);
  console.log('PASS: gallery paging, retries, primary and secondary filters, source URL and empty gallery');
})().catch(e => { console.error(e); process.exitCode=1; });
