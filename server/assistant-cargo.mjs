import runtime from './vendor/sitc-materials/runtime.cjs';

const { core, options } = runtime;
const dgEnglish = {
  packageGroup: 'Packing group', packageType: 'Packaging type', properShippingName: 'Proper shipping name',
  chemicalName: 'Chemical name', emsCode: 'EmS code', emergencyTel: 'Emergency contact',
  quantity: 'Packages', grossWeight: 'Gross weight (kg)', netWeight: 'Net weight (kg)', size: 'Volume (m³)',
  contactName: 'Contact name', contactNumber: 'Contact number', contactType: 'Contact type',
  limitedQuantity: 'Limited quantity', packageDesc: 'Package description', subsidiaryRisk: 'Subsidiary risk',
  marinePollutant: 'Marine pollutant', flashPoint: 'Flash point', flashPointUnit: 'Flash point unit',
  reeferTemperature: 'Reefer set point (°C)', vent: 'Ventilation', shippingNameRemarks: 'Shipping name notes',
  maxStorageTemperature: 'Maximum storage temperature (°C)',
};
const dgFields = Object.fromEntries(Object.entries(core.dgLabels).filter(([key]) => key !== 'approvalKey')
  .map(([key, label]) => [key, [label, dgEnglish[key] || label]]));
dgFields.temperatureControlled = ['是否需要控温', 'Temperature control required'];
const groups = {
  reefer: { name: ['冷箱', 'Reefer'], fields: core.reeferFields, required: ['temperatureDegree', 'temperature', 'ventilation'] },
  dg: { name: ['危险品', 'Dangerous goods'], fields: dgFields, required: core.dgRequiredKeys },
  special: { name: ['特种箱', 'Special equipment'], fields: core.specialFields, required: core.specialRequired },
  soc: { name: ['SOC 自备箱', 'Shipper-owned containers'], fields: core.socFields, required: ['direction'] },
  hanging: { name: ['挂衣箱', 'Garment on hanger'], fields: core.hangingFields, required: ['containerType', 'quantity'] },
};
const choices = Object.fromEntries(options.fields.filter(item => /^(?:fields|cargo)\./.test(item.key) && item.options?.length)
  .map(item => [item.key, item.options]));
choices['containers.*.type'] = core.SITC_EQUIPMENT_TYPES.map(value => ({ value, label: value }));
choices['containers.*.cargoType'] = core.SITC_CONTAINER_CARGO_TYPES;
choices['cargo.dg.*.temperatureControlled'] = [{ value: 'YES', label: '是' }, { value: 'NO', label: '否' }];
choices['cargo.type'] = [
  { value: 'DRY', label: '普货' }, { value: 'REEFER', label: '冷柜' },
  { value: 'DG', label: '危险品' }, { value: 'SPECIAL', label: '特种箱' },
];
choices['cargo.reeferMode'] = [{ value: 'OPERATING', label: '运行制冷' }, { value: 'NOR', label: '冻代干' }];
export const reviewCatalog = structuredClone({ groups, choices, dgTemperatureKeys: core.dgTemperatureKeys });

const text = (value, max = 600) => ['string', 'number'].includes(typeof value) ? String(value).trim().slice(0, max) : '';
const invalid = message => { throw Object.assign(new Error(message), { status: 422, code: 'assistant-edit-invalid' }); };
const record = value => value && typeof value === 'object' && !Array.isArray(value);

export function reviewCargo(doc) {
  if (!doc?.cargo) return null;
  const groupsOut = {};
  for (const [key, definition] of Object.entries(groups)) {
    const rows = key === 'reefer' ? core.reeferRows(doc) : key === 'special' ? core.specialRows(doc) : doc.cargo[key] || [];
    groupsOut[key] = { enabled: core.sectionEnabled(doc, key), rows: rows.map(row =>
      Object.fromEntries(Object.keys(definition.fields).map(name => [name, text(row[name], 2000)]))) };
  }
  return { type: text(doc.cargo.type, 16), reeferMode: doc.cargo.reeferMode === 'NOR' ? 'NOR' : 'OPERATING', groups: groupsOut };
}

export function saveEvidence(doc, path, value) {
  const log = (doc.evidence ||= {});
  log[path] = [...(log[path] || []).slice(-19), { raw: String(value ?? '').slice(0, 4000), source: 'operator-edit', locator: new Date().toISOString() }];
  if (doc.conflicts) doc.conflicts = doc.conflicts.filter(item => item.path !== path);
  if (path.startsWith('fields.') && doc.defaultedFields) delete doc.defaultedFields[path.slice(7)];
}

// Open questions about rows that moved up because a row above them was removed. Those of the removed row end with it.
function movedQuestions(asked, before, after, at) {
  return asked.flatMap(item => {
    const index = before.findIndex((_, i) => item.path.startsWith(at(i)));
    if (index < 0) return [];
    const name = item.path.slice(at(index).length), old = before[index];
    const alike = row => Object.keys(old).filter(key => old[key] === row[key]).length;
    const [next] = after.map((row, i) => ({ row, i })).filter(({ row, i }) => i <= index && row[name] === old[name])
      .sort((a, b) => alike(b.row) - alike(a.row));
    return next ? [{ ...item, path: at(next.i) + name }] : [];
  });
}

export function editCargo(doc, input, readText, resolved = []) {
  if (!record(input) || !record(input.groups) || !['DRY', 'REEFER', 'DG', 'SPECIAL'].includes(input.type) ||
      !['OPERATING', 'NOR'].includes(input.reeferMode) || (input.reeferMode === 'NOR' && input.type !== 'REEFER')) {
    invalid('请核对货物属性和冷柜运行方式。');
  }
  const cargo = doc.cargo ||= structuredClone(core.emptyDocument().cargo);
  const old = reviewCargo(doc), changed = [];
  for (const name of ['type', 'reeferMode']) {
    if (old[name] !== input[name] || resolved.includes('cargo.' + name)) saveEvidence(doc, 'cargo.' + name, input[name]);
    cargo[name] = input[name];
  }
  delete cargo.typeOrigin;
  cargo.sections ||= {};
  doc.conflicts ||= [];
  for (const [key, definition] of Object.entries(groups)) {
    const group = input.groups[key];
    if (!record(group) || typeof group.enabled !== 'boolean' || !Array.isArray(group.rows) || group.rows.length > 50) {
      invalid(definition.name[0] + '资料格式有误，每个分区最多 50 行。');
    }
    const enabled = group.enabled;
    if (key === 'reefer' && input.reeferMode === 'NOR' ? enabled : key === input.type.toLowerCase() && !enabled) {
      invalid('请核对' + definition.name[0] + '分区与货物属性是否一致。');
    }
    cargo.sections[key] = enabled;
    if (!enabled) continue; // Preserve inactive source rows for deliberate reactivation.
    const priorRows = (key === 'reefer' ? [cargo.reefer, ...(cargo.extraReefers || [])] : cargo[key]) || [];
    const at = index => key !== 'reefer' ? `cargo.${key}.${index}.` : index ? `cargo.extraReefers.${index - 1}.` : 'cargo.reefer.';
    const settle = (path, name, raw) => name === 'equipmentType' || name === 'containerType' ? core.normalizeContainerType(raw)
      : options.resolve(path, raw)?.value || raw;
    const asked = doc.conflicts.filter(item => !resolved.includes(item.path));
    const rows = group.rows.map((values, index) => {
      if (!record(values)) invalid('请核对' + definition.name[0] + '明细。');
      const previous = priorRows[index] || {};
      const row = {};
      for (const name of Object.keys(definition.fields)) {
        const path = at(index) + name;
        row[name] = settle(path, name, readText(values[name], 2000));
        const edited = text(previous[name], 2000) !== row[name];
        if (edited || resolved.includes(path)) saveEvidence(doc, path, row[name]);
        if (edited) changed.push([path, row[name]]);
      }
      // Keep original importer evidence only for the same source row.
      if (key === 'reefer') return { ...previous, ...row, ventilationMode: '', ventilationUnit: '' };
      if (key === 'dg' && previous.unNo && previous.unNo === row.unNo) return { ...previous, ...row };
      if (key === 'special' && previous.containerNo && previous.containerNo === row.containerNo) return { ...previous, ...row };
      return row;
    });
    if (rows.length < priorRows.length) {
      const before = priorRows.map((row, index) => Object.fromEntries(Object.keys(definition.fields)
        .map(name => [name, settle(at(index) + name, name, text(row?.[name], 2000))])));
      doc.conflicts = [...doc.conflicts.filter(item => !before.some((_, index) => item.path.startsWith(at(index)))),
        ...movedQuestions(asked, before, rows, at)];
    }
    if (key === 'reefer') {
      cargo.reefer = rows[0] || structuredClone(core.emptyDocument().cargo.reefer);
      cargo.extraReefers = rows.slice(1);
    } else cargo[key] = rows;
  }
  doc.notes ||= [];
  doc.evidence ||= {};
  for (const [path, value] of changed) core.askNumber(doc, path, value);
  core.applyCargoClassification(doc);
}

export function reviewIssues(doc, route, attachments = []) {
  if (!doc?.schemaVersion || !doc.cargo || !doc.fields) return [];
  // The selected official sailing is authoritative. Original customer schedule differences remain visible separately.
  const source = structuredClone(doc);
  source.fields.vessel = route.vessel;
  source.fields.etd = route.etd?.slice(0, 10);
  const results = core.validate(source, { route, attachments }).filter(issue =>
    issue.phase === 'data' || issue.code === 'msds-required');
  return results.map(({ code, path, level, message, english }) => ({
    code, path: text(path, 120), level, message: text(message, 360), messageEn: text(english, 360),
  }));
}

export function editGeneralField(key, input) {
  const value = core.normalizeBookingCargoField(key, input);
  return options.resolve('fields.' + key, value)?.value || value;
}

export function normalizeUNs(input) {
  const value = text(input, 480);
  if (!value) return [];
  const numbers = value.replace(/\bUN\s*(?=\d)/gi, '').split(/[,/;，、\s]+/);
  if (numbers.some(number => !/^\d{4}$/.test(number))) invalid('请填写四位 UN 号，多个号码用逗号分隔。');
  return [...new Set(numbers)];
}
