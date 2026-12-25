/* One code per port for the price imports and lookups, whichever name or code a sheet uses.
 * The names of the price sheets come first, then the site's coordinates, then SITC's own port list. */

import { readFileSync } from "node:fs";
import "../../assets/rate-engine.js";
import "../../assets/vendor/sitc-booking-ports/sitc-ports-data.js";
import "../../assets/vendor/sitc-booking-ports/sitc-ports.js";

// SITC's code, English name, Chinese name and the other names seen in sheets.
// A second row for the same code is one of its terminals, which keeps its own name.
const PORTS = [
  // China, Hong Kong and Taiwan
  ["CNQZH", "QINZHOU", "钦州"],
  ["CNTXG", "TIANJIN (XINGANG)", "天津新港", "TIANJIN", "XINGANG", "天津"],
  ["CNDLC", "DALIAN", "大连"],
  ["CNLYG", "LIANYUNGANG", "连云港"],
  ["CNSHA", "SHANGHAI", "上海", "SHA"],
  ["CNNGB", "NINGBO", "宁波"],
  ["CNSHK", "SHEKOU", "蛇口"],
  ["CNNSA", "NANSHA", "南沙"],
  ["CNTAO", "QINGDAO", "青岛"],
  ["CNYNT", "YANTAI", "烟台"],
  ["CNSHP", "QINHUANGDAO", "秦皇岛"],
  ["CNRZH", "RIZHAO", "日照"],
  ["CNYPG", "YANGPU", "洋浦"],
  ["CNXMN", "XIAMEN", "厦门"],
  ["CNFOC", "FUZHOU (MAWEI)", "福州", "FUZHOU"],
  ["CNFOC", "FUZHOU (MAWEI)", "福州马尾", "MAWEI", "马尾"],
  ["CNHUA", "HUANGPU", "黄埔"],
  ["CNFAN", "FANGCHENGGANG", "防城港", "FANGCHENGANG"],
  ["CNNKG", "NANJING", "南京"],
  ["CNZHE", "ZHENJIANG", "镇江"],
  ["CNSAS", "SANSHUI", "三水"],
  ["CNSSN", "SANSHAN", "三山"],
  ["CNBJA", "BEIJIAO", "北滘"],
  ["CNSUD", "SHUNDE", "顺德", "SUNDE"],
  ["CNCKG", "CHONGQING", "重庆"],
  ["CNGOM", "GAOMING", "高明"],
  ["CNTLG", "TONGLING", "铜陵"],
  ["HKHKG", "HONG KONG", "香港"],
  ["TWKEL", "KEELUNG", "基隆"],
  ["TWKHH", "KAOHSIUNG", "高雄"],
  ["TWTXG", "TAICHUNG", "台中"],
  ["TWTYN", "TAOYUAN", "桃园"],
  // Japan
  ["JPTYO", "TOKYO", "东京"],
  ["JPYOK", "YOKOHAMA", "横滨"],
  ["JPNGO", "NAGOYA", "名古屋"],
  ["JPOSA", "OSAKA", "大阪"],
  ["JPUKB", "KOBE", "神户"],
  ["JPHKT", "HAKATA", "博多"],
  ["JPKWS", "KAWASAKI", "川崎"],
  ["JPSMZ", "SHIMIZU", "清水"],
  ["JPYKK", "YOKKAICHI", "四日市"],
  ["JPMOJ", "MOJI", "门司"],
  ["JPSDJ", "SENDAI", "仙台"],
  ["JPTKY", "TOKUYAMA", "德山"],
  ["JPSBK", "SAKAISENBOKU", "堺泉北"],
  ["JPHIC", "HITACHINAKA", "日立那珂"],
  ["JPMIZ", "MIZUSHIMA", "水岛"],
  ["JPFKY", "FUKUYAMA", "福山"],
  ["JPHIJ", "HIROSHIMA", "广岛"],
  ["JPTMK", "TOMAKOMAI", "苫小牧"],
  ["JPTAK", "TAKAMATSU", "高松"],
  ["JPHHE", "HACHINOHE", "八户"],
  // Korea
  ["KRINC", "INCHEON", "仁川", "INCHON"],
  ["KRINC", "INCHEON NEW PORT", "仁川新港"],
  ["KRINC", "INCHEON OLD PORT", "仁川旧港"],
  ["KRPUS", "BUSAN", "釜山", "PUSAN"],
  ["KRPUS", "BUSAN NEW PORT", "釜山新港"],
  ["KRPUS", "BUSAN OLD PORT", "釜山旧港"],
  ["KRKAN", "GWANGYANG", "光阳", "KWANGYANG"],
  ["KRPTK", "PYEONGTAEK", "平泽"],
  // Vietnam and Thailand
  ["VNHPH", "HAIPHONG", "海防"],
  ["VNSGN", "HO CHI MINH", "胡志明市", "胡志明", "HO CHI MINH CITY"],
  ["VNDAD", "DA NANG", "岘港"],
  ["VNUIH", "QUI NHON", "归仁", "QUY NHON"],
  ["THBKK", "BANGKOK", "曼谷"],
  ["THBKK", "BANGKOK PAT", "曼谷 PAT"],
  ["THLCH", "LAEM CHABANG", "林查班"],
  ["THLKB", "LAT KRABANG", "莱卡邦"],
  // Philippines and Indonesia
  ["PHILO", "ILOILO", "伊洛伊洛"],
  ["PHMNN", "MANILA NORTH", "马尼拉北港", "MANILA (NORTH PORT)"],
  ["PHMNS", "MANILA SOUTH", "马尼拉南港", "MANILA (SOUTH PORT)"],
  ["PHCEB", "CEBU", "宿务"],
  ["PHDVO", "DAVAO", "达沃"],
  ["PHCDO", "CAGAYAN DE ORO", "卡加延德奥罗", "CAGAYAN"],
  ["PHBTG", "BATANGAS", "八打雁"],
  ["PHSFS", "SUBIC", "苏比克湾", "苏比克"],
  ["IDJKT", "JAKARTA", "雅加达"],
  ["IDSRG", "SEMARANG", "三宝垄"],
  ["IDSUB", "SURABAYA", "泗水"],
  ["IDBAT", "BATAM", "巴淡", "巴淡岛"],
  // Malaysia, Brunei and Singapore
  ["MYKCH", "KUCHING", "古晋", "KCH"],
  ["MYBTU", "BINTULU", "民都鲁", "BTU"],
  ["MYBKI", "KOTA KINABALU", "亚庇", "KK", "BKI", "哥打基纳巴卢"],
  ["MYPKG", "PORT KLANG", "巴生港"],
  ["MYWSP", "PORT KLANG WEST", "巴生西港"],
  ["MYPEN", "PENANG", "槟城"],
  ["MYPGU", "PASIR GUDANG", "巴西古当"],
  ["MYSBW", "SIBU", "诗巫"],
  ["MYMYY", "MIRI", "美里"],
  ["MYTWU", "TAWAU", "斗湖"],
  ["MYSDK", "SANDAKAN", "山打根"],
  ["MYLAB", "LABUAN", "纳闽"],
  ["BNMUA", "MUARA", "文莱摩拉港", "BRUNEI", "文莱", "摩拉"],
  ["SGSIN", "SINGAPORE", "新加坡"],
  // Cambodia, Bangladesh, Myanmar, India and Nepal
  ["KHSHV", "SIHANOUKVILLE", "西哈努克港", "西港"],
  ["KHPPH", "PHNOM PENH", "金边"],
  ["BDCGP", "CHATTOGRAM", "吉大港", "CHITTAGONG"],
  ["MMRGN", "YANGON", "仰光"],
  ["INMAA", "CHENNAI", "钦奈", "金奈"],
  ["INVTZ", "VIZAG", "维萨卡帕特南"],
  ["INCCU", "KOLKATA", "加尔各答", "CALCUTTA"],
  ["INHAL", "HALDIA", "哈尔迪亚"],
  ["NPBSI", "BIRGUNJI", "比尔甘杰", "BIRGUNJ"],
  ["INDUR", "DURGAPUR", "杜尔加布尔"],
  ["INSIL", "SILIGURI", "西里古里"],
  ["INBLR", "BANGALORE", "班加罗尔"],
  // One source sheet uses this name. Its port was never confirmed, so it only answers to the name itself.
  ["LIANYUGANG", "LIANYUGANG", "LIANYUGANG"]
];

const ORIGINS = ["MYBKI", "MYBTU", "MYKCH", "CNSHA", "MYPKG", "MYMYY", "MYSBW", "BNMUA"];

const text = value => String(value ?? "").normalize("NFKC").trim().toUpperCase();
// Spaces and punctuation do not matter, and 上海港 is 上海. 香港 and 新港 stay whole.
const nameKey = value => text(value).replace(/[^\p{L}\p{N}]+/gu, "").replace(/(?<=\p{Script=Han}{2})港$/u, "");
export const { samePort } = globalThis.SitcRates;

let names, codes;
function load() {
  names = new Map();
  codes = new Map();
  const add = (port, others = []) => {
    if (!codes.has(port.code)) codes.set(port.code, port);
    for (const name of [port.nameEn, port.nameCn, ...others]) {
      if (nameKey(name) && !names.has(nameKey(name))) names.set(nameKey(name), port);
    }
  };
  for (const [code, nameEn, nameCn, ...others] of PORTS) add({ code, nameEn, nameCn }, others);
  const file = new URL("../data/port-coordinates.json", import.meta.url);
  for (const row of Object.values(JSON.parse(readFileSync(file, "utf8")).ports)) {
    // "MANILA" alone does not say which of its two harbours a price is for.
    if (row.port_code === "PHMNL") continue;
    const code = samePort(row.port_code);
    // "哥打基纳巴卢(亚庇)" and "VUNG TAU / CAI MEP" name one port twice.
    const others = [row.port_name, row.port_name_cn].flatMap(name => [name, ...name.split(/[()/]/)]);
    add(codes.get(code) || { code, nameEn: row.port_name, nameCn: row.port_name_cn }, others);
  }
}

// The port behind a name or a code, or null when none of the lists has it or two ports share the name.
export function findPort(value) {
  if (!names) load();
  const whole = text(value);
  const plain = whole.replace(/\s*\([^)]*\)\s*/g, " ").trim();
  const listed = names.get(nameKey(whole)) || names.get(nameKey(plain)) || codes.get(samePort(whole));
  if (listed) return { ...listed };
  const { status, port } = SitcPorts.resolve(whole);
  if (status !== "exact") return null;
  const code = samePort(port.code);
  return { ...(codes.get(code) || { code, nameEn: port.name, nameCn: port.localName || port.name }) };
}

// For lookups. A code on no list stays as it is, so that it finds no price instead of another port's.
export function portCode(value) {
  const code = text(value);
  return findPort(code)?.code || (/^[A-Z]{2}[A-Z0-9]{3}$/.test(code) ? code : "");
}

// Sheets are often named after their origin with something added: "KK 2026", "古晋运价".
export function originInTitle(title) {
  const port = findPort(title);
  if (port) return port.code;
  const words = " " + text(title).replace(/[^\p{L}\p{N}]+/gu, " ") + " ";
  const row = PORTS.find(([code, ...all]) => ORIGINS.includes(code) && all.some(name =>
    /\p{Script=Han}/u.test(name) ? words.includes(name) : words.includes(" " + name + " ")));
  return row ? row[0] : "";
}

// Every port with a name in the price sheets, for the port pickers.
export function pricePorts() {
  return [...new Map([...PORTS].reverse().map(([code, nameEn, nameCn]) => [code, { code, nameEn, nameCn }])).values()].reverse();
}
