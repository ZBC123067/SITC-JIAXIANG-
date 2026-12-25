// Made-up prices in the layout of the East Malaysia rate sheet. The real table is a private file
// that Git ignores, so no test may read it.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseRatesFromCsvText } from "../../server/lib/rate-engine.mjs";

const sheet = `启运港,目的港,AREA,运价,备注
KK,TIANJIN(XINGANG)/DALIAN,CHINA,111/222,INCL LSS
,QINGDAO,,120/240,INCL LSS
,YANTAI(T/S QINGDAO),,QINGDAO+USD30/50,INCL LSS
,上海、宁波,,115/225,INCL LSS
,MANILA NORTH,PHILIPPINES,260/130,INCL LSS
BINTULU,OSAKA & TOKYO,JAPAN,310/620,INCL LSS
,HONG KONG,CHINA,140/150,bintulu
KUCHING,SHANGHAI,CHINA,105/205,INCL LSS
,BUSAN/INCHEON,KOREA,150/290,INCL LSS/KRCIC/KREBS/KRCIS
,TAIWAN(KEELUNG/KAOHSIUNG/TAICHUNG),TAIWAN,170/330,INCL LSS
,XIAMEN,CHINA,133/255,INCL LSS
,FUZHOU(MAWEI)-(T/S XIAMEN),,XIAMEN+USD40/60,INCL LSS
`;

export const marketTable = () => parseRatesFromCsvText(sheet);

// The same rows as a private file of the server, in a folder of its own.
export async function marketFile(t) {
  const folder = await mkdtemp(join(tmpdir(), "sitc-market-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, "market.json");
  await writeFile(file, JSON.stringify({ version: 1, source_label: "Test table", items: marketTable().items }));
  return file;
}
