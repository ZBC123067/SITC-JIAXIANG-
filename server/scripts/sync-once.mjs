import { loadDotEnv } from "../index.mjs";
import { createSitcClient } from "../lib/sitc-client.mjs";
import { createEbusinessClient } from "../lib/ebusiness-client.mjs";
import { createSitcSyncService } from "../lib/sitc-sync.mjs";

loadDotEnv(process.cwd());
const client = createSitcClient();
const ebusinessClient = createEbusinessClient({});
const sync = createSitcSyncService({ client, ebusinessClient });

const res = await sync.syncNow({ force: true });
if (res.error) {
  console.error("Sync error:", res.error);
  process.exitCode = 1;
} else {
  console.log("Sync succeeded!");
  console.log("Stats:", JSON.stringify(res.snapshot.stats, null, 2));
  console.log("Warnings:", res.snapshot.warnings.length);
  if (res.snapshot.warnings.length) console.log(res.snapshot.warnings.slice(0, 5));
}
