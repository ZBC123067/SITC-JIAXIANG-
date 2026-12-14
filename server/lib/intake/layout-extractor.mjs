/* SITC JIAXIANG · Shipping Document Layout & Semantic Graph Extractor (P10-R3)
 * Zero-cost, deterministic + 2D table-topology extractor for booking notes, S/I forms,
 * multi-column Word/Excel/PDF tables, OCR bounding-box grids, and free-form emails.
 */

// Canonical field matchers ordered from most specific to broader aliases
const FIELD_LABEL_SPECS = [
  {
    field: "containers",
    re: /^(?:container\s*type\s*[&/and+\s]*q(?:uanti)?ty|cntr\s*type\s*[&/]*\s*qty|equipment\s*(?:type\s*&\s*)?qty|container\s*size\s*[&/]*\s*type(?:\s*[&/]*\s*qty)?|volume\s*of\s*container|箱型\s*[与和及/&\s]*箱量|柜型\s*[与和及/&\s]*柜量|箱量\s*[与和及/&\s]*箱型|集装箱型量)$/i
  },
  {
    field: "container_type",
    re: /^(?:container\s*type|cntr\s*type|cntr\s*size|equipment\s*type|箱型|柜型)$/i
  },
  {
    field: "container_quantity",
    re: /^(?:container\s*q(?:uanti)?ty|cntr\s*qty|no\.?\s*of\s*containers?|箱量|柜量|总柜数)$/i
  },
  {
    field: "pol",
    re: /^(?:p\.?o\.?l\.?|port\s+of\s+loading|loading\s+port|load\s+port|origin\s+port|place\s+of\s+receipt(?:\s*\/\s*pol)?|起运港|装货港|装港|始发港)$/i
  },
  {
    field: "pod",
    re: /^(?:p\.?o\.?d\.?|port\s+of\s+discharge|discharge\s+port|discharging\s+port|destination\s+port|final\s+destination|place\s+of\s+delivery|目的港|卸货港|卸港|交货地)$/i
  },
  {
    field: "etd",
    re: /^(?:e\.?t\.?d\.?|est(?:imated)?\.?\s*time\s*of\s*dep(?:arture)?|sailing\s+date|departure\s+date|cargo\s+ready\s+date|crd|开船日(?:期)?|预计开船(?:日|时间)?|预计离港|船期)$/i
  },
  {
    field: "vvl",
    re: /^(?:vvl|vessel\s*[\/&+\s]\s*voy(?:age)?(?:\s*no\.?)?|ocean\s+vessel(?:\s*\/\s*voy\.?)?|intended\s+vessel|feeder\s*\/\s*mother\s+vessel|船名\s*[\/&与和\s]*航次|船名航次|意向船次)$/i
  },
  {
    field: "requested_vessel",
    re: /^(?:vessel(?:\s+name)?|mother\s+vessel|vsl|船名)$/i
  },
  {
    field: "requested_voyage",
    re: /^(?:voyage(?:\s+no\.?)?|voy\.?(?:\s*no\.?)?|航次)$/i
  },
  {
    field: "pay_type",
    re: /^(?:pay(?:ment)?\s*type|freight\s*terms?|freight\s*payment|freight\s*payable(?:\s*at)?|payment\s*terms?|付款方式|运费条款|付费方式|结费方式)$/i
  },
  {
    field: "transport_terms",
    re: /^(?:transport(?:ation)?\s*terms?|service\s*(?:mode|terms?|type)|delivery\s*terms?|movement\s*type|shipping\s*terms?|运输条款|交接方式|运输方式)$/i
  },
  {
    field: "shipper",
    re: /^(?:shipper(?:\s*\/\s*exporter)?|exporter|consignor|发货人(?:抬头|名称)?|托运人)$/i
  },
  {
    field: "consignee",
    re: /^(?:consignee|cnee|importer|收货人(?:抬头|名称)?)$/i
  },
  {
    field: "notify_party",
    re: /^(?:notify(?:\s+party)?|1st\s+notify(?:\s+party)?|also\s+notify|通知人|通知方)$/i
  },
  {
    field: "cargo_description",
    re: /^(?:cargo\s*desc(?:ription)?|description\s+of\s+(?:goods|cargo|packages\s+and\s+goods)|commodity(?:\s+name|\s+description)?|goods\s+description|product\s+name|货物品名|货物名称|英文品名|中文品名|品名|货描|货物描述)$/i
  },
  {
    field: "shipping_mark",
    re: /^(?:shipping\s*marks?|marks?\s*(?:and|&)\s*no(?:s|umbers)\.?|marks?\s*&\s*nos\.?|marks?|唛头|运输标志|标志及号码)$/i
  },
  {
    field: "package_count",
    re: /^(?:package\s*count|no\.?\s*of\s*p(?:ac)?k(?:a)?g(?:e)?s|pkg\s*count|total\s*packages|quantity\s*of\s*packages|pks|pkgs|件数|包装数量|总件数)$/i
  },
  {
    field: "package_type",
    re: /^(?:package\s*type|kind\s*of\s*packages?|packing\s*type|pkg\s*type|packaging|包装类型|包装方式|包装单位|包装)$/i
  },
  {
    field: "package_combined",
    re: /^(?:no\.?\s*(?:&|and)\s*kind\s*of\s*packages?|packages?\s*(?:count\s*&\s*type)?|件数及包装)$/i
  },
  {
    field: "gross_weight",
    re: /^(?:gross\s*weight(?:\s*\(?(?:kgs?|mts?|tons?)\)?)?|total\s*gross\s*weight(?:\s*\(?(?:kgs?|mts?)\)?)?|g\.?w\.?(?:\s*\(?(?:kgs?|mts?)\)?)?|cargo\s*weight|weight(?:\s*\(?(?:kgs?|mts?)\)?)?|总?毛重(?:\s*\(?(?:kgs?|kg|mt|吨|公斤)\)?)?)$/i
  },
  {
    field: "volume_cbm",
    re: /^(?:size\s*\(?\s*cbm\s*\)?|volume(?:\s*\(?\s*cbm\s*\)?)?|measurement(?:\s*\(?\s*(?:cbm|m3)\s*\)?)?|meas\.?(?:\s*\(?\s*cbm\s*\)?)?|cbm|total\s*cbm|体积(?:\s*\(?\s*cbm\s*\)?)?|尺码|总方数)$/i
  },
  {
    field: "hs_code",
    re: /^(?:h\.?s\.?\s*code|harmonized\s*code|tariff\s*code|commodity\s*code|customs\s*code|海关编码|商品编码|hs编码)$/i
  },
  {
    field: "cargo_type",
    re: /^(?:cargo\s*type|cargo\s*nature|nature\s*of\s*cargo|dg\s*\/?\s*non[\s-]?dg|货物类型|货物属性|货物性质)$/i
  },
  {
    field: "remark",
    re: /^(?:remarks?|special\s*instructions?|booking\s*remarks?|notes?|备注|特别说明|订舱备注)$/i
  }
];

function normalizeOcrCjkSpacing(str = "") {
  return String(str)
    .replace(/([\u4e00-\u9fff])[ \t]+([\u4e00-\u9fff])/g, "$1$2")
    .replace(/([\u4e00-\u9fff])[ \t]+([\u4e00-\u9fff])/g, "$1$2");
}

function matchSingleLabelSpec(cleaned = "", rawForUnit = "") {
  if (!cleaned || cleaned.length > 56) return null;
  let labelUnitHint = null;
  if (/\bKGS?\b|公斤|千克/i.test(rawForUnit)) labelUnitHint = "KGS";
  else if (/\bMTS?\b|\bTONS?\b|公?吨/i.test(rawForUnit)) labelUnitHint = "MT";

  for (const spec of FIELD_LABEL_SPECS) {
    if (spec.re.test(cleaned)) {
      return { field: spec.field, labelUnitHint };
    }
  }
  return null;
}

function matchLabelSpec(rawLabel = "") {
  const raw = normalizeOcrCjkSpacing(String(rawLabel || "").trim());
  if (!raw || raw.length > 64) return null;

  const cleaned = raw
    .replace(/^(?:[*•]+|\d{1,2}[.)]\s+)/, "")
    .replace(/[*:\s：=]+$/, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return null;

  const direct = matchSingleLabelSpec(cleaned, raw);
  if (direct) return direct;

  // Support bilingual compound labels common in Asian booking forms (e.g. "起运港 POL", "预计开船 ETD", "运输条款 Transport Terms")
  // STRICT: BOTH the Chinese part and the English part must independently match the SAME canonical field!
  const bilingualMatch = cleaned.match(/^([\u4e00-\u9fff()/]+)\s*(?:\/|\s)\s*([A-Za-z][A-Za-z0-9\s.&()/]*)$/) ||
                         cleaned.match(/^([A-Za-z][A-Za-z0-9\s.&()/]*?)\s*(?:\/|\s)\s*([\u4e00-\u9fff()/]+)$/);
  if (bilingualMatch) {
    const partA = matchSingleLabelSpec(bilingualMatch[1].trim(), raw);
    const partB = matchSingleLabelSpec(bilingualMatch[2].trim(), raw);
    if (partA && partB && partA.field === partB.field) return partA;
  }

  return null;
}

/**
 * Split a single text line that may contain one or multiple inline Key: Value pairs,
 * including OCR-flattened two-column rows (e.g. "Pay Type : PREPAID Transport Terms : cy-cy"
 * or "起 运 港 POL : 巴 生 西港 目的 港 POD : 青岛").
 */
function extractInlineKeyValuePairsFromLine(rawLine = "") {
  const line = normalizeOcrCjkSpacing(rawLine);
  const pairs = [];
  const colonPositions = [];
  const colonRe = /\s*[:：]\s*/g;
  let cm;
  while ((cm = colonRe.exec(line)) !== null) {
    colonPositions.push({ colonStart: cm.index, afterColon: cm.index + cm[0].length });
  }
  if (!colonPositions.length) return pairs;

  const hits = [];
  let prevValueStart = 0;

  for (const pos of colonPositions) {
    const segmentBefore = line.slice(prevValueStart, pos.colonStart);
    if (!segmentBefore.trim()) continue;

    // 1. If this covers from the start of the line (or after explicit delimiter | / tab / 2+ spaces), try full trailing segment first
    const hardSplitIdx = Math.max(
      segmentBefore.lastIndexOf("|"),
      segmentBefore.lastIndexOf("\t")
    );
    const tailAfterHardSplit = hardSplitIdx >= 0 ? segmentBefore.slice(hardSplitIdx + 1) : segmentBefore;
    const trimmedOffset = segmentBefore.length - tailAfterHardSplit.length + (tailAfterHardSplit.length - tailAfterHardSplit.trimStart().length);
    const fullCandidate = tailAfterHardSplit.trim();

    let matched = null;
    let labelStartInLine = prevValueStart + trimmedOffset;

    if (prevValueStart === 0 || hardSplitIdx >= 0) {
      const sp = matchLabelSpec(fullCandidate);
      if (sp) {
        matched = sp;
      }
    }

    // 2. Otherwise (e.g. single-space separated 2nd column in OCR: "PREPAID Transport Terms",
    // or CJK-concatenated 2nd column: "巴生西港目的港 POD"), find the longest valid field label suffix before the colon!
    if (!matched) {
      const tokenMatches = [...tailAfterHardSplit.matchAll(/\S+/g)];
      const maxWindow = Math.min(5, tokenMatches.length);
      for (let win = maxWindow; win >= 1; win -= 1) {
        const startTok = tokenMatches[tokenMatches.length - win];
        const candStr = tailAfterHardSplit.slice(startTok.index).trim();
        const sp = matchLabelSpec(candStr);
        if (sp) {
          matched = sp;
          labelStartInLine = prevValueStart + (segmentBefore.length - tailAfterHardSplit.length) + startTok.index;
          break;
        }
      }

      // 2b. CJK suffix maximal-munch scan when OCR merged CJK value and CJK label without space (e.g. "巴生西港目的港 POD")
      if (!matched || (matched && /[\u4e00-\u9fff]/.test(tailAfterHardSplit))) {
        const maxChars = Math.min(24, tailAfterHardSplit.length - 1);
        for (let len = maxChars; len >= 2; len -= 1) {
          const startPos = tailAfterHardSplit.length - len;
          const prevChar = startPos > 0 ? tailAfterHardSplit[startPos - 1] : " ";
          const firstChar = tailAfterHardSplit[startPos];
          // Don't slice in the middle of an ASCII word (e.g. slicing "POD" out of "IPOD")
          if (/[A-Za-z0-9]/.test(prevChar) && /[A-Za-z0-9]/.test(firstChar)) continue;
          const candSuffix = tailAfterHardSplit.slice(startPos).trim();
          const sp = matchLabelSpec(candSuffix);
          if (sp) {
            matched = sp;
            labelStartInLine = prevValueStart + (segmentBefore.length - tailAfterHardSplit.length) + startPos;
            break;
          }
        }
      }
    }

    if (matched) {
      hits.push({
        field: matched.field,
        labelUnitHint: matched.labelUnitHint,
        labelStart: labelStartInLine,
        valueStart: pos.afterColon
      });
      prevValueStart = pos.afterColon;
    }
  }

  for (let i = 0; i < hits.length; i += 1) {
    const cur = hits[i];
    const valueEnd = i + 1 < hits.length ? hits[i + 1].labelStart : line.length;
    const val = line.slice(cur.valueStart, valueEnd).replace(/\s*\|\s*$/, "").trim();
    pairs.push({
      field: cur.field,
      value: val,
      labelUnitHint: cur.labelUnitHint
    });
  }
  return pairs;
}

/**
 * Extract fields from 2D tables (Excel sheets, Word tables, PDF/OCR reconstructed grids).
 * Handles:
 *   1. Adjacent Key -> Value cells ([Key, Value, Key2, Value2])
 *   2. Columnar Header -> Data Row tables (e.g. Marks | Packages | Description | Gross Weight | CBM)
 *   3. Stacked Box Header -> Next Row Cell (typical S/I grid where cell (r,c) is "Shipper" and (r+1,c) is company name)
 */
function extractFrom2DTables(tables = [], assignField) {
  for (const tbl of tables) {
    const rows = Array.isArray(tbl?.rows) ? tbl.rows : [];
    if (!rows.length) continue;

    for (let r = 0; r < rows.length; r += 1) {
      const row = rows[r].map((c) => String(c ?? "").trim());
      if (!row.some(Boolean)) continue;

      // Check if this row is a multi-column table header (>= 2 cells are pure field labels)
      const headerMap = [];
      for (let c = 0; c < row.length; c += 1) {
        const cell = row[c];
        if (!cell) continue;
        const spec = matchLabelSpec(cell);
        if (spec) {
          headerMap.push({ col: c, field: spec.field, labelUnitHint: spec.labelUnitHint });
        }
      }

      // Check if adjacent cell is NOT a label (i.e. Horizontal [Label, Value, Label, Value] vs Vertical Header Row)
      const isHorizontalKvRow = headerMap.length >= 1 && headerMap.every((h) => {
        const nextVal = row[h.col + 1] || "";
        return nextVal && !matchLabelSpec(nextVal);
      });

      if (isHorizontalKvRow) {
        for (const h of headerMap) {
          const val = row[h.col + 1];
          if (val) assignField(h.field, val, { unitHint: h.labelUnitHint, confidence: 0.98 });
        }
        continue;
      }

      // Vertical Header Row: map data from r + 1 (and multi-container rows r + 1..k)
      if (headerMap.length >= 2 && r + 1 < rows.length) {
        let dataRowIdx = r + 1;
        while (dataRowIdx < Math.min(rows.length, r + 8)) {
          const dataRow = rows[dataRowIdx].map((c) => String(c ?? "").trim());
          if (!dataRow.some(Boolean)) {
            dataRowIdx += 1;
            continue;
          }
          // Stop if next row is another header section
          const nextLabelsCount = dataRow.filter((cell) => Boolean(matchLabelSpec(cell))).length;
          if (nextLabelsCount >= 2) break;

          let rowCntrType = null;
          let rowCntrQty = null;

          for (const h of headerMap) {
            const val = dataRow[h.col] || "";
            if (!val) continue;
            if (h.field === "container_type") rowCntrType = val;
            else if (h.field === "container_quantity") rowCntrQty = val;
            else assignField(h.field, val, { unitHint: h.labelUnitHint, confidence: 0.96, appendIfMultiRow: h.field === "containers" });
          }

          if (rowCntrType && rowCntrQty) {
            assignField("containers", `${rowCntrQty}*${rowCntrType}`, { confidence: 0.97, appendIfMultiRow: true });
          } else if (rowCntrType) {
            assignField("containers", rowCntrType, { confidence: 0.9, appendIfMultiRow: true });
          }

          // Only continue scanning multiple data rows if this table contains container rows
          const hasContainerCols = headerMap.some((h) => ["containers", "container_type", "container_quantity"].includes(h.field));
          if (!hasContainerCols) break;
          dataRowIdx += 1;
        }
        continue;
      }

      // Single-cell inline KV inside table cells (e.g. Word cell containing "Shipper:\nOASIS OLEOCHEM PTE LTD\nSINGAPORE")
      for (let c = 0; c < row.length; c += 1) {
        const cell = row[c];
        if (!cell) continue;
        const cellLines = cell.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (cellLines.length >= 2) {
          const firstSpec = matchLabelSpec(cellLines[0]);
          if (firstSpec) {
            const valLines = cellLines.slice(1);
            const val = ["shipper", "consignee", "notify_party"].includes(firstSpec.field)
              ? extractPrimaryCompanyHeadline(valLines)
              : valLines.join(" ");
            if (val) assignField(firstSpec.field, val, { unitHint: firstSpec.labelUnitHint, confidence: 0.96 });
            continue;
          }
        }
        const inlinePairs = extractInlineKeyValuePairsFromLine(cell);
        for (const p of inlinePairs) {
          if (p.value) assignField(p.field, p.value, { unitHint: p.labelUnitHint, confidence: 0.97 });
        }
      }
    }
  }
}

function extractPrimaryCompanyHeadline(lines = []) {
  for (const l of lines) {
    const clean = l.replace(/^[:：\-\s]+/, "").trim();
    if (!clean) continue;
    if (/^(?:TEL|FAX|EMAIL|ATTN|PIC|TAX\s*ID|USCI|ADD(?:RESS)?)[:：]/i.test(clean)) continue;
    return clean;
  }
  return lines[0] || "";
}

/**
 * Context-free fallback pattern detector for free-form emails/messages
 * ONLY fills fields that were NOT already captured by explicit structured labels.
 */
function extractContextFreePatterns(rawText = "", currentFields = {}, assignField) {
  const text = String(rawText || "");
  if (!text) return;

  // 1. Multi-container patterns anywhere in text (e.g. "2*20GP + 1*40HC", "9 x 20'GP")
  if (!currentFields.container_raw && !currentFields.container_type) {
    const cntrMatches = [...text.matchAll(/\b(\d{1,3})\s*[*xX×]\s*((?:20|40|45)\s*'?[A-Za-z]{2,4})\b/g)];
    if (cntrMatches.length > 0) {
      const expr = cntrMatches.map((m) => `${m[1]}*${m[2]}`).join(" + ");
      assignField("containers", expr, { confidence: 0.92 });
    }
  }

  // 2. Gross Weight with explicit unit in free text (e.g. "毛重 180900 KGS", "GW 52.5 MT", "180,900 KG")
  if (!currentFields.gross_weight) {
    const gwMatch = text.match(/(?:毛重|总重|GW|G\.W\.|gross\s*weight)?\s*[:：]?\s*\b(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(KGS?|KGM|MTS?|METRIC\s*TONS?|TONS?|公斤|千克|吨)\b/i);
    if (gwMatch) {
      assignField("gross_weight", gwMatch[1], { unitHint: gwMatch[2], confidence: 0.9 });
    }
  }

  // 3. Volume CBM (e.g. "225 CBM", "225方", "68.5 m3")
  if (!currentFields.volume_cbm) {
    const cbmMatch = text.match(/\b(\d+(?:\.\d+)?)\s*(?:CBM|M3|m³|立方米|方)\b/i);
    if (cbmMatch) {
      assignField("volume_cbm", cbmMatch[1], { confidence: 0.91 });
    }
  }

  // 4. HS Code (e.g. "HS 152000", "HS CODE 1520.00")
  if (!currentFields.hs_code) {
    const hsMatch = text.match(/\bHS(?:\s*CODE)?\s*[:：#]?\s*(\d{4}(?:[.\-]?\d{2}){1,3})\b/i);
    if (hsMatch) {
      assignField("hs_code", hsMatch[1], { confidence: 0.93 });
    }
  }

  // 5. Directional route in email sentence (e.g. "从巴生西去上海", "from Port Klang to Qingdao")
  if (!currentFields.pol && !currentFields.pod) {
    const enRoute = text.match(/\bfrom\s+([A-Za-z][A-Za-z\s]{2,28}?)\s+to\s+([A-Za-z][A-Za-z\s]{2,28}?)(?:[,.;\n]|\s+(?:ETD|on|next|this|\d))/i);
    if (enRoute) {
      assignField("pol", enRoute[1].trim(), { confidence: 0.86 });
      assignField("pod", enRoute[2].trim(), { confidence: 0.86 });
    } else {
      const cnRoute = text.match(/从\s*([A-Za-z\u4e00-\u9fff\s]{2,18}?)\s*(?:到|去|至|发往)\s*([A-Za-z\u4e00-\u9fff\s]{2,18}?)(?:[，,。；;\n]|\s|$)/);
      if (cnRoute) {
        assignField("pol", cnRoute[1].trim(), { confidence: 0.88 });
        assignField("pod", cnRoute[2].trim(), { confidence: 0.88 });
      }
    }
  }

  // 6. Freight payment & Transport terms
  if (!currentFields.pay_type) {
    if (/\bFREIGHT\s+PREPAID\b|运费预付/i.test(text)) assignField("pay_type", "PREPAID", { confidence: 0.93 });
    else if (/\bFREIGHT\s+COLLECT\b|运费到付/i.test(text)) assignField("pay_type", "COLLECT", { confidence: 0.93 });
  }
  if (!currentFields.transport_terms) {
    const tt = text.match(/\b(CY\s*[-/]\s*CY|CFS\s*[-/]\s*CY|CY\s*[-/]\s*CFS|CFS\s*[-/]\s*CFS|DOOR\s*[-/]\s*CY|CY\s*[-/]\s*DOOR)\b/i);
    if (tt) assignField("transport_terms", tt[1], { confidence: 0.94 });
  }
}

/**
 * Extract structured raw fields from one or more parsed document sources.
 * Preserves field-level provenance (`_fieldSources`, `_fieldConfidences`).
 */
export function extractFieldsFromParsedSources(parsedSources = []) {
  const extracted = {
    _fieldSources: {},
    _fieldConfidences: {}
  };

  for (const src of parsedSources) {
    const sourceId = src.source_id || "src_1";
    const docConfScale = Number.isFinite(src.averageConfidence) ? src.averageConfidence : 1.0;

    const assignField = (field, rawVal, { unitHint = null, confidence = 0.98, appendIfMultiRow = false } = {}) => {
      const val = String(rawVal ?? "").trim();
      if (!val) return;
      const effConf = Number((Math.min(1, confidence * docConfScale)).toFixed(3));

      if (field === "containers") {
        if (appendIfMultiRow && extracted.container_raw && !extracted.container_raw.includes(val)) {
          extracted.container_raw = `${extracted.container_raw} + ${val}`;
        } else if (!extracted.container_raw) {
          extracted.container_raw = val;
          extracted._fieldSources.containers = sourceId;
          extracted._fieldConfidences.containers = effConf;
        }
        return;
      }

      if (field === "package_combined") {
        const pm = val.match(/^(\d[\d,]*)\s*(.*)$/);
        if (pm) {
          if (!extracted.package_count) {
            extracted.package_count = pm[1];
            extracted._fieldSources.package_count = sourceId;
            extracted._fieldConfidences.package_count = effConf;
          }
          if (pm[2] && !extracted.package_type) {
            extracted.package_type = pm[2].trim();
            extracted._fieldSources.package_type = sourceId;
            extracted._fieldConfidences.package_type = effConf;
          }
        }
        return;
      }

      if (field === "gross_weight") {
        if (!extracted.gross_weight) {
          extracted.gross_weight = val;
          if (unitHint && !extracted.gross_weight_unit) {
            extracted.gross_weight_unit = unitHint;
          }
          extracted._fieldSources.gross_weight = sourceId;
          extracted._fieldConfidences.gross_weight = effConf;
        }
        return;
      }

      // First non-empty high-confidence extraction wins; later documents fill missing slots
      if (!extracted[field]) {
        extracted[field] = val;
        extracted._fieldSources[field] = sourceId;
        extracted._fieldConfidences[field] = effConf;
      }
    };

    // Pass 1: 2D Table grids (Excel / Word / PDF coordinate layout / OCR bounding-box grid)
    if (Array.isArray(src.tables) && src.tables.length > 0) {
      extractFrom2DTables(src.tables, assignField);
    }

    // Pass 2: Line-by-line & Multi-line Block State Machine on text
    const lines = String(src.text || "").split(/\r?\n/);
    let pendingBlockSpec = null;
    let pendingBlockLines = [];

    const flushPendingBlock = () => {
      if (!pendingBlockSpec || !pendingBlockLines.length) {
        pendingBlockSpec = null;
        pendingBlockLines = [];
        return;
      }
      const val = ["shipper", "consignee", "notify_party"].includes(pendingBlockSpec.field)
        ? extractPrimaryCompanyHeadline(pendingBlockLines)
        : pendingBlockLines.join(" ");
      if (val) {
        assignField(pendingBlockSpec.field, val, { unitHint: pendingBlockSpec.labelUnitHint, confidence: 0.95 });
      }
      pendingBlockSpec = null;
      pendingBlockLines = [];
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        flushPendingBlock();
        continue;
      }

      // Check inline Key: Value pairs on this line
      const inlinePairs = extractInlineKeyValuePairsFromLine(line);
      if (inlinePairs.length > 0) {
        flushPendingBlock();
        for (const p of inlinePairs) {
          if (p.value) {
            assignField(p.field, p.value, { unitHint: p.labelUnitHint, confidence: 0.99 });
          } else if (inlinePairs.length === 1) {
            // Standalone "Shipper:" followed by company name on subsequent lines
            pendingBlockSpec = { field: p.field, labelUnitHint: p.labelUnitHint };
            pendingBlockLines = [];
          }
        }
        continue;
      }

      // Check tab or wide-space separated Key    Value without colon
      const wideCols = rawLine.split(/\t|\s{3,}/).map((s) => s.trim()).filter(Boolean);
      if (wideCols.length >= 2 && wideCols.length % 2 === 0) {
        const pairSpecs = [];
        let allValid = true;
        for (let idx = 0; idx < wideCols.length; idx += 2) {
          const sp = matchLabelSpec(wideCols[idx]);
          if (!sp || matchLabelSpec(wideCols[idx + 1])) {
            allValid = false;
            break;
          }
          pairSpecs.push({ spec: sp, val: wideCols[idx + 1] });
        }
        if (allValid && pairSpecs.length > 0) {
          flushPendingBlock();
          for (const ps of pairSpecs) {
            assignField(ps.spec.field, ps.val, { unitHint: ps.spec.labelUnitHint, confidence: 0.97 });
          }
          continue;
        }
      }

      // Check standalone header line without colon (e.g. "SHIPPER")
      const wholeLineSpec = matchLabelSpec(line);
      if (wholeLineSpec) {
        flushPendingBlock();
        pendingBlockSpec = wholeLineSpec;
        pendingBlockLines = [];
        continue;
      }

      if (pendingBlockSpec) {
        pendingBlockLines.push(line);
        if (pendingBlockLines.length >= 4) flushPendingBlock();
      }
    }
    flushPendingBlock();

    // Pass 3: Context-free patterns for free-form emails/messages
    extractContextFreePatterns(src.text, extracted, assignField);
  }

  return extracted;
}
