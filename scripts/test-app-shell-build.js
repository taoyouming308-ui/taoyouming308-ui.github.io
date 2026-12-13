const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'public-shell-build-'));
const run=args=>cp.spawnSync(process.execPath,['scripts/build-app-shell.js',...args],{cwd:tmp,encoding:'utf8'});
(async()=>{
 try {
  const files=new Set([...require('./app-shell-files.json'),'version.txt','app-shell-sw.js','scripts/build-app-shell.js','scripts/app-shell-files.json','scripts/app-shell-worker-runtime.js']);
  for(const file of files){fs.mkdirSync(path.dirname(path.join(tmp,file)),{recursive:true});fs.copyFileSync(path.join(root,file),path.join(tmp,file));}
  assert.equal(run(['--check']).status,0);
  fs.appendFileSync(path.join(tmp,'operations-time.js'),'\n// changed fixture');assert.notEqual(run(['--check']).status,0,'stale resource hashes must fail the original release gate');assert.equal(run([]).status,0);
  const before=fs.readFileSync(path.join(tmp,'app-shell-sw.js'),'utf8').match(/"id": "([^"]+)"/)[1];
  fs.appendFileSync(path.join(tmp,'scripts/app-shell-worker-runtime.js'),'\n// runtime-only fixture');assert.equal(run([]).status,0);assert.notEqual(fs.readFileSync(path.join(tmp,'app-shell-sw.js'),'utf8').match(/"id": "([^"]+)"/)[1],before);
  const html=path.join(tmp,'frontdesk.html');fs.appendFileSync(html,'<script src="missing-public-code.js"></script>');assert.notEqual(run([]).status,0,'unreviewed dependency must block shell generation');
 } finally {fs.rmSync(tmp,{recursive:true,force:true});}
 // Execute the actual install callback: legacy unregister may leave a complete cache with one evicted entry.
 const handlers={},stored=new Map(),name='zysyr-public-shell-637-same',complete='https://example.test/__zysyr_public_shell_complete__';
 stored.set(complete,new Response('637'));let deleted=false;
 const cache={match:async key=>stored.get(key)?.clone(),put:async(key,value)=>stored.set(key,value),
   keys:async()=>Array.from(stored.keys(),url=>({url}))};
 const context={URL,Map,Response,AbortController,setTimeout,clearTimeout,crypto:require('node:crypto').webcrypto,SHELL:{version:637,id:'same',files:[{path:'one.js',types:['application/javascript'],versions:['637'],sha256:'not-needed'}]},self:{location:{href:'https://example.test/app-shell-sw.js'},addEventListener:(type,fn)=>handlers[type]=fn},caches:{keys:async()=>[name],open:async()=>cache,delete:async()=>{deleted=true;}},fetch:async()=>{throw Error('synthetic offline');}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'app-shell-worker-runtime.js'),'utf8'),context);
 let install;handlers.install({waitUntil:p=>install=p});await assert.rejects(install);assert.equal(deleted,false,'same release failed reinstall must retain previously complete cache');assert.equal(await stored.get(complete).text(),'637');
 console.log('shell build and reinstall: stale hashes, missing dependency, runtime identity, legacy same-release failure protection passed');
 // Reopen the actual worker after an interrupted install. Only intact bytes
 // for this exact release may be reused. Never promote a partial download.
 stored.clear();
 context.caches.keys=async()=>stored.size?[name]:[];
 const calls = {};
 const fixture = Array.from({length:8},(_,i)=>'file-'+i+'.js');
 const urlFor = f=>'https://example.test/'+f;
 const response = data=>new Response(data,{headers:{'Content-Type':'application/javascript'}});
 context.SHELL.files=fixture.map(path=>({path,types:['application/javascript'],versions:['637'],
   sha256:require('node:crypto').createHash('sha256').update(path).digest('hex')}));
 context.fetch=async url=>{
   const file = new URL(url).pathname.slice(1);
   calls[file]=(calls[file]||0)+1;
   if(file===fixture[7] && calls[file]<=2) throw new TypeError('offline');
   if(file===fixture[6] && calls[file]===1) return new Response('',{status:503});
   return response(file);
 };
 function runInstall() {
   const listeners={};
   vm.runInNewContext(fs.readFileSync(path.join(__dirname,'app-shell-worker-runtime.js'),'utf8'),{
     ...context,self:{location:context.self.location,addEventListener:(type,fn)=>listeners[type]=fn}
   });
   let work;
   listeners.install({waitUntil:result=>work=result});
   return work;
 }
 await assert.rejects(runInstall());
 assert(!stored.has(complete));
 assert.equal(calls[fixture[7]],2);
 assert.equal(stored.size,7);
 assert.equal(deleted,false);
 stored.set(urlFor(fixture[1]),response('wrong hash'));
 await runInstall();
 assert.equal(await stored.get(complete).text(),'637');
 assert.equal(calls[fixture[0]],1);
 assert.equal(calls[fixture[1]],2);
 assert.equal(calls[fixture[6]],2);
 assert.equal(calls[fixture[7]],3);
 for(const file of fixture) assert.equal(await stored.get(urlFor(file)).clone().text(),file);
 stored.clear();
 context.caches.keys=async()=>[name];
 await runInstall();
 assert(deleted,'discard an empty rolled-back cache before writing it again');
 assert(stored.has(complete));
 stored.clear();
 context.caches.keys=async()=>[];
 const put=cache.put;
 cache.put=async(key,value)=>key===urlFor(fixture[0])?undefined:put(key,value);
 await assert.rejects(runInstall(),/Missing static files/);
 assert(!stored.has(complete),'a silently lost write must not promote an incomplete cache');
 console.log('shell: bounded retry and resume, rechecked partial hashes, damaged file repaired');
})().catch(error=>{console.error(error);process.exitCode=1;});
