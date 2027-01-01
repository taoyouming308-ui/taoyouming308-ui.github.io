(function () {
  'use strict';
  var busy = false, batchBusy = false, request = 0;
  function mountRotation(imageId) {
    var img = document.getElementById(imageId);
    if (!img || img.dataset.rotationReady) return;
    img.dataset.rotationReady = '1';
    var stage = img.parentElement, frame = document.createElement('div'), tools = document.createElement('div');
    tools.className = 'compact-actions daily-rotation-tools'; tools.innerHTML = '<button type="button" class="ghost" data-turn="-90">向左转</button><button type="button" class="ghost" data-auto-straighten>自动摆正</button><button type="button" class="ghost" data-turn="90">向右转</button><button type="button" class="primary" data-save-orientation hidden>保存方向</button><span class="help" data-orientation-status></span>';
    stage.parentElement.insertBefore(tools,stage); stage.insertBefore(frame,img); frame.appendChild(img);
    frame.className='daily-rotation-frame'; var angle=0,zoom=1,autoDirection=true,savedAngle=null,dirty=false,context=null,contextUrl='';
    var saveButton=tools.querySelector('[data-save-orientation]'),saveStatus=tools.querySelector('[data-orientation-status]'),saving=null;
    function normalized(value){return ((value%360)+360)%360;}
    function automaticAngle(){return img.naturalHeight>img.naturalWidth?90:0;}
    function updateSaveState(){
      var allowed=context&&context.canSave&&context.attachmentId;
      saveButton.hidden=!allowed;saveButton.disabled=!dirty||!!saving;
      if(saving){saveButton.textContent='正在保存…';saveStatus.textContent='正在保存这张图片的方向';return;}
      saveButton.textContent=dirty?'保存方向':'方向已保存';
      saveStatus.textContent=allowed?(dirty?'旋转后请保存':'退出后仍保持当前方向'):'';
    }
    function fit(recenter) {
      if (!img.naturalWidth) return;
      if(autoDirection)angle=automaticAngle();
      var swapped=normalized(angle)%180===90,rotatedWidth=swapped?img.naturalHeight:img.naturalWidth,rotatedHeight=swapped?img.naturalWidth:img.naturalHeight;
      var availableWidth=Math.max(240,stage.clientWidth-28),availableHeight=Math.max(260,Math.min(window.innerHeight*.68,720));
      var scale=Math.min(1,availableWidth/rotatedWidth,availableHeight/rotatedHeight)*zoom;
      var w=img.naturalWidth*scale,h=img.naturalHeight*scale;
      frame.style.width=(rotatedWidth*scale)+'px';frame.style.height=(rotatedHeight*scale)+'px';
      Object.assign(img.style,{position:'absolute',display:'block',maxWidth:'none',width:w+'px',height:h+'px',left:'50%',top:'50%',margin:'0',transformOrigin:'center center',transform:'translate(-50%,-50%) rotate('+angle+'deg)'});
      tools.hidden=!img.getAttribute('src');
      if(recenter)requestAnimationFrame(function(){requestAnimationFrame(function(){stage.scrollLeft=Math.max(0,(stage.scrollWidth-stage.clientWidth)/2);stage.scrollTop=Math.max(0,(stage.scrollHeight-stage.clientHeight)/2);});});
    }
    function markChanged(){dirty=savedAngle===null||normalized(angle)!==savedAngle;updateSaveState();}
    tools.querySelectorAll('[data-turn]').forEach(function(button){button.onclick=function(){autoDirection=false;angle=normalized(angle+Number(button.dataset.turn));markChanged();fit(true);};});
    tools.querySelector('[data-auto-straighten]').onclick=function(){autoDirection=true;zoom=1;fit(true);autoDirection=false;markChanged();};
    saveButton.onclick=async function(){
      if(!context||!context.canSave||!context.attachmentId||!dirty||saving)return;
      var target=context,sheet=state.imports.sheet,user=state.user,session=state.session,store=currentStore(),degrees=normalized(angle);
      function current(){
        return context===target&&sheet===state.imports.sheet&&user===state.user&&session===state.session&&store===currentStore()
          &&img.isConnected&&(img.getAttribute('src')||'')===contextUrl;
      }
      saving=target;updateSaveState();
      try{
        if(!isLocalPreview())await api('daily_attachment_orientation_save',{store:store,draft_id:target.draftId,attachment_id:target.attachmentId,degrees:degrees,reason:'财务调整日报原图显示方向'});
        if(!current())return;
        savedAngle=degrees;
        var item=(sheet&&sheet.attachments||[]).find(function(row){return row.id===target.attachmentId;});
        if(item){item.display_rotation_degrees=savedAngle;item.display_orientation={degrees:savedAngle};}
        saving=null;markChanged();toast(dirty?'已保存 '+degrees+'°，当前方向尚未保存':'图片方向已保存，退出或刷新后仍会保持');
      }catch(error){if(!current())return;saving=null;dirty=true;updateSaveState();saveStatus.textContent='保存失败：'+error.message;toast(error.message);}
      finally{if(saving===target)saving=null;}
    };
    img.__setRotationZoom=function(value){zoom=Math.max(.6,Math.min(2.4,Number(value)||1));fit(true);};
    img.__setOrientationContext=function(value){
      context=value||null;saving=null;contextUrl=img.getAttribute('src')||'';zoom=1;dirty=false;
      savedAngle=context&&context.savedDegrees!==null&&context.savedDegrees!==undefined?normalized(Number(context.savedDegrees)):null;
      if(savedAngle===null){autoDirection=true;angle=0;}else{autoDirection=false;angle=savedAngle;}
      updateSaveState();if(img.complete)fit(true);
    };
    img.addEventListener('load',function(){zoom=1;if(savedAngle===null){autoDirection=true;angle=0;}else{autoDirection=false;angle=savedAngle;}fit(true);});window.addEventListener('resize',function(){fit(false);});
    new MutationObserver(function(){if((img.getAttribute('src')||'')!==contextUrl){context=null;contextUrl='';savedAngle=null;dirty=false;autoDirection=true;angle=0;zoom=1;updateSaveState();}if(img.complete)fit(true);}).observe(img,{attributes:true,attributeFilter:['src']});if(img.complete)fit(true);
  }
  mountRotation('daily-detail-image');mountRotation('daily-original-image');
  window.setDailyImageOrientationContext=function(imageId,item,sheet){
    var image=document.getElementById(imageId);if(!image||!image.__setOrientationContext)return;
    image.__setOrientationContext(item?{draftId:sheet&&sheet.draft&&sheet.draft.id,attachmentId:item.id,
      savedDegrees:item.display_rotation_degrees,canSave:Boolean(!item.voided&&sheet&&sheet.permissions&&sheet.permissions.save_orientation&&item.voucher_id)}:null);
  };
  var attachmentsBase=renderDailyDetailAttachments;
  renderDailyDetailAttachments=function(){
    attachmentsBase();var sheet=state.imports.sheet,items=sheet&&sheet.attachments||[];
    var images=items.filter(function(item){return !item.voided&&['image/jpeg','image/png'].includes(item.mime_type);});
    var current=images.find(function(item){return item.private_url===document.getElementById('daily-detail-image').getAttribute('src');})||images[0];
    window.setDailyImageOrientationContext('daily-detail-image',current,sheet);
    document.querySelectorAll('[data-daily-attachment]').forEach(function(control){control.addEventListener('click',function(){var item=items[Number(control.dataset.dailyAttachment)];if(item&&['image/jpeg','image/png'].includes(item.mime_type))window.setDailyImageOrientationContext('daily-detail-image',item,sheet);});});
  };
  var sheetRenderBase=renderDailySheet;
  renderDailySheet=function(noScroll){sheetRenderBase(noScroll);var sheet=state.imports.sheet,items=sheet&&sheet.attachments||[];var item=items.find(function(row){return !row.voided&&row.private_url===sheet.original_image_url;})||items.find(function(row){return !row.voided&&['image/jpeg','image/png'].includes(row.mime_type);});window.setDailyImageOrientationContext('daily-original-image',item,sheet);};
  var monthlyBase=renderMonthlyAuditControls;
  renderMonthlyAuditControls=function(){monthlyBase.apply(this,arguments);var prior=document.querySelector('[data-monthly-rollup-warning]');if(prior)prior.remove();var report=state.data.monthly_report,cell=report&&(report.display_data.cells||[]).find(function(row){return row.daily_rollup;});if(!cell)return;var box=document.createElement('div');box.className='candidate-warning';box.dataset.monthlyRollupWarning='true';box.textContent='主营收入来自已确认日报 '+cell.daily_rollup.confirmed_days+' 天：'+formatAmount(cell.daily_rollup.amount)+'；原月报：'+formatAmount(cell.original_report_amount)+'。请核对日报是否录齐，点击收入可查看具体日期。';document.getElementById('report-state').appendChild(box);};
  var upload=document.getElementById('daily-detail-upload');
  window.dailySourceIsSynced=function(sheet){return Boolean(sheet&&(sheet.draft.template_code==='zysyr_frontdesk_project_draft'||sheet.draft.ocr_provider==='frontdesk-autofill'||(sheet.draft.ocr_raw_result||{}).autofill||(sheet.cells||[]).some(function(c){return c.source_method==='frontdesk_autofill'})));};
  var button=document.createElement('button');button.type='button';button.className='daily-source-action recognize';button.innerHTML='<span class="action-label">Codex识别当前原图</span><span class="action-help">只生成待核对草稿，不会自动入账</span>';button.id='daily-recognize';upload.after(button);
  var status=document.getElementById('daily-source-action-status'),sourceBusy=false,sourceKind='',sourceDraftId='';
  var comparison=document.createElement('div');comparison.id='daily-recognition-comparison';status.after(comparison);
  var conflicts=document.createElement('div');conflicts.id='daily-sync-conflicts';comparison.after(conflicts);
  function differenceList(rows,sourceKey){return rows.map(function(row){return '<li>'+esc(row.name)+' / '+esc(row.column)+'：当前 '+esc(row.current==null?'空白':row.current)+'；'+(sourceKey==='source'?'同步':'识别')+' '+esc(row[sourceKey]==null?'空白':row[sourceKey])+'</li>';}).join('');}
  function sourceButtonLabel(control,label,help,busyText){
    control.classList.toggle('is-busy',Boolean(busyText));
    control.innerHTML='<span class="action-label">'+esc(busyText||label)+'</span><span class="action-help">'+esc(help)+'</span>';
  }
  function sourceSync(){
    var sheet=state.imports.sheet,draftId=sheet&&sheet.draft&&sheet.draft.id||'';
    if(sourceDraftId&&draftId!==sourceDraftId){sourceBusy=false;sourceKind='';comparison.innerHTML='';status.className='daily-source-status';status.textContent='同步日报上传只留凭证，识别仅供核对；空白日报可识别填写。';}
    sourceDraftId=draftId;
    var canUpload=Boolean(sheet&&sheet.permissions&&sheet.permissions.upload_original&&sheet.draft.status==='draft'&&!sheet.locked);
    var canRecognize=Boolean(sheet&&sheet.permissions&&sheet.permissions.write&&sheet.draft.status==='draft'&&!sheet.locked);
    upload.hidden=!canUpload;button.hidden=!canRecognize;
    upload.classList.toggle('hidden',!canUpload);button.classList.toggle('hidden',!canRecognize);
    upload.disabled=sourceBusy||!canUpload;button.disabled=sourceBusy||!canRecognize;
    sourceButtonLabel(upload,'上传 / 重传正确日报','支持 JPG、PNG、PDF、Excel',sourceBusy&&sourceKind==='upload'?'正在上传，请勿重复点击':'');
    var synced=window.dailySourceIsSynced(sheet);
    sourceButtonLabel(button,synced?'Codex核对原图（不改表）':'Codex识别当前原图',synced?'只显示差异，不覆盖同步或人工金额':'只生成待核对草稿，不会自动入账',sourceBusy&&sourceKind==='recognize'?'正在识别，请勿重复点击':'');
    var differences=sheet&&sheet.draft.ocr_raw_result&&sheet.draft.ocr_raw_result.autofill&&sheet.draft.ocr_raw_result.autofill.manual_conflicts||[];
    conflicts.innerHTML=differences.length?'<details class="candidate-warning" open><summary>已保留人工修改：'+differences.length+'处与同步来源不同，请核对</summary><ul>'+differenceList(differences,'source')+'</ul></details>':'';
  }
  var sourceActions={
    busy:function(){return sourceBusy;},
    begin:function(kind,message){if(sourceBusy)return false;sourceBusy=true;sourceKind=kind;sourceDraftId=state.imports.sheet&&state.imports.sheet.draft&&state.imports.sheet.draft.id||'';status.className='daily-source-status processing';status.textContent=message;sourceSync();return true;},
    update:function(message){if(!sourceBusy)return;status.className='daily-source-status processing';status.textContent=message;},
    finish:function(message,type){sourceBusy=false;sourceKind='';status.className='daily-source-status '+(type||'success');status.textContent=message;sourceSync();},
    fail:function(message){sourceBusy=false;sourceKind='';status.className='daily-source-status error';status.textContent=message;sourceSync();},
    sync:sourceSync
  };
  window.ZysyrDailySourceActions=sourceActions;
  var renderBase=renderDailySheetDetail;
  renderDailySheetDetail=function(){request++;renderBase();sourceSync();};
  window.recognizeCurrentDaily=async function(voucherId){
    var sheet=state.imports.sheet;if(busy||!sheet||!(sheet.permissions&&sheet.permissions.write)||sheet.draft.status!=='draft'||sheet.locked)return;
    if(dailySheetDirtyCount()){toast('请先保存当前修改，再识别原图');return;}
    var items=(sheet.attachments||[]).filter(function(item){return !item.voided&&item.attachment_kind==='original_report'&&['image/jpeg','image/png'].includes(item.mime_type);});
    var item=voucherId?items.find(function(row){return (row.voucher_id||row.id)===voucherId;}):items.find(function(row){return row.private_url===document.getElementById('daily-detail-image').getAttribute('src');})||items[0];
    if(!item){toast('请先上传或选中当天 JPG/PNG 日报原图');return;}
    if(!sourceActions.begin('recognize','Codex 正在识别当前原图，请勿重复点击或关闭页面…')){toast('原图正在上传或识别，请勿重复点击');return;}
    var generation=++request,store=currentStore(),draftId=sheet.draft.id;
    busy=true;
    try{
      if(isLocalPreview())throw Error('本地预览不调用付费识别服务');
      var result=await api('daily_sheet_recognize',{store:store,draft_id:draftId,voucher_id:item.voucher_id||item.id});
      if(generation!==request||currentStore()!==store||!state.imports.sheet||state.imports.sheet.draft.id!==draftId){
        if(currentStore()===store&&state.imports.sheet&&state.imports.sheet.draft.id===draftId)sourceActions.fail('页面已刷新，本次识别结果未自动显示，请重新打开当天日报核对。');
        return;
      }
      if(dailySheetDirtyCount()){sourceActions.fail('识别期间有手工修改，本次结果未填入；请保存后重试。');return;}
      if(result.saved&&result.saved.comparison_only){
        var diffs=result.saved.differences||[];
        comparison.innerHTML='<details class="candidate-warning" open><summary>原图核对：'+diffs.length+'处差异（未改动表格）</summary><p>识别可能出错，请对照原图与同步明细；需要修改时由财务手动确认保存。</p><ul>'+differenceList(diffs,'recognized')+'</ul></details>';
        sourceActions.finish('原图核对完成，发现 '+diffs.length+' 处差异；同步数据、人工修改和姓名均未覆盖。'+(result.date_unconfirmed?' 原图日期未识别，请核对。':'')+(result.store_unconfirmed?' 原图门店未识别，请核对。':'')+(result.warnings||[]).join('；'),'success');
        return;
      }
      var filled=Number(result.saved&&result.saved.saved_cells||0),textFilled=Number(result.saved&&result.saved.saved_text_cells||0),nameFilled=Number(result.saved&&result.saved.saved_row_names||0),skipped=Number(result.saved&&result.saved.manual_cells_preserved||0),uncertain=[].concat(result.cells||[],result.text_cells||[],result.row_names||[]).filter(function(row){return Number(row.confidence)<.85;}).length;
      state.imports.sheet=result.sheet;state.imports.dirty={};state.imports.dirtyLabels={};renderDailySheetDetail();
      document.getElementById('daily-detail-reason').value='对照日报原图核对图片识别草稿';
      renderDailyDetailControls();
      var added=Number(result.expanded_rows||0),expanded=added?'；已按在职人数自动新增 '+added+' 行员工格子':'';
      sourceActions.finish('识别完成'+expanded+'：数字 '+filled+' 格、姓名 '+nameFilled+' 行、文字 '+textFilled+' 格；保留财务已填 '+skipped+' 项；'+uncertain+' 项识别不确定。黄色内容请对照原图核对，最终确认后才入账。'+(result.date_unconfirmed?' 原图日期未识别，请核对。':'')+(result.store_unconfirmed?' 原图门店未识别，请核对。':'')+(result.warnings||[]).join('；'),'success');
    }catch(error){if(generation===request)sourceActions.fail('识别失败：'+error.message+'；原图已留底，电子数据未被自动覆盖。');}
    finally{busy=false;sourceSync();}
  };
  button.onclick=function(){window.recognizeCurrentDaily();};

  var monthBar=document.querySelector('#view-daily-report>.daily-month-bar');
  var batch=document.createElement('button');batch.type='button';batch.className='secondary';batch.id='daily-recognize-month';batch.textContent='Codex识别本月原图';monthBar.appendChild(batch);
  var batchStatus=document.createElement('span');batchStatus.id='daily-recognize-month-status';batchStatus.className='help';monthBar.appendChild(batchStatus);
  var jobPanel=document.createElement('section');jobPanel.id='daily-recognition-job';jobPanel.className='daily-recognition-job hidden';monthBar.after(jobPanel);
  var currentJob=null,jobScope=null,runToken=0,restoreTimer=0;
  // Recognition is a finance workflow, not part of a shareholder report read.
  function canRunBatch(){return !(window.StaffReportView&&window.StaffReportView.enabled)&&Boolean(state.dailyReportMonth&&state.dailyReportMonth.permissions&&state.dailyReportMonth.permissions.write);}
  function selectedMonth(){return document.getElementById('daily-month').value||currentMonthInput();}
  function stillOnJob(scope){
    return scope&&scope===jobScope&&canRunBatch()&&state.view==='daily-report'&&state.user===scope.user&&state.session===scope.session
      &&currentStore()===scope.store&&selectedMonth()===scope.month&&document.getElementById('month').value===scope.month
      &&!document.documentElement.classList.contains('report-scope-invalid');
  }
  function jobStatusText(value){return {pending:'准备中',running:'识别中',paused:'已暂停',completed:'已完成',completed_with_errors:'部分失败'}[value]||value||'未开始';}
  async function retryRecognitionItem(job,item,control){
    if(!stillOnJob(jobScope)||batchBusy||!currentJob||currentJob.job!==job)return;
    if(control){control.disabled=true;control.textContent='正在重新识别…';}
    var scope=jobScope;
    await runJob(scope,function(){return api('daily_recognition_item_retry',{store:scope.store,month:scope.month,job_id:job.id,item_id:item.id});},job.id);
    if(control&&control.isConnected&&stillOnJob(scope)){control.disabled=false;control.textContent='重新识别';}
  }
  function renderJob(data){
    currentJob=data&&data.job?data:null;
    if(!currentJob){jobPanel.classList.add('hidden');return;}
    var job=data.job,items=data.items||[],done=Number(data.completed_count||0),total=Number(job.total_count||0),remaining=Number(data.remaining_count||0);
    var list=items.map(function(item){
      var label={queued:'等待',running:'正在识别',succeeded:'待财务核对',failed:'失败',skipped:'已跳过'}[item.status]||item.status;
      var completed=item.status==='succeeded'||item.status==='failed',canRerun=completed&&item.draft_status==='draft'&&Number(item.attempt_count||0)<10;
      var action=item.status==='succeeded'?'data-recognition-review="'+esc(item.id)+'"':item.status==='failed'?'data-recognition-failure="'+esc(item.id)+'"':'';
      var detail=item.status==='succeeded'?esc(item.candidate_count)+' 项候选 · 点击核对':item.status==='failed'?'点击查看失败原因':esc(item.error_message||'');
      var main=completed?'<button type="button" class="daily-recognition-main" '+action+'><span>'+esc(item.report_date)+'</span><strong>'+esc(label)+'</strong><span>'+detail+'</span></button>':'<div class="daily-recognition-main"><span>'+esc(item.report_date)+'</span><strong>'+esc(label)+'</strong><span>'+detail+'</span></div>';
      var rerun=canRerun?'<button type="button" class="ghost daily-recognition-rerun" data-recognition-rerun="'+esc(item.id)+'">重新识别</button>':completed&&item.draft_status!=='draft'?'<span class="help">已确认</span>':completed?'<span class="help">已达上限</span>':'';
      return '<div class="daily-recognition-item '+esc(item.status)+'">'+main+rerun+'</div>';
    }).join('');
    var actions='';
    if(data.permissions&&data.permissions.write){
      if(job.status==='running'||job.status==='pending')actions='<button type="button" class="ghost" data-job-action="pause">暂停</button>';
      else if(job.status==='paused')actions='<button type="button" class="secondary" data-job-action="resume">继续识别</button>';
      else if(job.status==='completed_with_errors')actions='<button type="button" class="secondary" data-job-action="retry_failed">重试失败日期</button>';
    }
    jobPanel.classList.remove('hidden');jobPanel.innerHTML='<div class="finance-record-head"><div><strong>本月日报识别进度：'+esc(jobStatusText(job.status))+'</strong><div class="help">已处理 '+done+'/'+total+' 天 · 成功 '+esc(job.success_count)+' 天 · 失败 '+esc(job.failed_count)+' 天 · 剩余 '+remaining+' 天'+(job.current_report_date?' · 当前 '+esc(job.current_report_date):'')+'</div></div><div class="compact-actions">'+actions+'</div></div><progress max="'+Math.max(total,1)+'" value="'+done+'"></progress><div class="daily-recognition-items">'+list+'</div><div id="daily-recognition-failure-detail" class="daily-recognition-failure-detail hidden"></div><div class="help">成功和失败日期都可单独重新识别；财务手工修改不会被覆盖。绿色日期可进入当天日报核对，红色日期可查看失败原因。退出本页后进度仍会保存；所有机器结果只是待核对草稿，不会自动入账。</div>';
    jobPanel.querySelectorAll('[data-job-action]').forEach(function(control){control.onclick=async function(){
      var scope=jobScope,action=control.dataset.jobAction;
      if(!stillOnJob(scope)||currentJob!==data||batchBusy&&action!=='pause')return;
      control.disabled=true;
      await runJob(scope,function(){return api('daily_recognition_job_control',{store:scope.store,month:scope.month,job_id:job.id,action:action});},job.id,action==='pause');
      if(control.isConnected&&stillOnJob(scope))control.disabled=false;
    };});
    jobPanel.querySelectorAll('[data-recognition-review]').forEach(function(control){control.onclick=function(){var item=items.find(function(row){return row.id===control.dataset.recognitionReview;});if(item)openDailyReportDay(item.report_date,item.draft_id,'',false);};});
    jobPanel.querySelectorAll('[data-recognition-failure]').forEach(function(control){control.onclick=function(){
      var item=items.find(function(row){return row.id===control.dataset.recognitionFailure;}),detail=jobPanel.querySelector('#daily-recognition-failure-detail');if(!item||!detail)return;
      detail.classList.remove('hidden');detail.innerHTML='<div><strong>'+esc(item.report_date)+' 识别失败</strong><div class="help">失败原因：'+esc(item.error_message||'识别服务未返回有效结果')+'</div><div class="help">已尝试 '+esc(item.attempt_count||0)+' 次；重新识别只处理这一天，不会重复处理其他日期。</div></div>';
      detail.scrollIntoView({behavior:'smooth',block:'nearest'});
    };});
    jobPanel.querySelectorAll('[data-recognition-rerun]').forEach(function(control){control.onclick=function(){var item=items.find(function(row){return row.id===control.dataset.recognitionRerun;});if(item)retryRecognitionItem(job,item,control);};});
  }
  // A request can finish after switching accounts, stores or months. Only its
  // originating calendar may consume the result or ask for the next item.
  async function runJob(scope,first,jobId,pause){
    if(!stillOnJob(scope)||batchBusy&&!pause)return;
    clearTimeout(restoreTimer);
    var token=++runToken,idleChecks=0;
    function current(){return token===runToken&&stillOnJob(scope);}
    function accept(result){
      if(!result||result.month!==scope.month||jobId&&result.job?.id!==jobId
        ||result.job&&(!result.job.id||result.job.period_month!==scope.month+'-01'))throw Error('识别任务范围不一致');
      renderJob(result);
    }
    batchBusy=true;batch.disabled=true;
    try{
      var result=await first();
      if(!current())return;
      accept(result);
      if(scope.unverified){
        scope.unverified=false;batch.textContent='Codex识别本月原图';
        batchStatus.textContent=result.job?'识别进度：'+jobStatusText(result.job.status):'本月暂无识别任务';
      }
      if(pause||!result.job||!['running','pending'].includes(result.job.status)||!result.permissions?.write)return;
      jobId=result.job.id;
      while(current()&&['running','pending'].includes(result.job.status)){
        result=await api('daily_recognition_job_next',{store:scope.store,month:scope.month,job_id:jobId});
        if(!current())return;
        accept(result);
        if(!result.permissions?.write)return;
        if(result.item_result){batchStatus.textContent=result.item_result.report_date+(result.item_result.succeeded?' 已保存待核对候选 '+result.item_result.candidate_count+' 项':' 识别失败：'+result.item_result.error);}
        if(result.item_result&&!result.item_result.transient)idleChecks=0;
        else if(['running','pending'].includes(result.job.status)){
          if(!(Number(result.remaining_count)>0)||++idleChecks>=3)throw Error('识别服务暂忙');
          await new Promise(function(resolve){setTimeout(resolve,4000);});
        }
      }
      if(current()&&['completed','completed_with_errors'].includes(result.job.status)){
        await loadDailyReportOverview({background:true});
        if(current())batchStatus.textContent=result.job.status==='completed'?'本月识别完成，请财务逐日核对并最终确认':'本月识别完成，但有失败日期，请查看并重试';
      }
    }catch(error){
      // The server may have claimed an item even when its response was lost.
      // Never replay a write here: restore via a fresh progress read instead.
      if(current()){
        scope.unverified=true;batch.textContent='核实并继续识别';
        batchStatus.textContent='进度待核实，请点「核实并继续识别」。'+error.message;
        toast(batchStatus.textContent);
      }
    }finally{if(token===runToken){batchBusy=false;batch.disabled=false;}}
  }
  function restoreJob(scope){
    if(isLocalPreview())return;
    return runJob(scope,function(){return api('daily_recognition_job_read',{store:scope.store,month:scope.month});});
  }
  batch.onclick=async function(){
    var scope=jobScope;
    if(!stillOnJob(scope)||batchBusy||isLocalPreview())return;
    if(scope.unverified)return restoreJob(scope);
    var month=state.dailyReportMonth||{},targets=(month.days||[]).filter(function(day){return day.status==='draft'&&day.draft_id&&Number(day.approved_original_count||0)>0;});
    if(!targets.length){toast('本月没有可识别的日报原图');return;}
    if(!window.confirm('将按日期识别 '+targets.length+' 天原图，姓名、数字和备注只保存为待核对草稿，不会自动入账。继续吗？'))return;
    await runJob(scope,function(){return api('daily_recognition_job_start',{store:scope.store,month:scope.month});});
  };
  var calendarBase=renderDailyReportCalendar;
  renderDailyReportCalendar=function(data){
    calendarBase(data);
    var r=data.recognition||{};
    batch.hidden=!(data.permissions&&data.permissions.write);
    clearTimeout(restoreTimer);
    if(!stillOnJob(jobScope)){
      runToken++;batchBusy=false;batch.disabled=false;batch.textContent='Codex识别本月原图';renderJob(null);
      jobScope={user:state.user,session:state.session,store:currentStore(),month:data.month};
    }
    if(batchBusy||jobScope.unverified)return;
    batchStatus.textContent=r.eligible_days==null?'':'识别草稿 '+r.recognized_days+'/'+r.eligible_days+' 天，待识别 '+r.pending_days+' 天';
    var scope=jobScope;
    if(!batch.hidden)restoreTimer=setTimeout(function(){return restoreJob(scope);},50);
  };
})();
