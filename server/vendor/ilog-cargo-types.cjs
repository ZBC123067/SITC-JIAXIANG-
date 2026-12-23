// iLog V21 §5.4, GET /base-data/cargo-types, checked 2026-12-16.
// Keep EDI strings local to the iLog reader. A numerical value from SITC is not an iLog EDI code.
(function (root) {
  'use strict';
  const common = typeof module === 'object' && module.exports;
  const Core = common ? require('./sitc-materials/runtime.cjs').core : root.ShipmentCore;
  const text = value => typeof value === 'string' ? value.trim() : '';
  const key = value => text(value).toUpperCase().replace(/\s+/g, '');
  // ediCode, codeValue, displayValue, displayValueCn, then accepted SITC spellings.
  const rows = [
    ['0001', 'ORDI', 'DRY', '普通', 'GENERAL', 'GENERAL CARGO', '普货', '普通货', '普通货物', 'ORDINARY'],
    ['0002', 'REEF', 'REEF', '冻货', 'REEFER', 'RF', '冷柜', '冻柜'],
    ['0003', 'SDGR', 'SDGR', '半危', 'SEMI-HAZ'],
    ['0004', 'DNGR', 'DNGR', '全危', 'HAZARDOUS', 'DG'],
    ['0005', 'HG-1', 'HG-1', '单挂衣', 'HG-1(ONE BAR)'],
    ['0006', 'HG-2', 'HG-2', '双挂衣', 'HG-2(TWO BARS)'],
    ['0014', 'EMPT', 'EMPT', '空箱', 'EMPTY'],
    ['0015', 'DO', 'DO', '半开门', 'DOOR OPEN'],
    ['0016', 'SCRP', 'SCRAPS', '废品'],
    ['0017', 'FROW', 'FR(OW)', 'FR超宽'],
    ['0018', 'FRFV', 'FR(FV)', 'FR超高和超宽'],
    ['0019', 'OTOH', 'OT(OH)', 'OT超高', '0T超高'],
    ['0020', 'FROH', 'FR(OH)', 'FR超高'],
    ['0021', 'WAST', 'WASTE PAPER', '废纸'],
    ['0022', 'EMDG', 'EMPTY&DG', '空箱半危'],
    ['0023', 'FR-4', 'FR-4(OL)', 'FR(OL)[FR超长]'],
    ['0024', 'FR-5', 'FR-5(OL AND OW)', 'FR-5[FR超长和超宽]'],
    ['0035', 'FR-6', 'FR-6(OL AND OW AND OH)', 'FR-6[FR超长超宽超高]'],
    ['0026', 'FR-7', 'FR-7(OL AND OH)', 'FR-7[FR超长和超高]'],
    ['0027', 'SWAU', 'SWAU', '小卷箱'],
    ['0028', 'CWFU', 'CWFU', '大卷箱'],
    ['0029', 'SCCC', 'SCCC', '大小卷混合'],
  ];
  const byEdi = new Map(), byName = new Map();
  for (const [edi, code, english, chinese, ...aliases] of rows) {
    const entry = { edi, code, chinese };
    byEdi.set(edi, entry);
    for (const name of [code, english, chinese, ...aliases]) byName.set(key(name), entry);
  }

  // SITC → iLog writes use the dictionary's codeValue, e.g. ORDI.
  function boxCargoType(value) {
    return byName.get(key(value))?.code || '';
  }
  function cargoLabel(value) {
    return (byEdi.get(text(value)) || byName.get(key(value)))?.chinese || text(value);
  }
  function reference(label) {
    const entry = byName.get(key(label));
    return entry ? 'iLog ' + entry.edi + ' · ' + entry.code : '';
  }
  // iLog → SITC uses only choices actually supported in Booking Details. Preserve
  // unmapped codes for review. DG alone does not specify full or semi-hazardous.
  function grade(value) {
    if (key(value) === 'DG') return 'DG';
    return Core.resolveContainerCargoType(cargoLabel(value))?.value || text(value);
  }

  function declarations(source) {
    const global = [source.cargo.cargoType, source.cargoType].filter(Boolean);
    const special = values => ['DG', 'REEFER', 'SPECIAL']
      .map(category => values.find(raw => Core.cargoCategory(grade(raw)) === category)).find(Boolean);
    // A special physical box calls for review without changing other boxes' grades.
    return { special: special([...global, ...source.containers.map(row => row.cargoType)]),
      fallback: special(global) || global[0] };
  }

  const api = { boxCargoType, cargoLabel, grade, declarations, reference };
  if (common) module.exports = api;
  else root.ShipmentIlogCargoTypes = api;
})(globalThis);
