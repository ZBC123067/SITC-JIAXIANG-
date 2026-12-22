import assert from 'node:assert/strict';
import { demoConfig, startDialog } from './main.mjs';

const config = { ...demoConfig(), port: 0 };
let clock = Date.now(),
  n = 0;
const app = await startDialog(config, {
  manual: true,
  now: () => clock,
  send: async (_target, text, id) => {
    console.log('\n' + text);
    return { id };
  },
});
async function drain() {
  for (let i = 0; i < 25; i++) if (!(await app.worker.runOnce())) return;
  throw new Error('Demo queue did not become idle');
}
async function message(text) {
  console.log('\n> ' + text);
  clock += 3000;
  const response = await fetch(app.origin + '/api/booking-dialog/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + config.tokens.messages },
    body: JSON.stringify({
      channel: 'wecom_kf',
      channel_account: 'kf-demo',
      sender_id: 'customer-demo',
      message_id: 'msg-' + ++n,
      sent_at: new Date(clock).toISOString(),
      text,
    }),
  });
  assert.equal(response.status, 200);
  const reply = await response.json();
  await drain();
  return reply;
}
try {
  await message('我要订舱');
  await message('林查班到上海，2099年1月8日，两个大柜，家具普货，整票毛重18吨');
  await message('发货人 Siam Home，实际发货人相同，收货人 Shanghai Home');
  assert.equal((await message('纸箱，预付')).stage, 'awaiting_confirmation');
  assert.equal((await message('可以，改成3个大柜')).stage, 'awaiting_confirmation');
  assert.equal(app.provider.calls.submit.length, 0);
  assert.equal((await message('确认')).stage, 'ready_to_submit');
  clock += 61000;
  await drain();
  assert.equal(app.provider.calls.submit.length, 1);
  assert.equal((await message('I want to book a shipment')).stage, 'collecting');
  await message(
    'Jakarta to Shanghai, ETD 2099-01-08, 2 x 40HQ, dry cargo, commodity: furniture, gross weight 18 tons'
  );
  assert.equal((await message('Confirm')).stage, 'ready_to_submit');
  clock += 61000;
  await drain();
  assert.equal(app.provider.calls.submit.length, 2);
} finally {
  await app.close();
}
