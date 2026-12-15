import { createRequire } from 'node:module';

// SITC's own Packaging Type dictionary, as the booking assistant records it.
// Loading the script registers globalThis.SitcPackageOptions; under CommonJS it also exports the list.
const loaded = createRequire(import.meta.url)('./vendor/sitc-assistant/package-options.js');
const options = Array.isArray(loaded) ? loaded : globalThis.SitcPackageOptions || [];

const key = value => String(value ?? '').normalize('NFKC').toUpperCase().replace(/[\s().,_-]+/g, '');
// Short forms customers write that are not themselves SITC codes.
const shortForms = { CTN: 'CTNS', CARTON: 'CTNS', PLT: 'PALT', PALLET: 'PALT', PKG: 'PKGS', PCS: 'PIECE', PC: 'PIECE', BAG: 'BAGS', DRUMS: 'DRUM' };

// Turns a package type as written by the customer into the one SITC code it names, or returns it unchanged.
export function sitcPackageCode(value) {
  const written = key(value);
  if (!written) return '';
  const exact = options.find(option => key(option.value) === written);
  if (exact) return exact.value;
  if (shortForms[written]) return shortForms[written];
  const named = options.filter(option => [option.label, option.label.replace(/\(S\)|\(ES\)/i, ''), option.localName].some(name => key(name) === written));
  return named.length === 1 ? named[0].value : String(value).trim();
}

// Container type spellings SITC lists under another code.
const equipmentAliases = { '40HQ': '40HC', '200T': '20OT', '400H': '40OH', '400T': '40OT' };
export function sitcEquipmentType(value) {
  const type = String(value ?? '').normalize('NFKC').trim().toUpperCase();
  return equipmentAliases[type] || type;
}
