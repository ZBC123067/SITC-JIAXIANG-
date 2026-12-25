import IlogApi from './vendor/ilog-api-client.cjs';
import IlogPayload from './vendor/ilog-api-write.cjs';
import IlogBooking from './vendor/ilog-booking.cjs';
import { sealIlogTask } from './assistant-backup.mjs';
import { bookingFingerprint, requireOrdinaryCargo, same } from './ilog-review.mjs';
import { manageInstructions } from './ilog-instructions.mjs';
import { IlogWritebackError, mapProviderError, makeIlogClient, loadConnection } from './ilog-api.mjs';
export { IlogWritebackError, receiveWith } from './ilog-api.mjs';

const uncertainMessage = 'iLog 建单结果待核对，请使用「核对回执」查询原单。';

function makeBooking(input, credentials, requireConfirmation) {
  requireOrdinaryCargo(input.preview?.materials);
  try {
    return IlogPayload.build(input.preview, {
      target: input.region.toLowerCase(), operator: credentials.operator, businessType: credentials.businessType,
      sales: input.sales || credentials.sales,
      departmentId: input.region === 'TH' ? input.department || credentials.department : undefined,
      principalName: input.principalName, principalCode: input.principalCode,
      principalId: input.principalId, shippingConfirmed: !requireConfirmation || input.shippingConfirmed === true,
    });
  } catch (error) {
    throw new IlogWritebackError(422, error.message);
  }
}

function alreadyStarted(job) {
  return { job, message: job.state === 'written' ? '本票已回写并核对。' : uncertainMessage };
}

export function createIlogWriteback({ store, requestProvider = fetch, preview = false, loginScope = {} }) {
  const client = (credentials, options) => makeIlogClient({ credentials, store, requestProvider, loginScope, ...options });
  const connection = region => loadConnection(store, region, preview);
  async function prepare(api, input, built, create) {
    try {
      return await api.prepareWrite(input.region.toLowerCase(), built.operator, built.sales, built.businessType,
        built.ticket.siteBookingNo, built.ticket.billOfLadingNo, built.booking, create);
    } catch (error) {
      throw mapProviderError(error);
    }
  }

  async function finish(job, state, created) {
    const settled = await store.finishWriteback({ id: job.id, revision: job.revision, state,
      ilogId: state === 'written' ? created.bookingNo : null, recordNo: created?.bookingNo, jobOrderId: created?.jobOrderId });
    return settled || await store.getWriteback(job.id) || job;
  }

  return {
    list() { return store.listWritebacks(); },
    receiptsFor(numbers) { return store.receiptsFor?.(numbers) ?? []; },

    async bookingSource({ region, reference, password, account }) {
      if (preview || !account?.sitcLoginId || !['ID', 'MY', 'TH'].includes(account.region))
        throw new IlogWritebackError(409, '请在部署环境绑定 e-booking 账号后读取原单。');
      if (typeof password !== 'string' || password.trim().length < 10 || password.length > 256)
        throw new IlogWritebackError(422, '请为任务设置 10 至 256 位的独立口令。');
      const credentials = await connection(region);
      let result;
      try {
        result = await client(credentials).readBookingSource(region.toLowerCase(), reference);
      } catch (error) { throw mapProviderError(error); }
      const current = await connection(region);
      if (current.revision !== credentials.revision || current.officeId !== credentials.officeId)
        throw new IlogWritebackError(409, '连接已变更，请重新查询原单。', 'CONNECTION_CHANGED');
      let task;
      try {
        task = IlogBooking.createTask(result, account.region === 'MY' ? 'MY_WEST' : account.region);
      } catch {
        throw new IlogWritebackError(422, 'iLog 补料格式异常，请核对原单。');
      }
      // Pricing notes belong to the original order only. Never prefill them on a new carrier form.
      task.document.fields.priceRemark = '';
      delete task.document.evidence['fields.priceRemark'];
      const warnings = IlogBooking.reviewNotes(task.ilogSource);
      const loginId = account.sitcLoginId.trim().toUpperCase();
      const backup = await sealIlogTask({ loginId, region: account.region, password, task, warnings });
      return { backup, warnings, count: 1, region: account.region };
    },

    async lookup({ region, reference }) {
      if (preview) throw new IlogWritebackError(409, '请在部署环境查询 iLog 原单。');
      const credentials = await connection(region);
      try {
        return await client(credentials).execute(region.toLowerCase(), reference);
      } catch (error) { throw mapProviderError(error); }
    },

    async instructions(input) {
      if (preview) throw new IlogWritebackError(409, '本地预览不能提交补料。');
      const credentials = await connection(input.region);
      try {
        return await manageInstructions(input, { store, credentials, api: client(credentials) });
      } catch (error) { throw mapProviderError(error); }
    },

    async principals({ region, query }) {
      if (preview) throw new IlogWritebackError(409, '请在部署环境查询 iLog 委托人。');
      const credentials = await connection(region);
      try {
        return await client(credentials).findCustomers(region.toLowerCase(), query);
      } catch (error) {
        throw mapProviderError(error);
      }
    },

    async preflight(input) {
      const credentials = await connection(input.region);
      const built = makeBooking(input, credentials, false);
      const existing = await store.findWriteback?.({ officeId: credentials.officeId,
        bookingNo: built.ticket.siteBookingNo, masterBlNo: built.ticket.billOfLadingNo });
      if (existing && existing.state !== 'failed') {
        throw new IlogWritebackError(409, '该组织已有本票回执，请核对 iLog 原单，不能重复建单。', 'EXISTING_RECEIPT');
      }
      const warnings = IlogPayload.warnings(input.preview, 'apiValidate');
      const identity = credentials.account ? {
        account: credentials.account, operator: credentials.operator, connectionRevision: credentials.revision,
      } : {};
      if (preview) {
        const { booking } = built;
        return { ok: true, preview: true, warnings, ...identity, counts: {
          qtContainerCount: booking.qtContainers.length, containerCount: booking.containers?.length ?? 0,
          cargoCount: 1, partnerCount: booking.partners.length,
        } };
      }
      const prepared = await prepare(client(credentials), input, built, false);
      return { ok: true, counts: prepared.dryRunCounts, warnings, ...identity };
    },

    async write(input) {
      if (preview) throw new IlogWritebackError(409, '本地预览可核对字段，请在部署环境回写 iLog。');
      const credentials = await connection(input.region);
      if ((credentials.account || input.connectionRevision) && input.connectionRevision !== credentials.revision) {
        throw new IlogWritebackError(409, 'iLog 连接已变更，请重新预检并核对写入账号。', 'CONNECTION_CHANGED');
      }
      const built = makeBooking(input, credentials, true);
      const bookingNo = built.ticket.siteBookingNo, masterBlNo = built.ticket.billOfLadingNo;
      const identity = { region: input.region, officeId: credentials.officeId, bookingNo, masterBlNo };
      const existing = await store.findWriteback?.(identity);
      if (existing && existing.region !== input.region) {
        throw new IlogWritebackError(409, '相同组织下已有其他地区回写记录，请核对组织配置。', 'WRITEBACK_IDENTITY_CONFLICT');
      }
      if (existing && existing.state !== 'failed') return alreadyStarted(existing);

      const api = client(credentials);
      const prepared = await prepare(api, input, built, true);
      let claim;
      try {
        claim = await store.claimWriteback({
          ...identity, connectionRevision: credentials.revision,
          fingerprint: bookingFingerprint(built.booking.siMain, built.businessType, input.region),
          ports: { podCode: built.booking.siMain.podCode, delCode: built.booking.siMain.delCode },
        });
      } catch (error) {
        if (error.code === 'WRITEBACK_IDENTITY_CONFLICT') {
          throw new IlogWritebackError(409, '已有回写记录使用了相同的订舱号或提单号，请先核对原单。', error.code);
        }
        if (error.code === 'CONNECTION_CHANGED') {
          throw new IlogWritebackError(409, 'iLog 连接已有变更，请刷新后重试。', error.code);
        }
        throw error;
      }
      if (!claim.claimed) return alreadyStarted(claim.job);

      let created;
      try {
        created = await api.create(prepared);
      } catch (error) {
        if (error instanceof IlogApi.RejectedWrite) {
          const job = await finish(claim.job, 'failed');
          return { job, message: error.message };
        }
        const job = await finish(claim.job, 'uncertain');
        return alreadyStarted(job);
      }

      try {
        await api.verifyCreated(prepared, created, built.booking.siMain);
      } catch (error) {
        const job = await finish(claim.job, 'uncertain', created);
        const reason = error instanceof IlogApi.RequestError ? error.message : '接口暂时无法回读。';
        return { job, message: `${input.region} 已建单 ${created.bookingNo}，待核对。${reason}请先核对原单，勿重复建单。`,
          ...(error.code === 'ILOG_LOGIN_RATE_LIMIT' ? { code: error.code, retryAfterMs: error.retryAfterMs } : {}) };
      }
      if (!created.countsVerified) return { job: await finish(claim.job, 'uncertain', created),
        message: `已建单 ${created.bookingNo}，明细数量未核实，请核对原单。` };
      const job = await finish(claim.job, 'written', created);
      return { ...alreadyStarted(job), warnings: IlogPayload.warnings(input.preview) };
    },

    async reconcile({ id, cachedOnly = false }) {
      const job = await store.getWriteback(id, { includeFingerprint: true });
      if (!job) throw new IlogWritebackError(404, '找不到回写回执。');
      const { fingerprint, ports, siDigest, ...current } = job;
      if (job.state === 'failed') return { job: current, message: '此回写已被拒绝，请核对资料后重试。' };
      if (preview) throw new IlogWritebackError(409, '请在部署环境核对 iLog 回执。');

      const credentials = await connection(job.region);
      if (credentials.officeId !== job.officeId) {
        throw new IlogWritebackError(409, '当前连接组织与回执记录不同，请恢复原组织连接后核对。');
      }
      const api = client(credentials, { cachedOnly });
      const target = job.region.toLowerCase();
      const retained = message => ({ job: current, verified: false, message: message + ' 已保留回执，请勿重复建单。' });
      try {
        const found = await api.lookupReceipt(target, job.officeId, job.bookingNo, job.masterBlNo, job);
        const [match] = found.matches;
        if (found.duplicate || found.matches.length !== 1 || !same(match.mblBkNo, job.bookingNo) ||
            !same(match.mblNo, job.masterBlNo) || !IlogApi.validReference(match.bkNo) ||
            !IlogApi.validUserCode(match.jobOrderId) || (job.recordNo && !same(job.recordNo, match.bkNo)) ||
            (job.jobOrderId && !same(job.jobOrderId, match.jobOrderId)) ||
            (job.region === 'TH' && match.hblNo && !same(match.hblNo, job.masterBlNo))) {
          return retained(found.duplicate || '未查到编号唯一且一致的 iLog 原单。');
        }
        const detail = await api.readOrder(target, job, match.bkNo, match.jobOrderId);
        if (bookingFingerprint(detail, detail.businessType, job.region) !== fingerprint) {
          return retained('原单编号、港口、业务类型或船名航次与本票不一致。');
        }
        const reconciled = job.state === 'written' && job.jobOrderId ? current :
          await store.reconcileWriteback({ id, revision: job.revision, ilogId: match.bkNo, jobOrderId: match.jobOrderId });
        const result = reconciled || await store.getWriteback(id) || current;
        return { ...alreadyStarted(result), verified: result.state === 'written' };
      } catch (error) {
        if (error instanceof IlogApi.RequestError && !error.code) return retained(error.message);
        throw mapProviderError(error);
      }
    },
  };
}
