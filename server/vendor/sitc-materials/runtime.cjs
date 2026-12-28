// Share the original parser and port dictionary with the isolated SITC connector.
const { readFileSync } = require('node:fs');
const { createContext, Script } = require('node:vm');
const { join } = require('node:path');

const context = createContext({ structuredClone, URL, AbortController, setTimeout, clearTimeout, TextDecoder, TextEncoder });
for (const name of ['package-options.js', 'booking-options.js', 'thai-dg.js', 'sitc-ports-data.js', 'sitc-ports.js', 'letter-text.js', 'core.js', 'workflow.js', 'store.js', 'ai.js']) {
  const filename = join(__dirname, '../sitc-assistant', name);
  const source = readFileSync(filename, 'utf8');
  new Script(source, { filename }).runInContext(context);
}

module.exports = { core: context.ShipmentCore, ports: context.SitcPorts, options: context.SitcBookingOptions,
  workflow: context.ShipmentWorkflow, store: context.ShipmentStore, ai: context.ShipmentAI };
