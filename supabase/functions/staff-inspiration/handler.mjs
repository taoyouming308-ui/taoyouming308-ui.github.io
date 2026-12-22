export function endpoint({origin,verify,read}) {
  return async req => {
    const headers = {'Cache-Control':'private, no-store','Vary':'Origin',
      'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'apikey,content-type',
      'Access-Control-Allow-Methods':'POST,OPTIONS'};
    const reply=(status,body={})=>Response.json(body,{status,headers});
    if (!origin || req.headers.get('origin')!==origin) return reply(403);
    if(req.method==='OPTIONS') return new Response(null,{status:204,headers});
    if(req.method!=='POST') return reply(405);
    try {
      const {session_token:token}=await req.json();
      if(typeof token!=='string'||!/^([a-f0-9-]{72})$/i.test(token)) return reply(401);
      const user=await verify(token);
      if(!user?.username || !user.store || !(Date.parse(user.expires_at)>Date.now())) return reply(401);
      const batch=await read();
      if(batch.id!=='EXTRA-20261222-S01-S50'||!Array.isArray(batch.rows)||batch.rows.length!==14) return reply(503);
      const seen=new Set();
      const rows=batch.rows.map(({label,group,source})=>{
        const url=new URL(source);
        if(!/^S(0[1-9]|[1-4][0-9]|50)$/.test(label)||seen.has(label)||seen.has(source)||
           url.username||url.password||!['https://beauty.hotpepper.jp','https://crea.bunshun.jp'].includes(url.origin)||
           !/^\/(?:slnH\d+\/style\/L\d+\.html|catalog\/style\/L\d+\.html|magazine\/\d+\/|articles\/-\/\d+)$/.test(url.pathname)) throw Error();
        seen.add(label);seen.add(source);
        return {label,group,source};
      });
      return reply(200,{id:batch.id,rows});
    } catch {return reply(503)}
  };
}

export function sessionVerifier(base,key,send=fetch) {
  return async token=>{
    const r=await send(base+'/functions/v1/employee-bookings-api',{
      method:'POST',headers:{apikey:key,'Content-Type':'application/json'},
      body:JSON.stringify({operation:'session',session_token:token}),
      redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)
    });
    if(!r.ok) return null;
    const data=await r.json();
    return data.error?null:data.user;
  };
}
