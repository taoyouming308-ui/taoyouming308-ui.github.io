window.initStaffInspiration = function(base,key,session){
  const box=document.querySelector('#staff-inspiration'), list=box.querySelector('div');
  let generation=0, timer;
  function clear(){
    generation++; clearTimeout(timer); list.replaceChildren(); box.open=false;
  }
  for(const name of ['staff-identity-changed','pagehide','storage']) window.addEventListener(name,clear);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clear()});
  new MutationObserver(()=>{if(!document.querySelector('#tab-showcase.active'))clear()})
    .observe(document.querySelector('#tab-showcase'),{attributes:true,attributeFilter:['class']});
  window.closeStaffInspiration=clear;
  box.ontoggle=async()=>{
    if(!box.open) return clear();
    const id=++generation, token=session()?.session_token;
    if(!token){list.textContent='请先在预约页登录员工账号';return}
    list.textContent='正在验证员工身份…';
    try{
      const r=await fetch(base+'/functions/v1/staff-inspiration',{
        method:'POST',cache:'no-store',redirect:'error',credentials:'omit',
        headers:{apikey:key,'Content-Type':'application/json'},
        body:JSON.stringify({session_token:token}),signal:AbortSignal.timeout(12000)
      });
      if(!r.ok) throw Error();
      const data=await r.json();
      if(generation!==id||!box.open||token!==session()?.session_token)return;
      list.textContent='待核参考 · 仅打开原站，未取得照片使用授权';
      for(const row of data.rows){
        const u=new URL(row.source);
        if(!['https://beauty.hotpepper.jp','https://crea.bunshun.jp'].includes(u.origin))continue;
        const a=document.createElement('a');
        a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';a.style.cssText='display:block;padding:12px 0;color:#174d50';
        a.textContent=row.label+' · '+row.group+' · '+u.hostname+' ↗';list.append(a);
      }
      timer=setTimeout(clear,60000);
    }catch{if(id===generation)list.textContent='暂不可用，请检查员工登录状态后重试'}
  };
};
