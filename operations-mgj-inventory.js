(function(root){
  'use strict';
  function create(options){
    var generation=0,expiryTimer=null,validUntil=0,accessKey=options.accessKey();
    var records=document.getElementById('inventory-records'),status=document.getElementById('inventory-status');
    function clear(){validUntil=0;clearTimeout(expiryTimer);expiryTimer=null;records.replaceChildren();document.getElementById('inventory-forms').classList.add('hidden');document.getElementById('inventory-extra-records').replaceChildren();}
    function message(text){clear();var el=document.createElement('div');el.className='empty';el.textContent=text;records.append(el);status.textContent=text;}
    function render(data){
      clear();
      if(data.status!=='success'){message(data.message||'库存数量未知');return;}
      if(data.source!=='meiguanjia'||data.complete!==true||!Array.isArray(data.rows)||data.total!==data.rows.length||!Number.isFinite(Date.parse(data.updatedAt))||!Number.isFinite(Date.parse(data.validUntil))||Date.parse(data.updatedAt)>Date.now()||Date.parse(data.validUntil)<=Date.now())throw Error('库存完整性或有效期待核验，数量未知');
      var ids=new Set();
      data.rows.forEach(function(row){if(!row||typeof row.mgjProductId!=='string'||ids.has(row.mgjProductId)||typeof row.name!=='string'||!row.name.trim()||typeof row.unit!=='string'||!row.unit.trim()||!(row.quantity===null||typeof row.quantity==='string'&&row.quantity.length<=64&&/^-?\d+(?:\.\d+)?$/.test(row.quantity))||!(row.safetyStock===null||typeof row.safetyStock==='string'&&/^\d+(?:\.\d+)?$/.test(row.safetyStock))||![true,false,null].includes(row.lowStock))throw Error('库存字段待核验，数量未知');ids.add(row.mgjProductId);});
      validUntil=Date.parse(data.validUntil);
      status.textContent='来源更新时间：'+options.formatTime(data.updatedAt)+' · '+data.total+' 件商品';
      var wrap=document.createElement('div');wrap.className='mgj-inventory-table';wrap.style.overflowX='auto';
      var table=document.createElement('table');table.className='finance-table';table.style.width='100%';
      var head=table.createTHead().insertRow();['商品','美管加编号','数量','原单位','低库存提醒'].forEach(function(label){var th=document.createElement('th');th.textContent=label;head.append(th);});
      var body=table.createTBody();
      data.rows.forEach(function(row){var tr=body.insertRow();[row.name,row.mgjProductId,row.quantity===null?'未知':row.quantity,row.unit,row.lowStock===null?'待核验':row.lowStock?'低库存':'正常'].forEach(function(value,index){var td=tr.insertCell();td.dataset.label=['商品','美管加编号','数量','原单位','低库存提醒'][index];td.textContent=value;});});
      wrap.append(table);records.append(wrap);
      if(!data.rows.length){var empty=document.createElement('p');empty.textContent='来源已确认完整读取，未返回商品。';records.append(empty);}
      // Invalidate an open screen when the trusted snapshot expires, including cached tabs.
      expiryTimer=setTimeout(function(){options.setData(null);message('来源库存已过期，数量未知，请刷新读取');},Math.min(2147483647,Math.max(1,Date.parse(data.validUntil)-Date.now())));
    }
    async function load(){
      if(!options.isVisible())return;
      var current=++generation,context=options.begin();accessKey=options.accessKey();options.setData(null);message('正在读取美管加库存，数量待核验…');
      try{
        var data=await options.read(context);
        if(current!==generation||!options.isCurrent(context))return;
        if(!data||(context.storeId?data.storeId!==context.storeId:data.store!==context.store))throw Error('库存门店不匹配，数量未知');
        render(data);options.setData(data);
      }catch(error){if(current!==generation||!options.isCurrent(context))return;options.setData(null);message((error.message||'库存读取失败')+'；库存数量未知');}
    }
    function invalidate(){generation++;options.setData(null);message('门店或登录状态已变化，数量未知');}
    function checkAccess(){if(accessKey!==options.accessKey()){accessKey=options.accessKey();invalidate();}else if(validUntil&&validUntil<=Date.now()){options.setData(null);message('来源库存已过期，数量未知，请刷新读取');}}
    document.addEventListener('visibilitychange',checkAccess);root.addEventListener('focus',checkAccess);
    return {load:load,invalidate:invalidate,checkAccess:checkAccess};
  }
  root.ZysyrMgjInventory={create:create};
})(window);
