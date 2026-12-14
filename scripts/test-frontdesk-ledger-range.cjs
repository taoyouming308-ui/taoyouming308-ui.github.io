// Run the real ledger reader over a synthetic, paged PostgREST transport.
const assert = require('node:assert/strict');
const {stripTypeScriptTypes} = require('node:module');
const vm = require('node:vm');

module.exports = async function testLedgerRange(edge) {
  const session = {role:'staff', store:'测试店'};
  const dates = ['2026-10-31', ...['11','12'].flatMap(month =>
    Array.from({length:month==='11'?30:31}, (_,i) => '2026-'+month+'-'+String(i+1).padStart(2,'0'))
  ), '2027-01-01'].reverse();
  const fixtures = dates.flatMap(day => Array.from({length:34}, (_,i) => ({
    id:day+'-'+i, day, customer_phone:i===0?'13800001234':'13800000000', created_at:day+'T12:00:00Z'
  })));
  let reads=0, failPage=false;
  const ctx = vm.createContext({restRows:async path=>{
    reads++;
    const [table, query] = path.split('?');
    const column = {frontdesk_import_records:'visit_date',frontdesk_today_customers:'business_date'}[table];
    assert.ok(column);
    const params = new URLSearchParams(query);
    assert.equal(params.get('store'),'eq.测试店');
    assert.match(params.get('order'),/id\.asc$/);
    const offset=Number(params.get('offset')), limit=Number(params.get('limit'));
    assert.equal(params.getAll('limit').length,1);
    if(failPage && offset>0)throw Error('page failed');
    const filters=params.getAll(column), phone=params.get('customer_phone');
    if(phone)assert.equal(phone,'ilike.*1234');
    return fixtures.filter(({day,customer_phone})=>
      (!phone||customer_phone.endsWith('1234')) && filters.every(filter=>{
        const [op,value]=filter.split('.');
        return {gte:day>=value,lte:day<=value,eq:day===value}[op];
      })
    ).slice(offset,offset+limit).map(row=>({...row,[column]:row.day}));
  }});
  const source = ['cleanText','cleanPhone','selectedStore','withStore','readCustomerPages','ledgerDate','ledgerRecords'].map(name=>{
    const start=edge.indexOf('function '+name+'(');
    assert.ok(start>0,name);
    return edge.slice(edge.lastIndexOf('\n',start)+1,edge.indexOf('\n}',start)+2);
  }).join('\n');
  vm.runInContext(stripTypeScriptTypes(source),ctx);
  const read = args=>ctx.ledgerRecords({store:'其他店', ...args},session);
  for (const [from,to,days] of [
    ['2026-11-01','2026-11-10',10], ['2026-11-01','2026-11-30',30],
    ['2026-12-01','2026-12-31',31], ['2026-12-31','2027-01-01',2]
  ]) {
    const result=await read({date_from:from,date_to:to});
    assert.equal(result.date_from,from);assert.equal(result.date_to,to);
    assert.equal(result.business_date,'');
    assert.equal(result.imported_count,days*34);assert.equal(result.today_count,days*34);
    assert.equal(result.rows[0].business_date,to);assert.equal(result.rows.at(-1).business_date,from);
    assert.equal(new Set(result.rows.map(r=>r.row_type+r.record_id)).size,days*68);
  }
  const month={date_from:'2026-11-01',date_to:'2026-11-30'};
  assert.equal((await read({...month,phone_suffix:'1234'})).rows.length,60);
  assert.equal((await read({business_date:month.date_from})).rows.length,68);
  assert.equal((await read({})).rows.length,2000,'undated overview stays bounded');
  const before=reads;
  for(const invalid of [{date_from:month.date_from},{date_to:month.date_to},{...month,business_date:month.date_to},
    {...month,date_to:'2026-11-31'},{...month,date_to:'2026-10-30'},{...month,date_to:'2026-11-30x'}]){
    await assert.rejects(read(invalid),/日期/);
  }
  assert.equal(reads,before);
  failPage=true;
  await assert.rejects(read(month),/page failed/,'a failed page must not produce partial results');
};
