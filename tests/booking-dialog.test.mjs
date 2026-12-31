import test from 'node:test';
import assert from 'node:assert/strict';
import { advance } from '../server/booking-dialog/dialog.mjs';

const date = '2099-01-08';
const thai = '林查班到上海，2099年1月8日开，两个大柜，家具普货，整票毛重18吨。';
const english =
  'Book Jakarta to Shanghai, ETD 2099-01-08, 2 x 40HQ, dry cargo, commodity: furniture, gross weight 18 tons';
const bindings = ['TH', 'ID', 'MY'].map((region) => ({
  region,
  account: 'office-' + region,
  userId: 'operator-' + region,
}));
function chat(overrides = {}) {
  const state = {};
  let time = Date.parse('2098-12-22T01:00Z');
  const context = {
    bindings,
    provider: {
      async search(query, actor) {
        assert.ok(actor.userId.startsWith('operator-'));
        return {
          sailings: [
            { ...query, id: 'route-1', etd: query.startDate, vessel: 'DEMO', voyage: '001N', bookable: true,
              status: 'Space', bookingEnabled: true },
          ],
        };
      },
    },
    ...overrides,
  };
  return {
    state,
    async say(text, delivered = true) {
      if (delivered && state.stage === 'awaiting_confirmation') {
        state.delivered = { revision: state.revision, at: time, id: 'sent' };
      }
      time += 1000;
      return advance(state, { text, sent_at: new Date(time).toISOString() }, { ...context, now: time });
    },
  };
}
const lines = (turn) => turn.ask_content.split('\n').filter((line) => /^\d+[.)] /.test(line));

test('customer language controls the reply, each missing item has its own short line', async () => {
  const { say } = chat();
  const start = await say('我要订舱');
  assert.deepEqual(lines(start), ['1. 起运港', '2. 最终目的港', '3. 希望开航日期']);
  const next = await say('I want to book a shipment');
  assert.deepEqual(lines(next), ['1. Port of loading', '2. Final destination port', '3. Preferred departure date']);
  const codes = await say('IDJKT → CNSHA');
  assert.doesNotMatch(codes.ask_content, /\p{Script=Han}/u);
  assert.equal(codes.slots.fields.pod, 'CNSHA');
  const zh = await say('希望2099年1月8日开');
  assert.match(zh.ask_content, /箱型/);
  assert.equal(zh.slots.requested_etd, date);
  assert.equal(lines(zh).length, 3);
});

test('Thai conversational data merges, defaults, re-reviews edits and only then creates a payload', async () => {
  const { say } = chat();
  const turn = await say(thai);
  assert.equal(turn.slots.fields.grossWeight, '18000');
  assert.equal(turn.missing_required.length, 6);
  assert.equal(turn.slots.fields.pol, 'THLCH');
  assert.deepEqual(turn.slots.containers, [{ type: '40HC', quantity: '2', cargoType: 'DRY' }]);
  assert.match(turn.ask_content, /40HC/);
  assert.equal(lines(turn).length, 3);
  assert.match(lines(turn)[2], /实际发货人/);
  const people = await say('发货人 Siam Home，实际发货人相同，收货人 Shanghai Home。');
  assert.equal(people.slots.fields.actualShipper, 'Siam Home');
  assert.equal(lines(people).length, 2);
  const review = await say('纸箱，预付。');
  assert.equal(review.stage, 'awaiting_confirmation');
  assert.equal(review.need_ask, true);
  assert.deepEqual(review.missing_required, []);
  for (const content of [
    'DEMO',
    '001N',
    '2099-01-08',
    'Siam Home',
    'Shanghai Home',
    'CTNS',
    'CY-CY',
    'NIL',
    '以上是本次订舱的完整信息，请回复‘确认’提交；如需修改，请直接指出要改的项。',
  ]) {
    assert.ok(review.ask_content.includes(content), content);
  }
  const edit = await say('可以，改成3个大柜，整票毛重还是18吨。');
  assert.equal(edit.intent, 'modify_booking');
  assert.equal(edit.stage, 'awaiting_confirmation');
  assert.ok(!edit.booking_payload);
  const result = await say('确认');
  assert.equal(result.intent, 'confirm_booking');
  assert.equal(result.stage, 'ready_to_submit');
  assert.equal(result.need_ask, false);
  assert.equal(result.booking_payload.slots.containers[0].quantity, '3');
  assert.equal(result.booking_payload.slots.fields.grossWeight, '18000');
  assert.equal(result.booking_payload.account, 'office-TH');
  assert.equal(result.booking_payload.revision, edit.revision);
  assert.ok(!(await say('确认')).booking_payload);
});

test('English review and replies stay English. No early, negative or undelivered confirmation', async () => {
  const { say } = chat();
  assert.ok(!(await say('confirm')).booking_payload);
  const turn = await say(english);
  assert.deepEqual(turn.missing_required, []);
  assert.equal(turn.slots.fields.pol, 'IDJKT');
  assert.equal(turn.slots.fields.grossWeight, '18000');
  assert.match(turn.ask_content, /Reply ‘Confirm’/);
  assert.doesNotMatch(turn.ask_content, /\p{Script=Han}/u);
  assert.ok(!(await say('Yes', false)).booking_payload);
  assert.ok(!(await say("Don't confirm")).booking_payload);
  const edit = await say('Change gross weight to 19500 kg');
  assert.equal(edit.slots.fields.grossWeight, '19500');
  assert.equal((await say('Confirm')).stage, 'ready_to_submit');
});

test('multiple box types, exact code, ambiguous port and valid quantities', async () => {
  const { say } = chat();
  const start = await say('巴生港到上海，2×40HQ + 1×20GP，普货');
  assert.match(start.ask_content, /巴生北港.*巴生西港/);
  assert.equal(start.slots.containers.length, 2);
  const better = await say('起运港改为巴生西港，2099年1月8日，货描家具，总毛重1000公斤');
  assert.equal(better.slots.fields.pol, 'MYWSP');
  assert.equal(better.stage, 'awaiting_confirmation');
  const correction = await say('第二行改成3个20GP');
  assert.deepEqual(
    correction.slots.containers.map((x) => x.quantity),
    ['2', '3']
  );
  assert.equal((await say('第二行数量改成0')).stage, 'collecting');
});

test('short answers, cargo conditions, reefer vs NOR, bad date and no assumed DRY', async () => {
  const { say } = chat();
  assert.ok(
    (await say('雅加达到宁波，2099-02-30，1x40RF，货描冷冻鱼，毛重3000kg')).missing_required.includes('requested_etd')
  );
  const cold = await say('开航日期改为2099-01-08，运行制冷');
  assert.ok(cold.missing_required.includes('cargo.reefer.ventilation'));
  assert.equal((await say('温度-18℃，通风关闭')).stage, 'awaiting_confirmation');
  const nor = await say('改为冻代干');
  assert.equal(nor.stage, 'awaiting_confirmation');
  assert.equal(nor.slots.cargo.reeferMode, 'NOR');
  const plain = chat();
  const cargo = await plain.say('雅加达到上海，2099-01-08，2×40HC，货描家具，毛重10000公斤');
  assert.ok(cargo.missing_required.includes('cargo.type'));
  assert.equal((await plain.say('普货')).stage, 'awaiting_confirmation');
});

test('DG, SOC, special and hanging requirements follow the active sections', async () => {
  const dg = await chat().say('林查班到上海，危险品 UN 0123，IMO Class 3，1×20GP');
  for (const key of ['cargo.dg.0.flashPoint', 'cargo.dg.0.netWeight', 'attachments.msds'])
    assert.ok(dg.missing_required.includes(key), key);
  const soc = await chat().say('林查班到上海，普货，SOC 双程，1x20GP');
  assert.ok(soc.missing_required.includes('cargo.soc.0.contactPerson'));
  assert.ok(soc.missing_required.includes('cargo.soc.0.fullEmptyType'));
  const fr = await chat().say('雅加达到宁波，1x40FR，特种箱');
  assert.ok(fr.missing_required.includes('cargo.special.0.length'));
  const hanger = await chat().say('雅加达到宁波，挂衣箱');
  assert.ok(hanger.missing_required.includes('cargo.hanging.0.quantity'));
});

test('multiple bookable sails require a choice, unavailable sailings cannot be confirmed', async () => {
  const rows = [false, true, true].map((bookable, i) => ({
    bookable,
    status: bookable ? 'Space' : 'No Space',
    bookingEnabled: bookable,
    id: String(i),
    vessel: 'SEA ' + i,
    voyage: '001N',
    etd: date,
    mode: 'direct',
  }));
  const { say } = chat({
    provider: { search: async (query) => ({ sailings: rows.map((row) => ({ ...query, ...row })) }) },
  });
  const turn = await say(english);
  assert.ok(turn.missing_required.includes('route'));
  assert.doesNotMatch(turn.ask_content, /SEA 0/);
  assert.match(turn.ask_content, /SEA 2/);
  const choice = await say('2');
  assert.equal(choice.slots.route.id, '2');
  assert.equal(choice.stage, 'awaiting_confirmation');
});

test('a transshipment port that repeats the final port neither forces a transfer nor shows in the review', async () => {
  const queries = [];
  const provider = {
    async search(query) {
      queries.push([query.mode, query.transitPort]);
      return { sailings: [{ ...query, id: 'route-1', etd: query.startDate, vessel: 'DEMO', voyage: '001N', bookable: true,
        status: 'Space', bookingEnabled: true }] };
    },
  };
  const direct = await chat({ provider }).say(english + '\nPOT: SHANGHAI');
  assert.equal(direct.stage, 'awaiting_confirmation');
  assert.equal(direct.slots.route.mode, 'direct');
  assert.match(direct.ask_content, /DEMO 001N 2099-01-08 Direct/);
  assert.doesNotMatch(direct.ask_content, /Transshipment port/);
  // Another port still asks for a transfer, and the customer picks the sailing.
  const transfer = await chat({ provider }).say(english + '\nPOT: HONG KONG');
  assert.deepEqual(transfer.missing_required, ['route']);
  assert.deepEqual(queries, [['direct', undefined], ['transfer', 'HKHKG']]);
});

test('explicit cancellation, human handoff, consecutive dissatisfaction and unrelated text', async () => {
  assert.equal((await chat().say('What is the weather?')).ask_content, '');
  const { say } = chat();
  await say('我要订舱');
  assert.equal((await say('怎么又错了')).stage, 'collecting');
  assert.equal((await say('还是不对')).intent, 'human');
  assert.equal((await chat().say('Please transfer to a human')).stage, 'human');
  const cancelled = await chat().say('取消订舱');
  assert.equal(cancelled.stage, 'cancelled');
  assert.equal(cancelled.need_ask, false);
  assert.equal((await chat({ bindings: [] }).say(english)).stage, 'human');
});

test('plain port names can be sent one at a time and an English sender stays English through numeric answers', async () => {
  const { say } = chat();
  await say('Please book a container');
  assert.equal((await say('Jakarta')).slots.fields.pol, 'IDJKT');
  assert.equal((await say('Shanghai')).slots.fields.pod, 'CNSHA');
  await say('2099-01-08');
  await say('40HC');
  const qty = await say('2');
  assert.equal(qty.slots.containers[0].quantity, '2');
  assert.doesNotMatch(qty.ask_content, /\p{Script=Han}/u);
  assert.ok((await say('dry cargo')).missing_required.includes('fields.commodity'));
  await say('furniture');
  const review = await say('18000');
  assert.equal(review.stage, 'awaiting_confirmation');
  assert.doesNotMatch(review.ask_content, /\p{Script=Han}/u);
});

test('a repeated date, a negative instruction or an unparsed correction cannot silently retain approval', async () => {
  const { say } = chat();
  await say(english);
  const revised = await say('改成3柜');
  assert.equal(revised.slots.containers[0].quantity, '3');
  assert.equal((await say('改成之前那个船')).stage, 'human');
  const alt = chat();
  await alt.say(english);
  assert.ok(!(await alt.say('do not submit')).booking_payload);
  const vague = await chat().say('林查班到上海，2099年1月1日或2099年1月4日，1个大柜');
  assert.ok(vague.stage === 'human' || vague.missing_required.includes('requested_etd'));
});

test('labelled shipment information is supported in one message including explicit overrides', async () => {
  const { say } = chat();
  const data = await say(
    'POL: THLCH\nPOD: CNSHA\nETD: 2099-01-08\nContainer: 40HQ\nQTY: 2\nCargo Type: DRY\nCommodity: FURNITURE\nGross Weight: 18000 KGS\nPackage Type: CTNS\nPay Type: PP\nShipper: ABC LTD\nActual Shipper: ABC LTD\nConsignee: XYZ LTD\nHS Code: 012345\nTransport Terms: CY-CY'
  );
  assert.equal(data.stage, 'awaiting_confirmation');
  assert.equal(data.slots.fields.hsCode, '012345');
  assert.equal(data.slots.fields.commodityName, 'FURNITURE');
  const next = await say('货描改为椅子');
  assert.equal(next.slots.fields.commodityName, '椅子');
  await say('品名改成OFFICE CHAIR');
  assert.equal((await say('货描改成木椅')).slots.fields.commodityName, 'OFFICE CHAIR');
});

test('missing type and quantity appear separately, and changing quantity never treats kg as boxes', async () => {
  const { say } = chat();
  let r = await say('Book Jakarta to Shanghai, ETD 2099-01-08, commodity: chairs, dry cargo, gross weight 1200 kg');
  assert.match(lines(r)[0], /Container type/);
  assert.match(lines(r)[1], /Container count/);
  r = await say('2 x 40HC');
  assert.equal(r.stage, 'awaiting_confirmation');
  r = await say('change weight to 3000 kg');
  assert.equal(r.slots.containers[0].quantity, '2');
  assert.equal(r.slots.fields.grossWeight, '3000');
});

test('a quantity-only reply cannot be confused with a missing HS code. A missing route is not successful', async () => {
  const { say } = chat({ provider: { search: async () => ({ sailings: [] }) } });
  const r = await say(english);
  assert.match(r.ask_content, /No bookable sailing/);
  assert.ok(!(await say('confirm')).booking_payload);
  const literal = await chat().say('雅加达到上海，2099年1月8日，2x40HC，普货，品名椅子，毛重每柜5吨');
  assert.ok(literal.missing_required.includes('fields.grossWeight'));
});

test('short replies in different languages update the latest explicit language, never the sender identity', async () => {
  const { say } = chat();
  await say('I need to book a shipment');
  await say('IDJKT');
  const cn = await say('上海');
  assert.match(cn.ask_content, /日期/);
  const en = await say('Please change the destination to Ningbo');
  assert.equal(en.slots.fields.pod, 'CNNGB');
  assert.doesNotMatch(en.ask_content, /\p{Script=Han}/u);
});

test('the customer sees a short recap and one precise missing field per line in the active language', async () => {
  const { say } = chat();
  const first = await say(thai);
  assert.equal(
    first.ask_content.split('\n')[0],
    '已记下 林查班 → 上海 · 2099-01-08 · 2 × 40HC · 家具 · 普货 · 18,000 kg'
  );
  const englishFirst = await say('Please change the shipper to Siam Home');
  assert.deepEqual(lines(englishFirst), [
    '1. Consignee’s full company name',
    '2. Actual shipper’s full name (or “same as shipper”)',
    '3. Package type (cartons, pallets, etc.)',
  ]);
  assert.equal(englishFirst.slots.fields.shipper, 'Siam Home');
  const next = await say('实际发货人同发货人，收货人 ABC Global');
  assert.deepEqual(lines(next), ['1. 包装类型（如纸箱、托盘）', '2. 运费付款方式（预付或到付）']);
  assert.doesNotMatch((await say('CTNS, PP')).ask_content, /Review your booking/);
});

test('neutral codes and dates preserve language, English instructions around Chinese ports take precedence', async () => {
  const { say } = chat();
  const message = await say('Please book from 林查班 to 上海');
  assert.doesNotMatch(message.ask_content, /\p{Script=Han}/u);
  assert.match((await say('20GP')).ask_content, /Container count/);
  assert.match((await say('2027-01-21')).ask_content, /departure date/);
  const zh = await say('订舱，改为明天开');
  assert.match(zh.ask_content, /箱量/);
  const neutral = await say('2 x 20GP, 1000 KGS');
  assert.match(neutral.ask_content, /货物/);
  assert.equal((await say('CANCEL')).ask_content, 'This booking conversation has been cancelled.');
});

test('an HS code and an ISO date are never mixed up with another missing field', async () => {
  const { say } = chat();
  const r = await say(
    'Book Jakarta to Shanghai ETD 2099-01-08 40HC, dry cargo, commodity: chairs, gross weight 2500 kg'
  );
  assert.ok(r.missing_required.includes('containers.0.quantity'));
  const revised = await say('HS code 94036090');
  assert.equal(revised.slots.requested_etd, date);
  assert.equal(revised.slots.fields.hsCode, '94036090');
  assert.equal((await say('2')).stage, 'awaiting_confirmation');
});

test('unverified dangerous goods attachments are explicitly named and sent for manual verification', async () => {
  const { say, state } = chat();
  await say('Book Jakarta to Shanghai, DG UN 0123, IMO Class 3, 1x20GP');
  const next = await say('I already sent MSDS');
  assert.equal(next.stage, 'human');
  assert.ok(state.unresolved.includes('attachments.msds'));
  assert.match(next.ask_content, /\n1\. MSDS/);
  assert.doesNotMatch(next.ask_content, /\p{Script=Han}/u);
  assert.ok(!(await say('Confirm')).booking_payload);
});

test('container count can be given before type and quoted corrections keep other rows', async () => {
  const { say } = chat();
  const r = await say('我要订舱，雅加达到上海，2099-01-08，两个柜，普货，货描椅子，毛重5000公斤');
  assert.deepEqual(lines(r), ['1. 箱型（如 20GP、40HC）']);
  assert.equal((await say('40 尺高柜')).stage, 'awaiting_confirmation');
  const en = await chat().say('Book Jakarta to Shanghai, 2 containers, dry cargo');
  assert.equal(en.slots.containers[0].quantity, '2');
  assert.ok(!en.missing_required.includes('containers.0.quantity'));
});

test('off-topic messages cannot become cargo or initiate a booking through a quantity alone', async () => {
  const { say } = chat();
  assert.equal((await say('How much is 12 kg?')).ask_content, '');
  await say('Book Jakarta to Shanghai, ETD 2099-01-08, 2x40HC, dry cargo, gross weight 18 tons');
  const off = await say('tell me a joke');
  assert.ok(off.missing_required.includes('fields.commodity'));
  assert.equal(off.slots.fields.commodity, undefined);
  assert.ok(!(await say('Please do not submit')).booking_payload);
});

test('an ambiguous edit of multiple container lines can be resolved by row number without losing the value', async () => {
  const { say } = chat();
  const first = await say(english.replace('2 x 40HQ', '2 x 40HQ + 1 x 20GP'));
  assert.equal(first.stage, 'awaiting_confirmation');
  const pick = await say('change quantity to 4');
  assert.deepEqual(lines(pick), ['1. Container row to change (1–2)']);
  const row = await say('2');
  assert.deepEqual(
    row.slots.containers.map((x) => x.quantity),
    ['2', '4']
  );
  assert.equal(row.stage, 'awaiting_confirmation');
  assert.ok(!row.booking_payload);
});

test('a relative date provided with a Malaysian port uses the regional calendar even at midnight', async () => {
  const state = {};
  const now = Date.parse('2098-12-31T16:15:00Z');
  const result = await advance(
    state,
    { text: '明天开，巴生西港到上海，2个大柜' },
    {
      bindings,
      provider: {
        async search() {
          return { sailings: [] };
        },
      },
      now,
    }
  );
  assert.equal(result.slots.requested_etd, '2099-01-02');
});

test('a negative change does not replace the last known order, and acceptance is never inferred', async () => {
  const { say } = chat();
  await say(english);
  const stop = await say('不要改成3个大柜');
  assert.equal(stop.slots.containers[0].quantity, '2');
  assert.ok(!stop.booking_payload);
});

test('bilingual customers can give several labelled fields on one line without swapping POL and POD', async () => {
  const zh = await chat().say(
    '起运港：林查班 目的港：上海 开航日期：2099-01-08 箱型：40HQ 箱量：2 货物描述：家具 货物属性：普货 毛重：18000kg'
  );
  assert.equal(zh.slots.fields.pol, 'THLCH');
  assert.equal(zh.slots.fields.pod, 'CNSHA');
  assert.equal(zh.slots.fields.commodity, '家具');
  assert.deepEqual(zh.slots.containers, [{ type: '40HC', quantity: '2', cargoType: 'DRY' }]);
  assert.match(lines(zh)[0], /发货人/);
  const en = await chat().say(
    'Please book POL: IDJKT POD: CNSHA ETD: 2099-01-08 Container: 40HQ Qty: 2 Cargo type: dry Commodity: furniture Gross weight: 18 tons'
  );
  assert.equal(en.stage, 'awaiting_confirmation', en.ask_content);
  assert.equal(en.slots.fields.grossWeight, '18000');
  assert.doesNotMatch(en.ask_content, /\p{Script=Han}/u);
});

test('English dates, spelled-out high cubes and company suffixes survive a booking conversation', async () => {
  const { say } = chat();
  const turn = await say(
    'I need two 40-foot high cube containers from Laem Chabang to Shanghai, January 8, 2099, dry cargo, commodity: chairs, 18 tons'
  );
  assert.equal(turn.slots.requested_etd, date);
  assert.deepEqual(turn.slots.containers, [{ type: '40HC', quantity: '2', cargoType: 'DRY' }]);
  assert.match(lines(turn)[0], /Shipper/);
  const holder = await say(
    'Shipper: ABC Trading Co., Ltd.; actual shipper: same as shipper; consignee: SEA Home, Inc.'
  );
  assert.equal(holder.slots.fields.shipper, 'ABC Trading Co., Ltd.');
  assert.equal(holder.slots.fields.actualShipper, 'ABC Trading Co., Ltd.');
  assert.equal(holder.slots.fields.consignee, 'SEA Home, Inc.');
  const review = await say('Cartons, freight prepaid');
  assert.equal(review.stage, 'awaiting_confirmation');
  assert.match(review.ask_content, /SEA Home, Inc\./);
  assert.doesNotMatch(review.ask_content, /\p{Script=Han}/u);
});

test('three short answers to cargo questions do not cause repeated questions in either language', async () => {
  for (const [request, details, name] of [
    ['我要订舱，雅加达到上海，2099-01-08，40尺高柜两个', '家具，普货，18吨', '家具'],
    ['Book Jakarta to Shanghai, ETD 2099-01-08, two 40ft high cubes', 'dry cargo, chairs, 18,000 kg', 'chairs'],
  ]) {
    const { say } = chat();
    const first = await say(request);
    assert.equal(first.slots.containers[0]?.quantity, '2');
    assert.ok(!first.missing_required.includes('containers.0.type'));
    const next = await say(details);
    assert.equal(next.slots.fields.commodity, name);
    assert.equal(next.stage, 'awaiting_confirmation');
  }
});

test('explicit dry cargo and any dangerous goods declaration are never confirmable together', async () => {
  for (const text of [
    '雅加达到上海，2099年1月8日，2个大柜，货描家具，普货，UN 0123，毛重18吨',
    english.replace('dry cargo', 'dry cargo with IMO Class 3'),
    english.replace('dry cargo', 'general cargo, UN 0123, non-hazardous'),
    english.replace('dry cargo', 'dry cargo and dangerous goods'),
  ]) {
    const { say } = chat();
    const r = await say(text);
    assert.equal(r.stage, 'human', text);
    assert.ok(!(await say('Confirm')).booking_payload);
  }
  const dg = chat();
  await dg.say('Book Jakarta to Shanghai, DG UN 0123, IMO Class 3, 1x20GP');
  assert.equal((await dg.say('change to dry cargo')).stage, 'human');
});

test('weights per box are not totals even with a suffix or in a separate clause', async () => {
  for (const description of [
    'gross weight 18 tons each',
    'gross weight 18 tons/container',
    '18t per box',
    '毛重18吨/柜',
    '每个集装箱18吨',
    '18吨每箱',
    '18吨，按每柜',
    '18 tons, per container',
  ]) {
    const { say } = chat();
    const r = await say(english.replace('gross weight 18 tons', description));
    assert.ok(r.missing_required.includes('fields.grossWeight'), description);
    assert.ok(!r.slots.fields.grossWeight);
    assert.equal((await say('Total gross weight: 36000 kg')).stage, 'awaiting_confirmation');
  }
});

test('a per-container correction clears an earlier total and dates may include spaces', async () => {
  const { say } = chat();
  const review = await say('雅加达到上海，2099 年 1 月 8 日开，2个大柜，家具普货，毛重18吨');
  assert.equal(review.slots.requested_etd, date);
  assert.equal(review.stage, 'awaiting_confirmation');
  const correction = await say('改成3个大柜，每柜18吨');
  assert.equal(correction.stage, 'collecting');
  assert.ok(correction.missing_required.includes('fields.grossWeight'));
  assert.ok(!correction.slots.fields.grossWeight);
  const total = await say('整票毛重 54 吨');
  assert.equal(total.slots.fields.grossWeight, '54000');
  assert.equal(total.stage, 'awaiting_confirmation');
});

test('changing one container from an old quantity to a new one never silently adds them together', async () => {
  for (const msg of ['Confirm, change 2 x 40HC to 3 x 40HC', '确认，2个大柜改为3个大柜']) {
    const { say } = chat();
    await say(english);
    const updated = await say(msg);
    assert.equal(updated.stage, 'awaiting_confirmation');
    assert.ok(!updated.booking_payload);
    assert.deepEqual(
      updated.slots.containers.map((c) => c.quantity),
      ['3']
    );
    const ok = await say('Confirm');
    assert.equal(ok.booking_payload.slots.containers.length, 1);
  }
});

test('an explicit POL correction is not a second route and changes the booking region', async () => {
  for (const msg of [
    '确认，起运港由雅加达改到林查班',
    'Confirm, change port of loading from Jakarta to Laem Chabang',
  ]) {
    const { say } = chat();
    await say(english);
    const updated = await say(msg);
    assert.equal(updated.stage, 'collecting');
    assert.equal(updated.slots.fields.pol, 'THLCH');
    assert.equal(updated.slots.fields.pod, 'CNSHA');
    assert.equal(updated.slots.region, 'TH');
    assert.ok(updated.missing_required.includes('fields.consignee'));
    assert.ok(!updated.booking_payload);
  }
});

test('neutral weight, customs, UN and equipment codes are case insensitive and preserve the prior language', async () => {
  const { say } = chat();
  await say('我要订舱');
  for (const code of ['2 x 40HC, 12000 kg', 'HS Code 123456', 'ETD 2099-01-08', 'idjkt → cnsha', '40hc', '12 ctns']) {
    const output = await say(code);
    assert.match(output.ask_content, /\p{Script=Han}/u, code);
  }
  const en = await say('I need to change commodity to chairs');
  assert.doesNotMatch(en.ask_content, /\p{Script=Han}/u);
});

test('compact shipping codes and amounts without spaces do not force English in a Chinese conversation', async () => {
  const { say } = chat();
  await say('我要订舱');
  for (const value of ['2x40hc, 12000kg', 'HSCode123456', '10kgs', '12cbm', '18mt']) {
    const result = await say(value);
    assert.match(result.ask_content, /\p{Script=Han}/u, value);
  }
  const mixed = await chat().say('林查班到上海，ETD 2099-01-08，2x40HQ，gross weight 18 tons');
  assert.match(mixed.ask_content, /货物属性/);
});

test('ready_to_submit is emitted only with an authorized payload, never on an additional confirm', async () => {
  const { say } = chat();
  await say(english);
  const first = await say('Confirm');
  assert.equal(first.stage, 'ready_to_submit');
  assert.ok(first.booking_payload);
  const repeated = await say('Confirm');
  assert.notEqual(repeated.stage, 'ready_to_submit');
  assert.ok(!repeated.booking_payload);
});
