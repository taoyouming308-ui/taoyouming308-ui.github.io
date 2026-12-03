// Browser acceptance of an isolated candidate with synthetic inventory only.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),evidence=process.env.INVENTORY_EVIDENCE_DIR;
const server=http.createServer((req,res)=>{
  const file=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname);
  if(!file.startsWith(root+path.sep))return res.writeHead(403).end();
  fs.readFile(file,(error,bytes)=>{if(error)return res.writeHead(404).end();res.setHeader('Content-Type',file.endsWith('.html')?'text/html':file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'application/octet-stream');res.end(bytes);});
});
let browser;
async function run(){
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({headless:true});
  for(const width of [1280,390]){
    const page=await browser.newPage({viewport:{width,height:900}}),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
    await page.goto(origin+'/operations.html?preview=1&role=finance');
    await page.locator('#monthly-sheet').waitFor();
    await page.locator('[data-view="inventory"]').click();
    await page.getByText('本地预览：美管加库存尚未接通，数量未知').first().waitFor();
    assert.equal(await page.locator('#inventory-forms:visible').count(),0);
    assert.equal(await page.locator('#inventory-records tbody tr').count(),0);
    const inventoryRequest = [];
    await page.route('https://pdssrmpeiuwvxzsgschm.supabase.co/functions/v1/mgj-inventory-read', async route => {
      inventoryRequest.push({body:route.request().postDataJSON(), auth:route.request().headers().authorization});
      await route.fulfill({json:{status:'pending'}});
    });
    await page.evaluate(async()=>{
      const token=window.authAccessToken;
      window.authAccessToken=()=> 'synthetic-modern-session';
      try {
        await apiRequest('mgj_inventory_read',{store:'自由手艺人',month:'2026-12',session_token:'not-for-inventory'});
      } finally { window.authAccessToken=token; }
    });
    assert.deepEqual(inventoryRequest,[{body:{operation:'mgj_inventory_read',store:'自由手艺人'},auth:'Bearer synthetic-modern-session'}]);
    await page.evaluate(()=>{
      window.isLocalPreview=()=>false;window.__calls=[];
      const select=document.getElementById('store-select');select.add(new Option('第二门店','第二门店'));
      window.__fixture=(store='第二门店',overrides={})=>Object.assign({schemaVersion:2,source:'meiguanjia',store,status:'success',complete:true,total:3,readStartedAt:new Date(Date.now()-1000).toISOString(),observedAt:new Date(Date.now()-500).toISOString(),sourceUpdatedAt:null,atomicSnapshot:false,consistency:'before_after_match',validUntil:new Date(Date.now()+60000).toISOString(),rows:[
        {mgjProductId:'1',name:'<img src=x onerror="alert(1)"> 合成商品',quantity:'0',unit:'瓶',safetyStock:'2',lowStock:true,negativeStock:false,alarmStatus:'low',cost:'private'},
        {mgjProductId:'2',name:'数量未确认',quantity:null,unit:null,safetyStock:null,lowStock:null,negativeStock:null,alarmStatus:'unknown'},
        {mgjProductId:'3',name:'精确小数',quantity:'9007199254740993.0001',unit:'原单位',safetyStock:'0',lowStock:false,negativeStock:false,alarmStatus:'disabled'}]},overrides);
      window.api=async(op,payload)=>{__calls.push({op,payload});return __fixture(payload.store);};
    });
    await page.evaluate(()=>loadInventory());
    assert.equal(await page.locator('#inventory-records tbody tr').count(),3);
    const text=await page.locator('#inventory-records').innerText();
    assert.match(text,/9007199254740993\.0001/);assert.match(text,/未知/);assert.match(text,/低库存/);assert.match(text,/待核验/);
    assert(!text.includes('private'));assert.equal(await page.locator('#inventory-records img').count(),0);
    assert.match(await page.locator('#inventory-status').innerText(),/读取区间.*源端更新时间：未知.*非原子读取/);
    if(evidence){
      fs.mkdirSync(evidence,{recursive:true});
      await page.evaluate(async()=>{window.api=async(_op,payload)=>__fixture(payload.store,{message:'合成验收数据',rows:[{mgjProductId:'90001',name:'合成洗发水（测试）',quantity:'0',unit:'瓶',safetyStock:'2',lowStock:true,negativeStock:false,alarmStatus:'low'},{mgjProductId:'90002',name:'合成护理剂（测试）',quantity:null,unit:null,safetyStock:null,lowStock:null,negativeStock:null,alarmStatus:'unknown'},{mgjProductId:'90003',name:'合成造型品（测试）',quantity:'12.5000',unit:'盒',safetyStock:'1',lowStock:false,negativeStock:false,alarmStatus:'normal'}]});await loadInventory();document.querySelector('#view-inventory .candidate-warning').prepend('【本地合成验收，非真实库存】 ');});
      await page.screenshot({path:path.join(evidence,'inventory-synthetic-'+width+'.png'),fullPage:true});
    }
    // Unknown units do not erase other rows; zero-threshold and negative stock stay distinct.
    assert.match(text,/阈值关闭/);
    await page.evaluate(async()=>{window.api=async(_op,payload)=>__fixture(payload.store,{rows:[{mgjProductId:'10',name:'合成负库存',quantity:'-1.0000',unit:null,safetyStock:'0',lowStock:false,negativeStock:true,alarmStatus:'negative'}],total:1});await loadInventory();});
    assert.match(await page.locator('#inventory-records').innerText(),/负库存/);assert.match(await page.locator('#inventory-records').innerText(),/-1.0000/);assert.match(await page.locator('#inventory-records').innerText(),/未知/);
    // No old quantity may survive a pending/error/stale refresh.
    for(const outcome of ['pending','failed','stale','malformed']){
      await page.evaluate(async outcome=>{window.api=async(_op,payload)=>__fixture(payload.store,outcome==='malformed'?{total:99}:{status:outcome,rows:[],complete:false,message:'数量未知 · '+outcome});await loadInventory();},outcome);
      assert.equal(await page.locator('#inventory-records tbody tr').count(),0);assert.match(await page.locator('#inventory-records').innerText(),/未知/);
    }
    // A late success or failure from another store cannot overwrite the current state.
    for(const oldOutcome of ['success','failure']){
      await page.evaluate(()=>{
        window.__pending=[];window.api=(op,payload)=>new Promise((resolve,reject)=>{__calls.push({op,payload});__pending.push({resolve,reject,payload});});
        document.getElementById('store-select').value='太合中心店';window.__old=loadInventory();
        document.getElementById('store-select').value='第二门店';ensureMgjInventory().invalidate();window.__current=loadInventory();
      });
      assert.equal(await page.locator('#inventory-records tbody tr').count(),0);
      await page.evaluate(async oldOutcome=>{
        __pending[1].resolve(__fixture('第二门店'));await __current;
        if(oldOutcome==='success')__pending[0].resolve(__fixture('太合中心店',{rows:[{mgjProductId:'old',name:'旧门店泄漏',quantity:'999',unit:null,safetyStock:null,lowStock:null,negativeStock:null,alarmStatus:'unknown'}],total:1}));
        else __pending[0].reject(Error('旧门店失败'));
        await __old;
      },oldOutcome);
      assert.equal(await page.locator('#inventory-records tbody tr').count(),3);
      assert(!(await page.locator('#inventory-records').innerText()).includes('旧门店'));
    }
    // Reject even a same-name response when its authenticated store ID is different.
    await page.evaluate(async()=>{
      state.auth={scope:{stores:[{id:'expected',name:'第二门店'}]}};
      window.api=async()=>__fixture('第二门店',{storeId:'wrong'});await loadInventory();state.auth=null;
    });
    assert.match(await page.locator('#inventory-records').innerText(),/门店不匹配/);
    // An open successful view expires; it cannot silently retain known quantities.
    await page.evaluate(async()=>{window.api=async()=>__fixture('第二门店',{validUntil:new Date(Date.now()+200).toISOString()});await loadInventory();});
    await page.waitForFunction(()=>document.getElementById('inventory-records').textContent.includes('已过期'));
    assert.equal(await page.locator('#inventory-records tbody tr').count(),0);
    // A permission refresh with the same store cannot revive an old request.
    await page.evaluate(async()=>{window.api=()=>new Promise(resolve=>{window.__late=resolve});window.__flight=loadInventory();state.user.role='employee';refreshRoleEntries();__late(__fixture('第二门店'));await __flight;state.user.role='finance';});
    assert.equal(await page.locator('#inventory-records tbody tr').count(),0);
    // Login changes invalidate an in-flight request, even with unchanged store/view.
    await page.evaluate(async()=>{window.api=()=>new Promise(resolve=>{window.__late=resolve});window.__flight=loadInventory();showLogin('合成退出');__late(__fixture('第二门店'));await __flight;});
    assert.equal(await page.locator('#inventory-records tbody tr').count(),0);
    const calls=await page.evaluate(()=>__calls);assert(calls.every(x=>x.op==='mgj_inventory_read'));
    assert.deepEqual(errors,[]);await page.close();
  }
  console.log(JSON.stringify({passed:true,viewports:[1280,390],syntheticOnly:true,productionNetwork:false,cases:['unconfigured','zero/unknown/decimal/unit','XSS/cost exclusion','pending/failure/stale/malformed','store success/error races','store ID mismatch','expiry','logout race','read operations only']}));
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{if(browser)await browser.close();server.close();});
