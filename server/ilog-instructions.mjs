import IlogApi from './vendor/ilog-api-client.cjs';
import IlogPayload from './vendor/ilog-api-write.cjs';
import { IlogWritebackError } from './ilog-api.mjs';
import { bookingFingerprint, digest, requireOrdinaryCargo, same } from './ilog-review.mjs';

const conflict = message => new IlogWritebackError(409, message);
const changes = (instructions, detail) => IlogApi.instructionDifferences(
  IlogApi.instructionValues(instructions), IlogApi.instructionValues(detail));

// All values come from a fresh locked SITC read, the scoped receipt and the authorized office.
// The browser can only approve a comparison. It cannot provide a replacement SI or target order.
export async function manageInstructions(input, { store, credentials, api }) {
  const { action, id, region, preview, revision } = input;
  const job = await store.getWriteback(id, { includeFingerprint: true });
  if (!job || job.state !== 'written' || job.officeId !== credentials.officeId || job.region !== region ||
      !IlogApi.validReference(job.ilogId) || !IlogApi.validUserCode(job.jobOrderId) ||
      !same(job.bookingNo, preview.ticket.siteBookingNo) || !same(job.masterBlNo, preview.ticket.billOfLadingNo)) {
    throw conflict('请先核对同一组织、同一票订舱的 iLog 原单。');
  }
  requireOrdinaryCargo(preview.materials);
  let instructions, main;
  try {
    const setup = { target: region.toLowerCase(), operator: credentials.operator, businessType: credentials.businessType,
      principalName: 'SI', shippingConfirmed: true };
    main = IlogPayload.build(preview, setup).booking.siMain;
    instructions = IlogApi.readInstructions(IlogPayload.buildInstructions(preview).instructions, job.bookingNo, job.masterBlNo);
  } catch (error) { throw new IlogWritebackError(422, error.message); }
  const target = region.toLowerCase();
  const instructionHash = digest(instructions);
  const read = () => api.readOrder(target, { ...job,
    ports: { podCode: main.podCode, delCode: main.delCode || job.ports?.delCode } }, job.ilogId, job.jobOrderId);
  const checkOrder = data => {
    if (bookingFingerprint(data, data.businessType, region) !== job.fingerprint ||
        bookingFingerprint(main, data.businessType, region) !== job.fingerprint ||
        (job.ports?.delCode && !same(main.delCode, job.ports.delCode))) {
      throw conflict('本次补料、原单与回执的港口、船名航次或编号不一致，请人工核对。');
    }
  };
  if (action === 'check-instructions') {
    if (!job.instructionsState || job.siDigest !== instructionHash) throw conflict('请核对原提交记录和当前补料版本。');
    const detail = await api.readBookingInfo(target, job.officeId, job.ilogId, true);
    if (!same(detail.jobOrderId, job.jobOrderId) || !same(detail.bkNo, job.ilogId)) throw conflict('补料回读的原单编号不一致。');
    checkOrder(detail);
    const differences = changes(instructions, detail);
    const verified = !differences.length && (job.instructionsState === 'submitted' ||
      same(detail.status || detail.cpStatus, 'SUBMITTED'));
    if (verified && ['submitting', 'uncertain'].includes(job.instructionsState)) await store.finishInstructions(job, 'submitted');
    return { verified, differences, message: verified ? '补料已提交，回读一致。' : '补料提交结果或明细未核实，请在 iLog 核对，勿重复提交。' };
  }
  if (job.instructionsState === 'submitted') throw conflict('本票补料已提交，不能重复提交。');
  if (job.instructionsState && job.instructionsState !== 'rejected') throw conflict(IlogApi.SubmitUnknownMessage);
  const detail = await read();
  checkOrder(detail);
  if ((detail.lockState && detail.lockState !== 'U') || /^(SUBMITTED|CANCELLED)$/i.test(detail.cpStatus || detail.status)) {
    throw conflict('iLog 原单已锁定、取消或已提交，请核对原单状态。');
  }
  const differences = changes(instructions, detail);
  const approval = digest([id, job.revision, revision, credentials.revision, instructionHash, differences]);
  if (action === 'review-instructions') {
    return { approval, differences, account: credentials.account, operator: credentials.operator,
      recordNo: job.ilogId, warnings: IlogPayload.warnings(preview, 'apiSubmit') };
  }
  if (action !== 'submit-instructions' || input.confirmed !== true || input.shippingConfirmed !== true ||
      input.approval !== approval) throw conflict('请重新核对补料差异、写入账号并确认出运和正式提交。');
  const session = await api.prepareSubmit(target, job.officeId);
  const reservation = await store.claimInstructions(job, credentials.revision, instructionHash);
  if (!reservation) throw conflict('连接或回执已变化，请先核对原单。');
  try {
    await api.submit(session, job.ilogId, job.jobOrderId, instructions);
  } catch (error) {
    const rejected = error instanceof IlogApi.RejectedWrite;
    const receipt = await store.finishInstructions(reservation, rejected ? 'rejected' : 'uncertain');
    return { job: receipt, verified: false, message: rejected ? error.message : IlogApi.SubmitUnknownMessage };
  }
  const receipt = await store.finishInstructions(reservation, 'submitted');
  let remaining;
  try {
    const stored = await read();
    checkOrder(stored);
    remaining = changes(instructions, stored);
  } catch { /* A submission receipt is final even if the read request failed. */ }
  return { job: receipt, verified: remaining?.length === 0, differences: remaining,
    message: remaining?.length === 0 ? '补料已提交，回读一致。' : '补料已提交，请复查 iLog 原单明细，勿重复提交。' };
}
