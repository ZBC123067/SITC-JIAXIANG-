import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDialogStore } from '../server/booking-dialog/store.mjs';
import { createDialogService } from '../server/booking-dialog/service.mjs';
import { createMockProvider } from '../server/booking-dialog/provider.mjs';
import { createWorker } from '../server/booking-dialog/worker.mjs';

const order='Book Jakarta to Shanghai, ETD 2099-01-08, 2 x 40HQ, dry cargo, commodity: furniture, gross weight 18 tons';
const zh='雅加达到上海，2099年1月8日，2个大柜，家具普货，毛重18吨';
const missing=[{path:'fields.hsCode',reason:{zh:'目的港申报需要',en:'Destination customs declaration'}},
  {path:'fields.packages',reason:{zh:'核实包装总件数',en:'Required for the packing list'}}];
async function fixture(t,options={}) {
  const store=await openDialogStore({encryptionKey:randomBytes(32)});
  t.after(()=>store.close());
  const provider=createMockProvider(options);
  let clock=Date.parse('2098-12-02T01:00:00Z'), serial=0;
  const deliveries=[];
  const channel={async send(target,text,id) { deliveries.push({target,text,id});return {id}; }};
  const bindings=['a','b'].map(sender_id=>({sender_id,channel:'wecom_kf',channel_account:'kf',region:'ID',account:'office',userId:'operator',version:'1',customer:sender_id}));
  const deps={tenant:'test',bindings,store,provider,now:()=>clock,channel};
  const service=createDialogService(deps);
  const worker=createWorker({...deps,service});
  const tick=(ms=1000)=>clock+=ms;
  const say=(text,sender_id='a',extra={})=>service.message({channel:'wecom_kf',channel_account:'kf',sender_id,text,
    sent_at:new Date(tick()).toISOString(),message_id:'m'+(++serial),...extra});
  async function drain(){
    for (let i=0;i<25;i++) if (!await worker.runOnce()) return;
    assert.fail('worker did not become idle');
  }
  async function confirm(text=order,yes='Confirm',user='a') {
    const review=await say(text,user);
    assert.equal(review.stage,'awaiting_confirmation',review.ask_content);
    await drain();
    const confirmed=await say(yes,user);
    assert.equal(confirmed.stage,'ready_to_submit',confirmed.ask_content);
    return confirmed.booking_payload;
  }
  const event=(p,status,props={})=>service.result({request_id:p.request_id,event_id:'e'+(++serial),revision:p.revision,status,...props});
  return {provider,service,worker,say,confirm,drain,deliveries,tick,event,channel,store,bindings};
}

test('only a delivered current review can create one submission. First receipt and later booking number stay separate',async t=>{
  const f=await fixture(t);
  await f.say(order);
  assert.equal((await f.say('yes')).stage,'awaiting_confirmation');
  await f.drain();
  assert.equal(f.deliveries.length,1);
  assert.equal(f.provider.calls.submit.length,0);
  const yes=await f.say('Confirm');
  const p=yes.booking_payload;
  assert.ok(p);
  assert.ok(!(await f.say('Confirm')).booking_payload);
  await f.drain();
  assert.equal(f.provider.calls.submit.length,1);
  assert.match(f.deliveries.at(-1).text,/Application.*EGBK.*\n.*IDJKT.*CNSHA.*2 × 40HC/s);
  assert.doesNotMatch(f.deliveries.at(-1).text,/BKSIT|订舱号/);
  f.tick(120000);
  await f.drain();
  assert.match(f.deliveries.at(-1).text,/Booking number.*BKSIT/);
  const before=f.deliveries.length;
  await f.event(p,'booking_number_issued',{booking_no:f.deliveries.at(-1).text.match(/BKSIT[A-Z0-9]+/)[0]});
  await f.drain();
  assert.equal(f.deliveries.length,before);
});

test('two customer bindings share an office without mixing receipts, drafts or messages',async t=>{
  const f=await fixture(t);
  const p=await f.confirm(zh,'确认');
  await f.drain();
  const application=f.deliveries.at(-1).text.match(/EGBK[A-Z0-9]+/)[0];
  assert.match(f.deliveries.at(-1).text,/订舱已提交，后续确认信息将另行通知/);
  await f.confirm(order.replace('18 tons','15000 kg'),'yes','b');
  await f.drain();
  await f.say('我要订舱，雅加达到宁波');
  await f.drain();
  await f.event(p,'booking_number_issued',{application_no:application,booking_no:'BKSITDEMO55'});
  await f.drain();
  assert.equal(f.deliveries.at(-1).target.sender_id,'a');
  assert.match(f.deliveries.at(-1).text,/正式订舱号.*BKSITDEMO55/);
  assert.equal((await f.say('2099-02-02')).slots.fields.pod,'CNNGB');
  assert.doesNotMatch(JSON.stringify(f.deliveries.filter(x=>x.target.sender_id==='b')),/BKSITDEMO55/);
});

test('business supplementation asks one reason per line, keeps leading zeros, confirms again, and only supplements the original',async t=>{
  const f=await fixture(t,{submitResult:{status:'needs_info',application_no:'EGBKDEMO8',missing}});
  const p=await f.confirm();
  await f.drain();
  const question=f.deliveries.at(-1).text;
  assert.match(question,/1\. HS code.*6.*Destination customs declaration\n2\. Number of packages.*Required for the packing list/);
  assert.doesNotMatch(question,/\p{Script=Han}/u);
  assert.ok(!(await f.say('confirm')).booking_payload);
  await f.say('HS Code: 012345, packages: 12');
  await f.drain();
  assert.match(f.deliveries.at(-1).text,/EGBKDEMO8/);
  const updated=await f.say('confirm');
  assert.equal(updated.booking_payload.operation,'supplement');
  assert.equal(updated.booking_payload.original.request_id,p.request_id);
  assert.equal(updated.slots.fields.hsCode,'012345');
  await f.drain();
  assert.equal(f.provider.calls.submit.length,1);
  assert.equal(f.provider.calls.supplement.length,1);
});

test('unknown write outcome and a lost response trigger only a readback, never another submit',async t=>{
  const f=await fixture(t,{loseResponse:true});
  await f.confirm();
  await f.drain();
  assert.match(f.deliveries.at(-1).text,/verif|check/i);
  f.tick(180000);
  await f.drain();
  assert.equal(f.provider.calls.submit.length,1);
  assert.equal(f.provider.calls.lookup.length,1);
  assert.match(f.deliveries.at(-1).text,/Booking submitted/);
});

test('a durable reservation left after a crash cannot be dispatched a second time',async t=>{
  const f=await fixture(t);
  const p=await f.confirm();
  await f.store.transaction(async tx=>{
    const r=await tx.get('request',p.request_id);
    await tx.put('request',p.request_id,{...r,status:'sending'});
  });
  await f.drain();
  f.tick(90000);
  await f.drain();
  assert.equal(f.provider.calls.submit.length,0);
  assert.equal(f.provider.calls.lookup.length,1);
});

test('a rejected request reports the actual cause, duplicate callbacks and a different revision are blocked',async t=>{
  const f=await fixture(t,{submitResult:{status:'failed',reason:{zh:'舱位已满',en:'Space unavailable'}}});
  const p=await f.confirm();
  await f.drain();
  assert.match(f.deliveries.at(-1).text,/Space unavailable/);
  assert.doesNotMatch(f.deliveries.at(-1).text,/Booking submitted/);
  await assert.rejects(f.event(p,'submitted',{revision:p.revision+1}),{status:409});
  await assert.rejects(f.event(p,'submitted',{booking_no:'BKSITFOREIGN'}),{status:409});
  await f.drain();
  assert.doesNotMatch(JSON.stringify(f.deliveries),/BKSITFOREIGN/);
});

test('no write after reassignment, revised voyage, or a duplicate booking for the same company',async t=>{
  const f=await fixture(t);
  await f.confirm();
  f.bindings[0].version='2';
  await f.drain();
  assert.equal(f.provider.calls.submit.length,0);
  const g=await fixture(t);
  await g.confirm();
  g.provider.search=async()=>({sailings:[]});
  await g.drain();
  assert.equal(g.provider.calls.submit.length,0);
  const h=await fixture(t);
  await h.confirm();
  await h.drain();
  await h.say(order,'b');
  await h.drain();
  const repeated=await h.say('confirm','b');
  assert.ok(!repeated.booking_payload);
  assert.equal(repeated.stage,'human');
  await h.drain();
  assert.equal(h.provider.calls.submit.length,1);
});

test('notification failure retries only the notification and requires a delivery acknowledgement for review',async t=>{
  const f=await fixture(t);
  await f.confirm();
  const send=f.channel.send;
  f.channel.send=async()=>{throw Error('offline');};
  await f.drain();
  assert.equal(f.provider.calls.submit.length,1);
  f.channel.send=send;
  f.tick(10000);
  await f.drain();
  assert.equal(f.provider.calls.submit.length,1);
  assert.match(f.deliveries.at(-1).text,/Booking submitted/);
});

test('late material request never overwrites a second draft, returning preserves the new port',async t=>{
  const f=await fixture(t);
  const initial=await f.confirm();
  await f.drain();
  const app=f.deliveries.at(-1).text.match(/EGBK[A-Z0-9]+/)[0];
  await f.say('新订舱，雅加达到宁波，1个小柜');
  await f.drain();
  await f.event(initial,'needs_info',{application_no:app,missing});
  await f.drain();
  assert.match(f.deliveries.at(-1).text,/supplement EGBK/);
  const switched=await f.say('supplement '+app);
  assert.equal(switched.slots.fields.pod,'CNSHA');
  await f.say('HS code 021356, 30 packages');
  await f.drain();
  const updated=await f.say('Confirm');
  assert.equal(updated.booking_payload.original.reference,app);
  await f.drain();
  const back=await f.say('2099-01-21');
  assert.equal(back.slots.fields.pod,'CNNGB');
  assert.equal(back.slots.containers[0].type,'20GP');
});

test('a cancellation or unrelated modification while supplementing never creates another application',async t=>{
  const f=await fixture(t,{submitResult:{status:'needs_info',application_no:'EGBKDEMO8',missing}});
  await f.confirm();
  await f.drain();
  const stop=await f.say('change quantity to 7');
  assert.equal(stop.stage,'human');
  assert.equal(stop.slots.containers[0].quantity,'2');
  await f.say('confirm');
  await f.drain();
  assert.equal(f.provider.calls.submit.length,1);
  assert.equal(f.provider.calls.supplement.length,0);
});

test('confirmation quoting a superseded review and a confirmation delivered after 24 hours are invalid',async t=>{
  const f=await fixture(t);
  await f.say(order);
  await f.drain();
  const first=f.deliveries[0].id;
  await f.say('改成3个大柜');
  await f.drain();
  assert.equal((await f.say('确认','a',{reply_to:first})).stage,'awaiting_confirmation');
  await f.drain();
  f.tick(86401000);
  assert.equal((await f.say('确认')).stage,'awaiting_confirmation');
  await f.drain();
  assert.equal(f.provider.calls.submit.length,0);
});

test('late receipt after a different customer is assigned to the channel never leaks a previous number',async t=>{
  const f=await fixture(t);
  const p=await f.confirm();
  await f.drain();
  await f.event(p,'booking_number_issued',{booking_no:'BKSITOTHER'});
  f.bindings[0].customer='someone-else';
  await f.drain();
  assert.doesNotMatch(JSON.stringify(f.deliveries),/BKSITOTHER/);
});

test('a callback cannot regress the request, select a different recipient or insert a fake reference',async t=>{
  const f=await fixture(t);
  const p=await f.confirm();
  await f.drain();
  await assert.rejects(f.event(p,'submitted',{application_no:'BKSITWRONG'}),{status:400});
  await assert.rejects(f.event(p,'submitted',{application_no:'EGBKWRONG'}),{status:409});
  await assert.rejects(f.event(p,'failed',{reason:'password=hello'}),{status:400});
  const first=await f.event(p,'booking_number_issued',{booking_no:'BKSITNEW',event_id:'unique',sender_id:'b'});
  assert.equal(first.stage,'submitted');
  assert.equal((await f.event(p,'booking_number_issued',{booking_no:'BKSITNEW',event_id:'unique'})).duplicate,true);
  await f.drain();
  assert.equal(f.deliveries.at(-1).target.sender_id,'a');
});
