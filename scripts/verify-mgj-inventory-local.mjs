// Explicit local acceptance of private captures. Never installs a production trust root.
import fs from 'node:fs';
import path from 'node:path';
import {createVerifiedMgjInventoryReader} from '../supabase/functions/_shared/mgj-inventory-envelope.mjs';
import {readMgjInventory} from '../supabase/functions/_shared/mgj-inventory-read.mjs';
const args=process.argv.slice(2);if(args.length!==2||args[0]!=='--capture-dir')throw Error('explicit --capture-dir required');
const root=path.resolve(args[1]),trust=JSON.parse(fs.readFileSync(path.join(root,'lab-public.json'),'utf8'));
if(trust.productionTrustRoot!==false)throw Error('this acceptance command is laboratory-only');
const results=[];
for(const slug of ['ziyou','xiangli']){
 const file=path.join(root,slug+'-envelope.json');if(!fs.existsSync(file))continue;
 const envelope=JSON.parse(fs.readFileSync(file,'utf8'));
 const body=JSON.parse(Buffer.from(envelope.payload,'base64url').toString('utf8'));
 const store={id:body.storeId,company_id:body.companyId,status:'active'};
 const mapping={storeId:store.id,companyId:store.company_id,mgjShopId:body.mgjShopId,verified:true};
 const session={auth_account_id:'LABORATORY_ONLY_NOT_REAL_AUTH',operations_role:'finance',auth_store_records:[store]};
 const reader=createVerifiedMgjInventoryReader({keyId:trust.keyId,publicKey:trust.publicKey,readEnvelope:async()=>envelope});
 const observed=Date.parse(body.observedAt),replayTime=Number.isFinite(observed)?observed+1:Date.now();
 const projected=await readMgjInventory({session,store,mapping,reader,now:()=>replayTime});
 const current=await readMgjInventory({session,store,mapping,reader});
 if(projected.status==='success'){
  fs.writeFileSync(path.join(root,slug+'-projected.json'),JSON.stringify(projected),{mode:0o600});
  if(projected.rows.some(r=>Object.keys(r).some(k=>/cost|price|cookie|token/i.test(k))))throw Error('unallowlisted source field');
 }
 results.push({store:slug,replayStatus:projected.status,currentClockStatus:current.status,realAuthAcceptance:false,productionTrustRoot:false,
  readStartedAt:projected.readStartedAt,observedAt:projected.observedAt,
  rows:projected.rows.length,unknownQuantity:projected.rows.filter(r=>r.quantity===null).length,unknownUnit:projected.rows.filter(r=>r.unit===null).length,negativeStock:projected.rows.filter(r=>r.negativeStock).length});
}
const report={checkedAt:new Date().toISOString(),source:'private real captures',clockMode:'observation-time replay plus actual-current-clock expiry check',laboratoryOnly:true,realAuthAcceptance:false,productionDeployment:false,results};
fs.writeFileSync(path.join(root,'acceptance.json'),JSON.stringify(report,null,2),{mode:0o600});console.log(JSON.stringify(report));
