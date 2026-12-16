import { createIlogServer } from "../../server/index.mjs";

// Exercise the actual combined HTTP stack with no background sync or external traffic.
export function createAppServer({ rootDir, ...live } = {}) {
  const requestProvider = async () => { throw new Error("Unexpected live network request"); };
  return { server: createIlogServer({ preview: true, rootDir, requestProvider, live }) };
}
