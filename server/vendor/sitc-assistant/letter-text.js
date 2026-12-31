// How customers write numbers, dates, containers and cargo words in a letter.
// This file belongs to the website. Booking assistant 0.8.49 knows fewer notations, see docs/assistant-parity.md.
(function (root) {
  'use strict';
  const plain = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  const upper = value => plain(value).toUpperCase();
  const says = value => /\p{L}{2}|\d|\p{Script=Han}/u.test(value);

  // 18,000 is eighteen thousand. 18.000 is that in Indonesia and eighteen in China and Thailand: "other" is the second reading.
  // A whole count cannot have a fraction, so 1.250 cartons are 1250.
  function readNumber(value, whole = false) {
    const match = /^([+-]?)(\d(?:[\d.,]*\d)?) ?(.*)$/.exec(plain(value));
    if (!match) return null;
    const [, sign, digits, unit] = match;
    const number = /^\d+(?:\.\d+)?$/.test(digits) ? digits
      : /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(digits) ? digits.replaceAll(',', '')
        : /^\d{1,3}(?:(?:\.\d{3})+,\d+|(?:\.\d{3}){2,})$/.test(digits) ? digits.replaceAll('.', '').replace(',', '.')
          : /^\d+,\d{1,2}$/.test(digits) ? digits.replace(',', '.') : '';
    if (!number) return null;
    const thousands = /^[1-9]\d{0,2}\.\d{3}$/.test(digits) ? digits.replace('.', '') : '';
    if (whole && thousands && !digits.endsWith('.000')) return { value: sign + thousands, other: '', unit };
    return { value: sign + number, other: thousands && sign + thousands, unit };
  }

  function readTemperature(value) {
    const match = /^(MINUS|零下|负|[-−–]|\+|PLUS)? ?(\d+(?:\.\d+)?) ?(?:°|度|DEG(?:REES?)?\.?)? ?(C|F|CELSIUS|FAHRENHEIT)?\.?$/.exec(upper(value));
    if (!match) return null;
    const below = match[1] && !/^(?:\+|PLUS)$/.test(match[1]);
    return { degrees: (below ? '-' : '') + match[2], unit: match[3]?.[0] || '' };
  }

  function payTerm(value) {
    const term = upper(value).replace(/^(?:(?:OCEAN )?(?:FREIGHT|FRT)|O\/F) (?:IS )?|^海?运费 ?|[.。]$/g, '').replace(/[ -]/g, '');
    return /^(?:PREPAID|PPD|PP|预付)$/.test(term) ? 'PP' : /^(?:COLLECT|CC|到付)$/.test(term) ? 'CC' : '';
  }

  // 500 CTNS / 18000 KGS / 25 CBM
  function readMeasures(value) {
    const heading = /^(?:TOTAL|合计|总计|共|件毛体) ?:? ?/, text = upper(value), parts = [];
    if (text.length > 300) return null;
    const rest = text.replace(heading, '')
      .replace(/(\d[\d.,]*) ?([A-Z][A-Z0-9.^]*|\p{Script=Han}+)/gu, (part, number, unit) => { parts.push({ text: part, unit }); return ' '; });
    return parts.length > 1 && !/[^ /,;|、+&-]/.test(rest) ? { parts, total: heading.test(text) } : null;
  }

  const month = '(JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUNE?|JULY?|AUG(?:UST)?|SEPT?(?:EMBER)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)\\.?';
  const monthNumber = name => 'JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC'.indexOf(name.slice(0, 3)) / 3 + 1;
  const weekday = '(?:(?:MON|TUES?|WED(?:NES)?|THU(?:RS?)?|FRI|SAT(?:UR)?|SUN)(?:DAY)?\\.?|(?:星期|周|礼拜)[一二三四五六日天])';
  const dayFirst = new RegExp(`^(\\d{1,2})[ \\-/.,]*${month}(?:[ \\-/.,']*(\\d{4}|\\d{2}))?$`);
  const monthFirst = new RegExp(`^${month} ?(\\d{1,2})$|^${month}[ \\-/.]*(\\d{1,2})[ \\-/.,]+(\\d{4})$`);
  const around = [new RegExp(`^${weekday},? ?`), new RegExp(`[ ,(]*${weekday}\\)?$`), /(?: |T)\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?: ?[AP]M|Z)?$/];

  // The day as YYYY-MM-DD, or nothing when the text leaves more than one day open.
  // order says how 08/01/2027 is meant: DMY, MDY, or AUTO when nobody knows.
  function readDate(value, order = 'AUTO', now = new Date()) {
    let words = upper(value);
    for (const pattern of around) words = words.replace(pattern, '');
    words = words.replace(/(\d)(?:ST|ND|RD|TH)(?![A-Z])/, '$1').replace(/ ?([年月日号]) ?/g, '$1');
    const calendar = (year, month, day) => {
      const date = new Date(Date.UTC(year, month - 1, day));
      return date.getUTCMonth() === month - 1 && date.getUTCDate() === Number(day) ? date.toISOString().slice(0, 10) : '';
    };
    const today = /^\d{4}-\d{2}-\d{2}$/.test(now) ? now : calendar(now.getFullYear(), now.getMonth() + 1, now.getDate());
    const ahead = date => (Date.parse(date) - Date.parse(today)) / 86400000;
    const year = Number(today.slice(0, 4));
    // A departure lies ahead or a few weeks back. That settles a missing year and one of two digits.
    const dated = (y, m, d) => {
      if (y?.length === 4) return calendar(y, m, d);
      if (!y) return [year - 1, year, year + 1].map(item => calendar(item, m, d)).find(date => date && ahead(date) >= -60) || '';
      const date = calendar(2000 + Number(y), m, d);
      return date && ahead(date) >= -60 && ahead(date) < 306 ? date : '';
    };
    let match;
    if ((match = /^(?:(\d{4}|\d{2})年)?(\d{1,2})月(\d{1,2})[日号]?$/.exec(words))) return dated(match[1], match[2], match[3]);
    if ((match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(words) || /^(\d{4})(\d{2})(\d{2})$/.exec(words))) return dated(match[1], match[2], match[3]);
    if ((match = dayFirst.exec(words))) return dated(match[3], monthNumber(match[2]), match[1]);
    if ((match = monthFirst.exec(words))) return dated(match[5], monthNumber(match[1] || match[3]), match[2] || match[4]);
    const notation = String(order || 'AUTO').toUpperCase();
    if ((match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})$/.exec(words))) {
      const [, a, b, c] = match, days = { DMY: dated(c, b, a), MDY: dated(c, a, b), YMD: dated(a, b, c) };
      if (notation !== 'AUTO') return days[notation] || days.YMD;
      const found = new Set(Object.values(days).filter(Boolean));
      return found.size === 1 ? [...found][0] : '';
    }
    if ((match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(words) || /^(\d{1,2})[/.](\d{1,2})$/.exec(words))) {
      const [, a, b, y] = match;
      if (notation === 'AUTO' && a <= 12 && b <= 12 && Number(a) !== Number(b)) return '';
      return (notation === 'AUTO' ? b <= 12 : notation === 'DMY') ? dated(y, b, a) : dated(y, a, b);
    }
    return '';
  }

  // 40HQ, 40'HC, 40 FT HIGH CUBE and 40 高柜 are one type.
  const kinds = { DC: 'GP', DV: 'GP', DRY: 'GP', STD: 'GP', STANDARD: 'GP', 普柜: 'GP', 普箱: 'GP', HQ: 'HC', HIGHCUBE: 'HC', 高柜: 'HC', 高箱: 'HC' };
  const box = '(20|40|45) ?(?:([\'’′´`]{1,2}|FT\\.?|FEET|尺|呎) ?)?-?(GP|DC|DV|DRY|STD|STANDARD|HC|HQ|HIGH ?CUBE|RF|RH|HR|OT|FR|TK|HH|OH|FH|T1|普柜|普箱|高柜|高箱)';
  const typeOf = (size, kind) => size + (kinds[kind.replace(' ', '')] || kind);
  const amounts = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, SEVEN: 7, EIGHT: 8, NINE: 9, TEN: 10, 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5 };
  const amount = `(\\d{1,4}|${Object.keys(amounts).join('|')})`;
  const units = '(?:UNITS?|CONTAINERS?|CNTRS?|SETS?|NOS?\\.?|个|只|台|条)';
  const measured = '(?:M?TS?|TONS?|TONNES?|KGS?|CBM|M3|CMS?|MMS?|FT|CTNS?|CARTONS?|PKGS?|PACKAGES?|PALLETS?|PLTS?|BAGS?|PCS|PIECES?|DRUMS?|ROLLS?)(?![A-Z0-9])';
  const assistantBoxes = new RegExp(`(-?\\d+(?:\\.\\d+)?) ?[X×*] ?((?!\\d{2}${measured})\\d{2}(?=\\d*[A-Z])[A-Z0-9]{2,3})(?![A-Z0-9])`, 'g');
  const countedBoxes = new RegExp(`(?<![A-Z\\d.])${amount}(?: ?\\( ?${amount} ?\\))?( ?${units})?( ?[X×*] ?| ?)${box}(?![A-Z0-9])`, 'g');
  const boxesCounted = new RegExp(`${box} ?[X×*] ?(\\d{1,3})(?!\\d|\\.\\d|,\\d{3}(?!\\d)| ?${measured})(?: ?${units})?`, 'g');

  function boxType(value) {
    const match = new RegExp(`^${box}$`).exec(upper(value));
    return match ? typeOf(match[1], match[3]) : '';
  }

  // The containers of a text in their order, and what the text says besides them. Loose notations such as 2 x 40 HC count
  // under a container label, or where a line holds nothing else.
  function readBoxes(value, labelled = false) {
    const read = loose => {
      const rows = [];
      let rest = upper(value);
      const take = (pattern, row) => {
        rest = rest.replace(pattern, (...found) => {
          const [type, quantity] = row(found) || [];
          if (!type) return found[0];
          rows.push({ at: found.at(-2), type, quantity: String(quantity) });
          return ' '.repeat(found[0].length);
        });
      };
      // An unknown type under a label is shown to the person who books. In other text it can be a size, such as 10 X 20MM.
      take(assistantBoxes, ([, quantity, type]) => (labelled || boxType(type) || /^[24]00T$|^400H$/.test(type)) && [type, quantity]);
      take(countedBoxes, ([, first, again, unit, link, size, mark, kind]) => {
        const count = Number(first) || amounts[first], repeated = again && (Number(again) || amounts[again]);
        const times = link.trim(), clear = times ? mark || loose : loose && (unit || again || !/\d/.test(first));
        return clear && count && (!repeated || repeated === count) && [typeOf(size, kind), count];
      });
      if (loose) take(boxesCounted, ([, size, , kind, count]) => [typeOf(size, kind), count]);
      return { rows: rows.sort((a, b) => a.at - b.at), rest: leftOver(rest) };
    };
    const all = read(true);
    return labelled || !says(all.rest) ? all : read(false);
  }

  const word = pattern => `(?<![A-Z])(?:${pattern})(?![A-Z0-9])`;
  const danger = `${word('(?:DANGEROUS|HAZARDOUS|HAZMAT|(?:SEMI[ -]?)?HAZ|IMDG|D\\.?G\\.?(?!\\.? ?-?SETS?(?![A-Z])))(?: (?:GOODS?|CARGO|MATERIALS?|CHEMICALS?|SHIPMENT))?')}|危险(?:货物|化学品|货|品)|危化品|危品|半危|全危`;
  // A printed form says what to do with dangerous goods. That says nothing about this cargo.
  const ifDanger = `(?:危险(?:货物|品)|危化品|危品)(?:货物)?(?:请|需|须)(?:另)?(?:附|提供|注明|填写)|(?:如|若|如果|如为|如是)(?:有|为|是|属)?(?:危险(?:货物|品)|危化品|危品)|(?<![A-Z])(?:IF|FOR|IN CASE OF|WHEN) (?:THE |IS |IT |ANY |CARGO )*(?:DANGEROUS|HAZARDOUS|DG)(?: (?:GOODS?|CARGO))?(?![A-Z])`;
  const notDanger = `(?<![A-Z])(?:NON|NOT|NO|WITHOUT|EXCLUDING)[ -]?(?:(?:AN?|ANY|CLASSIFIED|CONSIDERED|REGULATED|AS|FOR) )*(?:${danger.replaceAll('(?<![A-Z])', '')})|(?:非|不是|不属于?|不含有?|没有|无|并非|不涉及)(?:任何)?(?:${danger})|非危|(?:${danger}) ?[?:=] ?(?:(?:NO|N|N\\/A)(?![A-Z0-9/.])|否|无)`;
  const division = '(?:1(?:\\.[1-6])?|2(?:\\.[1-3])?|4(?:\\.[1-3])?|[56](?:\\.[12])?|[3789])';
  const imoClass = `(?<![A-Z])(?:(?:IMO |IMDG |DG |HAZ )?CLASS|IMO|IMDG)(?: NO\\.?)?[ :.#-]*(${division})(?![.\\d]*\\d)|(?<![\\d.])(${division}) ?类(?![型别似目])`;
  const unNumber = '(?<![A-Z])UN ?(?:(?:NO|NUMBER)\\.?|编号|号)? ?[#:.-]? ?([0-3]\\d{3})(?!\\d)';
  const packingGroup = '(?<![A-Z])(?:P\\.?G\\.?|PKG\\.? (?:GROUP|GR)\\.?|PACK(?:ING|AGING|AGE) GROUP|包装(?:类别?|等级|组)) ?[:.]? ?(III|II|I)(?![A-Z0-9])';
  const boxNoun = '(?:CONTAINERS?|CNTRS?|CTNRS?|BOX(?:ES)?|UNITS?|箱|柜)';
  const ownBox = `${word('S\\.?O\\.?C\\.?')}|(?<![A-Z])SHIPPER(?:'?S)?[ -]OWN(?:ED)?(?![A-Z])`;
  const ownBoxOf = `(?:${ownBox}) ?${boxNoun}|${boxNoun} ?(?:IS |ARE |[:(-] ?)?${word('S\\.?O\\.?C\\.?')}|(?:货主|客户|客人|发货人)?(?:自备|自有)(?:集装)?[箱柜]|货主[箱柜]`;
  const notOwnBox = `(?:(?<![A-Z])(?:NON|NOT|NO)[ -]?|非|不是|不用)(?:${ownBox}|${ownBoxOf})|${word('COC')} ?[/|] ?${word('SOC')}|${word('SOC')} ?[/|] ?${word('COC')}`;
  const hanger = `挂衣[箱柜]?|${word('GOH|(?:GARMENTS? ON )?HANGERS?|HANGING(?: GARMENTS?)?')}`;
  const hangerOf = `挂衣[箱柜]|${word('GOH|HANGING(?: GARMENTS?)?')} ?${boxNoun}|${word('GARMENTS? ON HANGERS?')}`;
  const oversize = `(?<![A-Z])OVER[ -]?(?:HEIGHT|WIDTH|LENGTH|SIZED?)(?![A-Z])|OUT OF GAUGE|${word('O\\.?O\\.?G\\.?')}|超[高宽长限]|超尺寸`;
  const cold = `${word('FROZEN|CHILLED|REFRIGERATED|REEFER|KEEP COOL')}|(?<![A-Z])(?<![\\d-] ?)(?:[-−–]|MINUS) ?\\d{1,2}(?:\\.\\d)? ?(?:°|DEG(?:REES?)?\\.?)? ?C(?![A-Z])|冷冻|冷藏|速冻|冻货|冻柜|冷柜|保鲜|恒温|零下`;
  const without = pattern => `(?<![A-Z])(?:NON|NOT|NO|WITHOUT)[ -]?(?:AN? |ANY |BE )?(?:${pattern.replaceAll('(?<![A-Z])', '')})|(?:不[是用需要]{0,2}|没有?|无需?|未|非)(?:${pattern})`;
  const has = (text, pattern) => new RegExp(pattern).test(text);
  const drop = (text, pattern) => text.replace(new RegExp(pattern, 'g'), ' ');

  const yes = /^(?:YES|Y|TRUE|是|有)(?![A-Z0-9])/, no = /^(?:(?:NO|N|N\/A|NA|NIL|NONE|FALSE)(?![A-Z0-9])|否|无|没有|不|-+$|\/$)/;
  const dangerLabel = `^(?:IS |是否(?:为|属于)?)?(?:${danger})(?: ?\\(.*\\))?\\??$`;
  const choices = /^(?:[□☐○[\] ]*(?:DRY|GENERAL(?: CARGO)?|REEFER|RF|DG|NON-?DG|SPECIAL|OOG|普货|普柜|冷柜|冻柜|危险品|特种箱)[ :]*(?:[/|,、] ?|$)){2,}$/;

  // UN numbers with their class and packing group, and words that tell of dangerous goods or deny them.
  function readDangerous(value) {
    const text = drop(upper(value).replace(/[□☐○] ?[^ □☐○☑✓√■●]+/g, ' '), ifDanger);
    const result = { uns: [], imoClass: '', mentioned: false, declared: false, denied: false };
    const [, label, answer] = /^([^:=]+?) ?[:=] ?(.*)$/.exec(text) || [];
    if (label && has(label, dangerLabel)) {
      if (!answer) return result;
      if (no.test(answer)) return { ...result, denied: true };
      result.declared = yes.test(answer);
    }
    if (choices.test(text)) return result;
    const rest = drop(text, notDanger), numbers = [...text.matchAll(new RegExp(unNumber, 'g'))];
    const classOf = part => new RegExp(imoClass).exec(part)?.slice(1).find(Boolean) || '';
    result.uns = numbers.map((match, i) => {
      const about = numbers.length === 1 ? text : text.slice(match.index, numbers[i + 1]?.index);
      return { unNo: match[1], imoClass: classOf(about), packageGroup: new RegExp(packingGroup).exec(about)?.[1] || '' };
    });
    result.denied = rest !== text;
    result.imoClass = classOf(rest);
    result.mentioned = has(rest, danger);
    return result;
  }

  // Words about the containers. In a text about containers SOC alone is clear, elsewhere it can be a chip or a port.
  function readEquipment(value, aboutBoxes = false) {
    const text = upper(value), [, label = '', answer = ''] = /^([^:=]+?) ?[:=] ?(.*)$/.exec(text) || [], own = drop(text, notOwnBox);
    const asked = has(label, word('SOC')) && (yes.test(answer) || has(answer, `^${word('S\\.?O\\.?C\\.?')}$`));
    return { soc: asked || !no.test(answer) && has(own, aboutBoxes ? `${ownBox}|${ownBoxOf}` : ownBoxOf),
      hanging: has(drop(text, without(hanger)), aboutBoxes ? hanger : hangerOf),
      oversize: has(drop(text, without(oversize)), oversize), cold: has(drop(text, without(cold)), cold) };
  }

  // What remains of a text after the words that this file understands.
  function leftOver(value) {
    return [ifDanger, notDanger, unNumber, imoClass, packingGroup, danger, notOwnBox, ownBoxOf, ownBox, hanger,
      word(`COC|FCL|ONLY|AND|YES|NO|N\\/A|TYPE|SIZE|QTY|QUANTITY|NOR|NON[ -]OPERATING REEFER|${boxNoun}|${units}`), '冻代干|集装箱|[箱柜及和共是否]'].reduce(drop, upper(value));
  }

  const greeting = [
    /^(?:DEAR|HI|HELLO|HEY)(?![A-Z])[\p{L} .&/]{0,40}[,.!: ~]*$/u, /^GOOD (?:DAY|MORNING|AFTERNOON|EVENING)(?![A-Z])[\p{L} ]{0,30}[,.!: ~]*$/u, /^(?:您好|你好|早上好|下午好|大家好|各位好)[,.。!:~ ]*$/,
    /^(?:(?:PLS|PLEASE|KINDLY|HELP|TO|BOOK|ARRANGE|MAKE|THE|A|THIS|NEW|OUR|SPACE|BOOKING|SHIPMENT|CARGO|FOR|US|ME|AS|PER|WITH|FOLLOWING|DETAILS?|INFO(?:RMATION)?|BELOW|FOLLOWS?|ATTACHED|AND|CONFIRM)(?![A-Z])[ ,.:]*)+$/,
    /^(?:请|麻烦|烦请)?(?:帮忙|协助)?(?:安排)?[订定]舱(?:如下|资料如下|信息如下)?[,.。!: ]*(?:谢谢)?[.。!]*$/,
    /^(?:(?:SITC|JIAXIANG|CONTAINER|LINES?|SHIPPING|BOOKING|ENTRUSTMENT|CARGO|SHIPMENT|EXPORT|SEA|OCEAN|FREIGHT|FCL)(?![A-Z])[ -]?)+(?:FORM|REQUEST|NOTE|ORDER|INSTRUCTIONS?|SHEET|LETTER|DETAILS?|INFO(?:RMATION)?)$/,
    /^(?:出口|海运|集装箱|货物)*(?:托书|托运单|委托书|订舱(?:委托书|单|资料|信息|托书)?)$/, /^(?:N\/?A|NIL|NONE|YES|NO|KGS?|CBM|无|\d{1,2}[.)]?)$/,
  ];
  const closing = /^(?:(?:BEST|KIND|WARM|WITH|MANY) )*(?:REGARDS|B\.?RGDS|RGDS|THANKS?|THX|SINCERELY)(?: (?:YOU|AND|&|IN ADVANCE|A LOT|(?:SO|VERY) MUCH|BEST|KIND|WARM|REGARDS))*[,.! ]*$|^(?:此致|敬礼|祝好|顺祝商祺|祝商祺|(?:多?谢谢?|感谢|辛苦了?)(?:配合|支持|帮忙|合作)?)[,.。!~ ]*$/;
  const request = /(?<![A-Z])(?:TELEX|(?:SEA ?)?WAY ?BILL|SURRENDER(?:ED)?|URGENT(?:LY)?|ASAP|PLS|PLEASE|KINDLY|MUST|NEED(?:S|ED)?|REQUIRED?|REQUEST(?:ED)?|NOTE|SHIP|LOAD|DELIVER|SEND|HOLD|USE|KEEP|HANDLE|FRAGILE|AVOID|ARRANGE|PROVIDE|ADVISE|CANCEL(?:LED)?|CHANGED?|BEFORE|AFTER|NOT|ONLY)(?![A-Z])|电放|海运单|合同|约号|请|务必|需要|注意|加急|必须|不要|勿|易碎|防潮|避免|取消|更改|改为/;
  const contact = /^(?:TEL|FAX|MOB|CELL|PHONE|HP|DIRECT|OFFICE|E-?MAIL|MAIL|WEB|WWW|HTTP|WECHAT|WHATSAPP|QQ|SKYPE|LINE|ADD|DID|EXT|[A-Z](?![A-Z])|电话|手机|邮箱|地址|微信|传真|网址|邮编)|: ?[+\d() .-]{6,}$|@/;
  // A cell with nothing beside it: a heading or a label left blank, unless it asks for something.
  const heading = text => !request.test(text) && !/\d| [-–—] /.test(text) && (/\p{Script=Han}/u.test(text) ? text.length <= 8 : text.split(' ').length <= 4);

  // A field of a form without an answer, such as "Vessel:" or "Humidity - N/A".
  function leftBlank(text) {
    const [, note] = /^[^:]{1,60}?(?:[:=]| [-–—]) ?N\/?A((?: (?:FOR|IF|WHEN|UNLESS) .*)?)$/.exec(text) || [];
    return note === undefined ? /^[^:]{1,60}[:=] ?(?:NIL|NONE|TBA|TBC|-+|\/|无)?$/.test(text) : !request.test(note);
  }

  // The lines that no field took, without salutations, rules, labels left blank and the sender's signature.
  // lines, in the order of the letter: { raw, unused, rest: what was not understood, alone: a cell with nothing beside it }
  function unusedLines(lines) {
    let signature = false;
    const seen = new Set();
    return lines.filter(({ raw, unused, rest = raw, alone }) => {
      const text = upper(raw), open = upper(rest);
      if (!unused) { signature = false; return false; }
      if (closing.test(text)) { signature = true; return false; }
      if (!says(leftOver(open)) || seen.has(text) || greeting.some(pattern => pattern.test(open))) return false;
      if (text.split(' | ').every(part => leftBlank(part) || alone && heading(part))) return false;
      if (signature && !request.test(text) && (contact.test(text) || !/^[^:]{2,60}: ?\S/.test(text))) return false;
      seen.add(text);
      return true;
    });
  }

  // The text as the customer wrote it, and of a long one the part that holds the words in question.
  function excerpt(value, found) {
    const text = String(value).replace(/\s+/g, ' ').trim();
    return text.length <= 120 ? text : (text.split(/(?<=[,;，；。]|\. )/).find(found) || text).trim().slice(0, 120);
  }

  // Names that are only read where a fitting value follows, because they also head columns and amounts of money.
  const looseNames = {
    '@container': ['CONTAINERS', 'NO. OF CONTAINERS', 'NUMBER OF CONTAINERS', 'CONTAINER QUANTITY', 'CONTAINER QTY', 'CONTAINER VOLUME', 'CONTAINER SIZE', 'CNTR', 'EQUIPMENT', '柜量', '柜型', '柜型柜量'],
    'fields.packages': ['PACKAGES', 'PKGS', 'NO OF PKGS', 'NUMBER OF PACKAGES', 'TOTAL PACKAGES', 'TOTAL PKGS', '总件数'],
    'fields.grossWeight': ['WEIGHT', 'TOTAL WEIGHT', 'TOTAL GROSS WEIGHT', 'TOTAL G.W.', '重量', '总毛重', '总重量'],
    'fields.netWeight': ['TOTAL NET WEIGHT', '总净重'],
    'fields.volume': ['MEASUREMENT', 'MEAS', 'VOLUME CBM', 'TOTAL CBM', 'TOTAL VOLUME', 'TOTAL MEASUREMENT', '体积', '总体积'],
    'fields.etd': ['ETD DATE', 'DEPARTURE DATE', '开航日', '开航日期', '预计开航日', '开船日', '开船日期'],
    'fields.commodity': ['DESCRIPTION OF GOODS', 'GOODS DESCRIPTION', 'DESCRIPTION OF CARGO', '货名', '货物名称'],
    'fields.payType': ['PAYMENT', 'PAYMENT TERM', 'PAYMENT METHOD', 'FREIGHT', 'FREIGHT TERM', 'FREIGHT TERMS', 'OCEAN FREIGHT', 'O/F', '运费', '海运费'],
  };
  function fits(path, value) {
    const text = upper(value);
    if (path === '@container') return readBoxes(text, true).rows.length > 0;
    if (path === 'fields.payType') return Boolean(payTerm(text));
    if (path === 'fields.commodity') return /\p{L}{2}/u.test(text) && !/^(?:(?:PLS |PLEASE )?(?:SEE|REFER|AS PER)(?![A-Z])|(?:TBA|TBC|N\/?A|NIL|NONE)$|见附|详见|如[下附])/.test(text);
    if (path === 'fields.etd') return Boolean(readDate(text)) || /^\d{1,4}[-/.]\d/.test(text);
    return /^[+-]?\d/.test(text);
  }

  root.SitcLetterText = Object.freeze({ readNumber, readTemperature, payTerm, readMeasures, readDate, boxType, readBoxes, readDangerous, readEquipment,
    says, unusedLines, excerpt, looseNames, fits });
  if (typeof module === 'object' && module.exports) module.exports = root.SitcLetterText;
})(typeof globalThis !== 'undefined' ? globalThis : this);
