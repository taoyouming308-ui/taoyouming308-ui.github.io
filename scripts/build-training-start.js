#!/usr/bin/env node
// Optional fast path. The full published feed remains the only source of lessons.
const fs = require('node:fs');
const dir = 'docs/aesthetic-training/';
const feed = JSON.parse(fs.readFileSync(dir+'feed.v1.json','utf8'));
if (feed.schemaVersion !== 1 || !Array.isArray(feed.items)) throw Error('Invalid training feed');
const first = feed.items.slice().sort((a,b)=>b.date.localeCompare(a.date))[0] || null;
const data = JSON.stringify(first, null, 2)+'\n';
const file = dir+'current.v1.json';
if (process.argv.includes('--check')) {
  if (fs.readFileSync(file,'utf8') !== data) throw Error('Run node scripts/build-training-start.js');
} else fs.writeFileSync(file, data);
