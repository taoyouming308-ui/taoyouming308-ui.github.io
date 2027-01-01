// Run the actual finance page; every URL is served by local fixtures or blocked.
'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {chromium,webkit} = require('playwright');
const root=path.resolve(__dirname,'..'), origin='http://127.0.0.1:43866';
(async()=>{
  const browser=await (process.env.ZYSYR_WEBKIT ? webkit : chromium).launch();
  try{
    const errors=[];
    const page=await browser.newPage({timezoneId:'America/Los_Angeles',viewport:{width:1100,height:820}});
    page.setDefaultTimeout(6000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const u=new URL(route.request().url());
      const p=path.resolve(root,'.'+u.pathname);
      if(u.origin!==origin||!p.startsWith(root+path.sep)||!fs.existsSync(p)||!fs.statSync(p).isFile())return route.abort();
      return route.fulfill({path:p});
    });
    await page.clock.setFixedTime(new Date('2026-12-31T16:05:00Z'));
    await page.goto(origin+'/operations.html?preview=1&role=finance');
    await page.waitForFunction(()=>state.user&&state.data.monthly_report);
    await page.locator('.nav [data-view="daily-report"]').click();
    await page.waitForSelector('#daily-report-calendar');
    assert.equal(await page.locator('#refresh:visible, #daily-report-refresh:visible').count(),1);
    await page.locator('#daily-month-prev').click();
    assert.equal(await page.inputValue('#month'),'2026-12');
    assert.equal(await page.inputValue('#daily-month'),'2026-12');
    await page.locator('#daily-month-next').click();
    assert.equal(await page.inputValue('#month'),'2027-01');
    assert.equal(await page.inputValue('#daily-month'),'2027-01');
    await page.locator('.nav [data-view="history-import"]').click();
    await page.waitForSelector('[data-history-filter="reviewed_months"]');
    await page.locator('[data-history-filter="reviewed_months"]').click();
    const empty=await page.locator('#history-workbook-grid').textContent();
    const month=await page.inputValue('#month');
    const initial=await page.inputValue('#history-import-start');
    await page.locator('[data-history-filter="all_months"]').click();
    await page.waitForSelector('[data-history-sheet]');
    assert.equal(await page.locator('#history-post-batch').count(),1);
    assert.equal(await page.locator('#history-confirm-month').count(),1);
    assert.equal(await page.locator('#refresh').isVisible(),true);
    await page.setInputFiles('#history-evidence-file',{name:'A.pdf',mimeType:'application/pdf',buffer:Buffer.from('synthetic')});
    const batchTest=await page.evaluate(async()=>{
      const input=$('history-evidence-file'), select=$('history-batch-select'), a=state.historyImport.selectedBatchId;
      const oldConfirm=window.confirm, oldRead=loadHistoryImport;
      select.add(new Option('B','B'));
      const reads=[];loadHistoryImport=async id=>reads.push(id);
      try{
        window.confirm=()=>false;select.value='B';select.onchange();
        const canceled=select.value===a&&input.files.length===1&&!reads.length;
        window.confirm=()=>true;select.value='B';select.onchange();
        return {canceled,reads,files:input.files.length,month:$('history-evidence-month').value};
      }finally{
        window.confirm=oldConfirm;loadHistoryImport=oldRead;
        state.historyImport.selectedBatchId=a;await loadHistoryImport(a);
      }
    });
    assert.deepEqual(batchTest,{canceled:true,reads:['B'],files:0,month:''});
    await page.fill('#history-import-reason','未提交说明');
    page.once('dialog',dlg=>dlg.dismiss());
    await page.selectOption('#month','2026-12');
    assert.equal(await page.inputValue('#month'),'2027-01');
    assert.equal(await page.inputValue('#history-import-reason'),'未提交说明');
    const result=await page.evaluate(async()=>{
      const el=id=>document.getElementById(id), out={};
      const change=(name)=>{
        el('store-select').add(new Option(name,name));
        el('store-select').value=name;clearDepartedSecondaryScopes();
      };
      isLocalPreview=()=>false;
      let hold,fail=false;
      const reading=[];
      api=async(op,p)=>{
        if(op==='history_import_read'){
          reading.push(p.import_batch_id);
          if(fail)throw Error('模拟断网');
          const data=previewHistoryImportData();
          data.batches[0].target_store_label=p.store;
          data.batches[0].id=data.selected_batch_id=p.store;
          data.batches[0].status='completed';data.batches[0].imported_row_count=8;
          if(p.store==='A')await new Promise(r=>hold=r);
          return data;
        }
        if(op==='history_import_sheet_preview'){
          const sheet=historyLocalSheetPreview(p.source_sheet);
          if(out.delaySheet)await new Promise(r=>hold=r);
          return sheet;
        }
        if(op==='analysis_center'){
          const data=previewAnalysisData();data.monthly_reports[0].id=p.store;
          if(p.store==='D')await new Promise(r=>hold=r);
          return data;
        }
        throw Error('Unexpected call: '+op);
      };
      change('A'); const slow=loadHistoryImport();
      change('B'); await loadHistoryImport();hold();await slow;
      out.newest=state.historyImport.selectedBatchId;
      out.delaySheet=true;
      const sheetRead=loadHistoryImportSheet(state.historyImport.selectedSheet);
      document.querySelector('[data-history-filter="reviewed_months"]').click();
      hold();await sheetRead;
      assertStoredSheetNotRestored();
      function assertStoredSheetNotRestored(){
        if(state.historyImport.sheet||el('history-confirm-month'))throw Error('Stale preview restored after empty filter');
      }
      delete out.delaySheet;
      change('C'); fail=true;await loadHistoryImport();
      out.reading=reading;out.error=el('history-import-status').textContent;
      out.cleared=!state.historyImport.data&&!el('history-import-summary').textContent&&!el('history-batch-select').value;
      state.view='analysis';change('D');const a=loadAnalysis();
      change('E');await loadAnalysis();hold();await a;
      out.analysis=el('analysis-report').value;
      clearSecondarySession();
      out.loggedOut=!state.analysis.data&&!el('analysis-report').value&&!el('analysis-records').textContent;
      return out;
    });
    assert.deepEqual({...result,empty:empty.includes('没有'),month,initial,errors},{
      newest:'B',reading:['','',''],error:'模拟断网',cleared:true,analysis:'E',loggedOut:true,
      empty:true,month:'2027-01',initial:'2027-01',errors:[]});
    console.log('Finance navigation: Beijing month, empty filters, stale reads, store switch, offline and logout passed');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1;});
