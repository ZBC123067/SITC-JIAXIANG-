// The booking assistant's own rules, loaded as they are for a SITC page but with nothing on that page.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { runtimeFiles } from '../../server/vendor/sitc-assistant/runtime.mjs';

const scripts = await Promise.all(runtimeFiles.map(file => readFile(new URL(`../../server/vendor/sitc-assistant/${file}`, import.meta.url), 'utf8')));
const box = { document: { cookie: '', querySelector: () => null, querySelectorAll: () => [] },
  location: new URL('https://ebusiness.sitcline.com/#/bookingSpace/bookingSpaceList'), URL, URLSearchParams, AbortSignal, TextEncoder, TextDecoder,
  setTimeout, clearTimeout, console };
box.window = box.self = box;
vm.runInContext(scripts.join('\n;\n'), vm.createContext(box));

export const kit = { core: box.ShipmentCore, options: box.SitcBookingOptions, ports: box.SitcPorts, tracking: box.SitcMyBooking,
  portal: box.SitcPortal, rules: box.SitcPortal.bookingRules };
