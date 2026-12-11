const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('perm-app.html', 'utf8');
const start = html.indexOf("  var startupSavedPage = sessionStorage.getItem('_curPage');");
const end = html.indexOf('  // === 安装引导', start);
assert.ok(start >= 0 && end > start);
const auth = {username:'无名',store:'自由手艺人',position:'发型师'};
function boot({search='?entry=hair-analysis', identity=null, saved='bookings'}={}) {
  const timers=[], views=[], prompts=[];
  const ctx=vm.createContext({
    URLSearchParams,location:{search},sessionStorage:{getItem:()=>saved},
    setTimeout: fn=>timers.push(fn),verifiedEmployeeSession:()=>identity,
    showHairAnalysisPage:()=>views.push('hair'),openFeature:name=>views.push(name),
    alert: text=>prompts.push(text)
  });
  vm.runInContext(html.slice(start,end),ctx);
  return {views,prompts,timers, check:()=>ctx.restoreSavedPage(),
    switch: i=>{ identity=i; }, flush:()=>{while(timers.length)timers.shift()();}};
}
{
  const x=boot();x.check();x.flush();assert.deepEqual(x.views,[]);
  x.switch(auth);x.check();x.check();x.flush();x.check();x.flush();assert.deepEqual(x.views,['hair']);
}
for(const identity of [
  {...auth,username:'admin',position:'管理员'},
  {...auth,store:'向里造型'},
  {...auth,position:'技师'},
  {...auth,username:'另一位发型师'}
]){
  const x=boot({identity,saved:'hair'});x.check();x.flush();assert.deepEqual(x.views,[]);assert.match(x.prompts[0],/无名/);
}
{
  const x=boot({identity:auth});x.check();x.switch(null);x.flush();assert.deepEqual(x.views,[]);
  x.switch(auth);x.check();x.flush();assert.deepEqual(x.views,['hair']);
}
{
  const x=boot({identity:auth,search:'?staff=admin'});x.check();x.flush();assert.deepEqual(x.views,['bookings']);assert.deepEqual(x.prompts,[]);
}
assert.match(html,/if \(dotHairFormEntry\) document.getElementById\('login-name'\)\.value = '无名'/);
console.log('Dot hair route: signed session, account boundaries, delayed verification, one open and normal entry passed');
