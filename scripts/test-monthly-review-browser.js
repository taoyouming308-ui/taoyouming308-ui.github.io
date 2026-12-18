// Actual report/App UI; all network and financial values are synthetic.
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),server=http.createServer((req,res)=>{const p=path.resolve(root,'.'+new URL(req.url,'http://local').pathname);if(!p.startsWith(root+path.sep))return res.writeHead(403).end();fs.readFile(p,(e,b)=>{if(e)return res.writeHead(404).end();res.setHeader('Content-Type',p.endsWith('.html')?'text/html':p.endsWith('.css')?'text/css':'application/javascript');res.end(b)})});
let browser;
async function main(){
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({channel:'chrome',headless:true});const context=await browser.newContext(),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await context.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.fulfill({status:200,contentType:'application/json',body:'{}'}));
 for(const width of [1366,390]){
  await page.setViewportSize({width,height:900});await page.goto(origin+'/operations.html?preview=1&role=finance');await page.waitForFunction(()=>state.user&&state.data.monthly_report);
  for(const view of ['monthly','daily-report','monthly']){
    await page.evaluate(v=>showView(v),view);
    assert.equal(await page.locator('#monthly-review-bar,.monthly-review-dialog,#monthly-ack,[src*="operations-monthly-review"],[href*="operations-monthly-review"]').count(),0);
    assert.equal(await page.evaluate(()=>typeof window.MonthlyReviewUI),'undefined');
    assert.doesNotMatch(await page.locator('body').innerText(),/提交股东确认|核对并确认本月报表|等待财务提交月报/);
    if(view==='monthly'){
      await page.locator('#monthly-title').waitFor();
      assert.equal(await page.locator('#monthly-save-cells').count(),1);
    }
  }
 }
 // Use the actual employee module, synthetic permissions and an isolated iframe.
 await page.route('**/operations.html?entry=staff-shareholder*',r=>r.fulfill({contentType:'text/html',body:'<body>只读报表</body>'}));
 await page.evaluate(()=>{
   document.body.innerHTML='<button id="employee-report-entry">股东报表</button>';
   window.appGranted=true;window.reminderRequests=[];
   window.StaffAccessClient={request:async(u,k,op)=>{if(op!=='report_access')throw Error(op);return {enabled:appGranted}}};
   window.fetch=async(u,o)=>{reminderRequests.push(o.body);return {ok:true,json:async()=>({pending:[{store:'合成测试店',period_month:'2026-01-01',version:1}],count:1})}};
 });
 await page.addScriptTag({url:origin+'/employee-reports.js'});
 await page.evaluate(async()=>{
   EmployeeReports.init({url:'https://synthetic.invalid',key:'synthetic-only',session:()=>({session_token:'test'})});
   document.dispatchEvent(new Event('visibilitychange'));
   window.dispatchEvent(new Event('staff-identity-changed'));
   await EmployeeReports.refresh();
 });
 assert.deepEqual(await page.evaluate(()=>reminderRequests),[]);
 assert.equal(await page.locator('#employee-review-pending,#employee-review-dot,#employee-review-choices').count(),0);
 await page.locator('#employee-report-entry').click();
 await page.locator('#employee-report-panel iframe').waitFor();
 assert.match(await page.locator('#employee-report-panel iframe').getAttribute('src'),/^operations\.html\?entry=staff-shareholder(&v=\d+)?$/);
 await page.evaluate(()=>{appGranted=false;return EmployeeReports.refresh()});
 assert.equal(await page.locator('#employee-report-entry').isVisible(),false);
 assert.equal(await page.locator('#employee-report-panel').count(),0);
 assert.deepEqual(errors,[]);
 console.log('Monthly review retired: 390/1366 finance page, view switches, no employee tasks or polling, authorized read-only entry and revocation passed.');
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{if(browser)await browser.close();server.close()});
