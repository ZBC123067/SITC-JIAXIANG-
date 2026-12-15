import { createHash } from 'node:crypto';
import IlogPayload from './vendor/ilog-api-write.cjs';
import { IlogWritebackError } from './ilog-api.mjs';

export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const same = (left, right) => typeof left === 'string' && typeof right === 'string' &&
  left.trim().toUpperCase() === right.trim().toUpperCase();

export function bookingFingerprint(main, businessType, region) {
  const normalized = key => typeof main[key] === 'string' ? main[key].trim().toUpperCase() : '';
  const values = ['mblBkNo', 'mblNo', 'polCode', 'podCode', 'vessName', 'voyNo'].map(normalized);
  values.push(normalized('voyEtd').slice(0, 10));
  if (region === 'TH') values.push(normalized('hblNo'));
  return digest([businessType, ...values]);
}

// The assistant knows more fields than the site's authorized ordinary-cargo interface can write.
// Keep those fields available to the operator without sending an incomplete order to iLog.
export function reviewRequirements(materials = {}) {
  const reasons = [];
  const { equipment, equipmentTotal, specialCargo, routing, containers } = materials;
  if (materials.unreadEquipment || !Array.isArray(equipment) ||
      (equipmentTotal != null && equipmentTotal !== equipment?.length)) {
    reasons.push('SITC 实装箱信息未读取完整，请重新读取补料。');
  }
  if (!Array.isArray(routing) || !Array.isArray(specialCargo)) reasons.push('请核实运输路径和特殊货物标记。');
  if (Array.isArray(routing) && routing.length > 1) reasons.push('多程中转需业务人员核对各程船名航次及中转港。');
  const specialBox = Array.isArray(containers) && containers.some(row =>
    /^(?:\d{2})(?:RF|RH|RE|HR|R1|FR|OT|TK|FL|PF)/i.test(row?.type) ||
    /危|冻|冷|挂衣|超长|超高|超宽|^(?:SOC|DG|REEF|REEFER|SDGR|DNGR|HAZARDOUS|HG-\d|FR\w\w|OTOH)$/i.test(row?.cargoType));
  if (specialCargo?.length || specialBox || materials.reefer?.length || Object.keys(materials.specialDetails || {}).length) {
    reasons.push('特殊货物需业务人员核对箱行、货类和专项资料。');
  }
  return reasons;
}

export function requireOrdinaryCargo(materials) {
  const reasons = reviewRequirements(materials);
  if (reasons.length) throw new IlogWritebackError(422, reasons.join(' '), 'MANUAL_REVIEW');
}

export function reviewSummary(source) {
  const { materials = {} } = source;
  const manualReasons = reviewRequirements(materials);
  const notes = [...IlogPayload.termNotes(source), ...IlogPayload.unwritten(source)];
  const details = [];
  if (Array.isArray(materials.routing)) {
    for (const [index, leg] of materials.routing.slice(0, 20).entries()) {
      if (!leg) continue;
      const trip = String(leg.voyage || '') + (leg.leg && !String(leg.voyage).endsWith(leg.leg) ? leg.leg : '');
      details.push(['第 ' + (index + 1) + ' 程', [leg.vessel, trip, leg.from, '→', leg.to, leg.etd, leg.eta].filter(Boolean).join(' ')]);
    }
  }
  const kinds = new Set([...(Array.isArray(materials.specialCargo) ? materials.specialCargo : []),
    ...Object.keys(materials.specialDetails || {}), ...(materials.reefer?.length ? ['冷箱信息'] : [])]);
  for (const label of kinds) {
    const lines = materials.specialDetails?.[label] ?? (label === '冷箱信息' ? materials.reefer : null);
    details.push([String(label), Array.isArray(lines) && lines.length ? lines.slice(0, 32).join('；') : '未读取到明细，请核对 SITC 补料。']);
  }
  if (manualReasons.length) {
    try {
      const { booking } = IlogPayload.build(source, {
        shippingConfirmed: true, operator: 'review', businessType: 'OFC', principalName: 'review',
      });
      const { potCode, vess2Name, voy2No } = booking.siMain;
      if (materials.routing?.length > 1) {
        details.push(['中转港 / 驳船参考', [potCode || '待核对', vess2Name, voy2No].filter(Boolean).join(' ')]);
        if (materials.routing.length > 2) notes.push('iLog 仅有一个中转港和一程驳船栏，第三程起请逐程人工核对。');
      }
      details.push(['箱行货类参考', booking.qtContainers.map(row =>
        row.containerSizeType + ' × ' + row.quantity + ' · ' + (row.cargoType || '待核对')).join(' / ')]);
    } catch (error) {
      if (error instanceof TypeError) notes.push('补料格式不完整，请核对 SITC 原始资料。');
      else notes.push(error.message);
    }
  }
  return { manualReasons, details, notes };
}
