#!/usr/bin/env node
// Optional fast path. The full published feed remains the only source of lessons.
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const dir = 'docs/aesthetic-training/';
const feed = JSON.parse(fs.readFileSync(dir+'feed.v1.json','utf8'));
if (feed.schemaVersion !== 1 || !Array.isArray(feed.items)) throw Error('Invalid training feed');
const lessons = feed.items.slice().sort((a,b)=>b.date.localeCompare(a.date));
const check = process.argv.includes('--check');
const hints = {};
const outputs = new Map([[dir+'current.v1.json', JSON.stringify(lessons[0] || null, null, 2)+'\n']]);
for (const x of lessons) {
  if (!/^aesthetic-[a-z0-9-]+$/.test(x.id) || !/^img\/aesthetic-training\/[a-z0-9._-]+\.(png|jpg|webp)$/.test(x.image))
    throw Error('Invalid lesson id or image');
  const file = dir+'lessons/'+x.id+'.json';
  if (outputs.has(file)) throw Error('Duplicate lesson '+x.id);
  const data = JSON.stringify(x);
  outputs.set(file, data+'\n');
  // Bound the optional index in the app shell. Older and future lessons still open without a hint.
  if (outputs.size <= 129) {
    const key = createHash('sha256').update(data).digest('hex').slice(0,16);
    if (hints[key]) throw Error('Ambiguous image hint');
    hints[key] = x.image.split('/').pop();
  }
}
// Only refresh the shell at an app release. Routine course updates are data-only.
if (process.argv.includes('--refresh-images')) {
  const script = 'aesthetic-daily.js';
  const source = fs.readFileSync(script,'utf8');
  const pattern = /  const imageHints = \{[^}]*\};/;
  if (!pattern.test(source)) throw Error('Missing image hint block');
  const block = JSON.stringify(hints,null,2).replace(/\n/g, '\n  ');
  outputs.set(script, source.replace(pattern, '  const imageHints = '+block+';'));
}
if (!check) fs.mkdirSync(dir+'lessons', {recursive:true});
for (const [file,data] of outputs) {
  if (check) {
    if (!fs.existsSync(file) || fs.readFileSync(file,'utf8') !== data) throw Error('Stale '+file);
  } else fs.writeFileSync(file,data);
}
console.log('Training assets '+(check?'verified':'generated')+' for '+lessons.length+' lessons');
