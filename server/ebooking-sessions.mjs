import { rm } from 'node:fs/promises';
import { join } from 'node:path';

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// One isolated SITC browser profile per e-booking account, so accounts never share cookies or sign-ins.
export function createEbookingSessions({ dataDir, createBrowser }) {
  if (!dataDir || typeof createBrowser !== 'function') throw new TypeError('e-booking sessions need a data directory and browser factory.');
  const sessions = new Map();
  const directory = id => {
    if (typeof id !== 'string' || !uuidPattern.test(id)) throw new TypeError('Invalid e-booking account.');
    return join(dataDir, 'accounts', id.toLowerCase());
  };
  return {
    // The account's owner and bound SITC login ID are fixed when its browser is first started.
    get(id, account = {}) {
      const dir = directory(id);
      let session = sessions.get(dir);
      if (!session) {
        session = createBrowser({ ...account, dataDir: dir, accountId: id.toLowerCase() });
        sessions.set(dir, session);
      }
      return session;
    },
    has(id) {
      return sessions.has(directory(id));
    },
    // Closes the account's browser and keeps its profile; the next use resumes from the saved sign-in.
    async reset(id) {
      const dir = directory(id);
      const session = sessions.get(dir);
      sessions.delete(dir);
      await session?.close?.();
    },
    async remove(id) {
      const dir = directory(id);
      const session = sessions.get(dir);
      sessions.delete(dir);
      await session?.close?.();
      await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    },
    async closeAll() {
      const open = [...sessions.values()];
      sessions.clear();
      await Promise.allSettled(open.map(session => session.close?.()));
    },
  };
}
