export function excelXmlEscape(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;"
  }[ch]));
}

export function excelCell(value, type = "String", style = "Data") {
  const safe = value === null || value === undefined ? "" : value;
  const resolvedType = type === "Number" && safe !== "" && Number.isFinite(Number(safe)) ? "Number" : "String";
  return `<Cell ss:StyleID="${style}"><Data ss:Type="${resolvedType}">${excelXmlEscape(safe)}</Data></Cell>`;
}

export function excelCellMerged(value, mergeDown = 0, style = "TrackingData", type = "String", index = null) {
  const safe = value === null || value === undefined ? "" : value;
  const resolvedType = type === "Number" && safe !== "" && Number.isFinite(Number(safe)) ? "Number" : "String";
  const indexAttr = index ? ` ss:Index="${index}"` : "";
  const mergeAttr = mergeDown > 0 ? ` ss:MergeDown="${mergeDown}"` : "";
  return `<Cell${indexAttr}${mergeAttr} ss:StyleID="${style}"><Data ss:Type="${resolvedType}">${excelXmlEscape(safe)}</Data></Cell>`;
}

function trackingDateValue(value) {
  const raw = String(value || "").trim();
  if (!raw || raw === "—" || raw === "-") return null;
  const normalized = raw.replace(/\//g, "-");
  const iso = normalized.length === 10
    ? `${normalized}T00:00:00`
    : (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(normalized) ? `${normalized.replace(" ", "T")}:00` : normalized.replace(" ", "T"));
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function trackingDaysBetween(startValue, endValue) {
  const start = trackingDateValue(startValue);
  const end = trackingDateValue(endValue);
  if (!start || !end) return "";
  return Math.round((end.getTime() - start.getTime()) / 86_400_000);
}

function trackingActualValue(value, fallback = "") {
  const raw = String(value || "").trim();
  return raw && raw !== "-" && raw !== "—" ? raw : fallback;
}

function trackingOrdinal(index) {
  const n = index + 1;
  if (n % 100 >= 11 && n % 100 <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th"}`;
}

function trackingDelayStyle(value, baseAlt = false) {
  if (value === "" || value === null || value === undefined) return baseAlt ? "TrackingDataAlt" : "TrackingData";
  const n = Number(value);
  if (n > 0) return "TrackingDelayPositive";
  if (n < 0) return "TrackingDelayNegative";
  return "TrackingDelayZero";
}

function formatPortBilingual(portObj, fallbackCode = "") {
  if (portObj && typeof portObj === "object") {
    const cn = portObj.port_name_cn || portObj.portNameCn || "";
    const en = portObj.port_name || portObj.portName || portObj.port_code || fallbackCode;
    const code = portObj.port_code || fallbackCode;
    if (cn && en && cn !== en) return `${cn} / ${en} (${code})`;
    return `${en || code}${code && en !== code ? ` (${code})` : ""}`;
  }
  return String(fallbackCode || "");
}

/**
 * Restores exact Git-history SpreadsheetML 2003 layout (commit b414a2b:index.html buildScheduleExcelXml)
 * extended to dynamically handle any POL/POD, extended date ranges, and 0/1/2-transshipment legs.
 */
export function buildScheduleExcelXml({
  originCode = "",
  destinationCode = "",
  originLabel = "",
  destinationLabel = "",
  dateFrom = "",
  dateTo = "",
  autoTier = "direct",
  schedules = [],
  portsMap = {},
  fetchedAt = ""
} = {}) {
  const styles = `<Styles>
   <Style ss:ID="Default" ss:Name="Normal">
    <Alignment ss:Vertical="Center"/>
    <Font ss:FontName="Arial" ss:Size="10"/>
   </Style>
   <Style ss:ID="WorkbookTitle">
    <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
    <Font ss:FontName="Arial" ss:Size="16" ss:Bold="1" ss:Color="#FFFFFF"/>
    <Interior ss:Color="#1F4E78" ss:Pattern="Solid"/>
   </Style>
   <Style ss:ID="Meta">
    <Alignment ss:Horizontal="Left" ss:Vertical="Center" ss:WrapText="1"/>
    <Font ss:FontName="Arial" ss:Size="9" ss:Color="#44546A"/>
    <Interior ss:Color="#D9EAF7" ss:Pattern="Solid"/>
   </Style>
   <Style ss:ID="RouteTitle">
    <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
    <Borders>
     <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#17365D"/>
     <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#17365D"/>
     <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#17365D"/>
     <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#17365D"/>
    </Borders>
    <Font ss:FontName="Arial" ss:Size="11" ss:Bold="1" ss:Color="#FFFFFF"/>
    <Interior ss:Color="#4472C4" ss:Pattern="Solid"/>
   </Style>
   <Style ss:ID="Header">
    <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
    <Borders>
     <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#17365D"/>
     <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#17365D"/>
     <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#17365D"/>
     <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#17365D"/>
    </Borders>
    <Font ss:FontName="Arial" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/>
    <Interior ss:Color="#4472C4" ss:Pattern="Solid"/>
   </Style>
   <Style ss:ID="DataGreen">
    <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
    <Borders>
     <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/>
     <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/>
     <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/>
     <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/>
    </Borders>
    <Font ss:FontName="Arial" ss:Size="10" ss:Color="#102A43"/>
    <Interior ss:Color="#D9EAD3" ss:Pattern="Solid"/>
   </Style>
   <Style ss:ID="DataGreenAlt">
    <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
    <Borders>
     <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/>
     <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/>
     <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/>
     <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/>
    </Borders>
    <Font ss:FontName="Arial" ss:Size="10" ss:Color="#102A43"/>
    <Interior ss:Color="#EAF4E6" ss:Pattern="Solid"/>
   </Style>
   <Style ss:ID="NoData">
    <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
    <Borders>
     <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#A6A6A6"/>
     <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#A6A6A6"/>
     <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#A6A6A6"/>
     <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#A6A6A6"/>
    </Borders>
    <Font ss:FontName="Arial" ss:Size="10" ss:Italic="1" ss:Color="#666666"/>
    <Interior ss:Color="#F2F2F2" ss:Pattern="Solid"/>
   </Style>
   <Style ss:ID="DetailHeader">
    <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
    <Borders>
     <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#17365D"/>
     <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#17365D"/>
     <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#17365D"/>
     <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#17365D"/>
    </Borders>
    <Font ss:FontName="Arial" ss:Size="9" ss:Bold="1" ss:Color="#FFFFFF"/>
    <Interior ss:Color="#5B9BD5" ss:Pattern="Solid"/>
   </Style>
   <Style ss:ID="DetailData">
    <Alignment ss:Vertical="Center" ss:WrapText="1"/>
    <Borders>
     <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#D0D7DE"/>
     <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#D0D7DE"/>
     <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#D0D7DE"/>
     <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#D0D7DE"/>
    </Borders>
    <Font ss:FontName="Arial" ss:Size="9"/>
    <Interior ss:Color="#F7FBFF" ss:Pattern="Solid"/>
   </Style>
  </Styles>`;

  const origTxt = originLabel || formatPortBilingual(portsMap[originCode], originCode);
  const destTxt = destinationLabel || formatPortBilingual(portsMap[destinationCode], destinationCode);
  const headers = [
    "Vessel / 一程船名航次",
    "Transit Type / 直达与中转",
    `ETD ${originCode || "POL"} / 起运港开船`,
    "ETD T/S Port / 中转港开船",
    "Connecting Vessels / 二三程船名航次",
    `ETA ${destinationCode || "POD"} / 目的港到港`,
    "Transit Time / 全程天数(小时)",
    "Transshipment Plan / 完整路线与中转等待"
  ];

  const modeSummary = autoTier === "direct"
    ? "DIRECT / 优先直达"
    : autoTier === "transshipment1"
      ? "1 T/S / 一次中转"
      : autoTier === "transshipment2"
        ? "2 T/S / 二次中转"
        : "MULTI / 全部方案";
  const groupTitle = `${origTxt}  →  ${destTxt}   [${modeSummary}]`;

  let scheduleRows = `<Row ss:Height="25"><Cell ss:MergeAcross="7" ss:StyleID="RouteTitle"><Data ss:Type="String">${excelXmlEscape(groupTitle)}</Data></Cell></Row>`;
  scheduleRows += `<Row ss:Height="34">${headers.map((h) => excelCell(h, "String", "Header")).join("")}</Row>`;

  if (!schedules.length) {
    scheduleRows += `<Row ss:Height="24"><Cell ss:MergeAcross="7" ss:StyleID="NoData"><Data ss:Type="String">暂无可用船期 / No schedule available</Data></Cell></Row>`;
  } else {
    schedules.forEach((s, idx) => {
      const legs = Array.isArray(s.legs) ? s.legs : [];
      const firstLeg = legs[0] || {};
      const restLegs = legs.slice(1);
      const firstVessel = `${firstLeg.vessel || ""} ${firstLeg.voyage || ""}`.trim();
      const transferType = (s.transfers || 0) === 0
        ? "直达 / Direct"
        : `${s.transfers} 次中转 / ${s.transfers} T/S`;
      const tsDepartText = restLegs.length
        ? restLegs.map((l) => `${formatPortBilingual(portsMap[l.from], l.from)}: ${String(l.depart || "").replace("T", " ").slice(0, 16)}`).join(" | ")
        : "—";
      const motherText = restLegs.length
        ? restLegs.map((l) => `${l.vessel || ""} ${l.voyage || ""}`.trim()).join(" → ")
        : "直达 / Direct";
      const totalDuration = s.total_transit_hours
        ? `${s.days ?? "—"} 天 (${s.total_transit_hours}h)`
        : `${s.days ?? "—"} 天`;
      const routePorts = [s.origin, ...legs.map((l) => l.to)].map((c) => formatPortBilingual(portsMap[c], c)).join(" → ");
      const waitNote = restLegs.length
        ? restLegs.map((l) => `${l.from} 等候 ${l.waitBeforeHours ?? 0}h`).join("; ")
        : "无换船等待";
      const planText = `${routePorts} | ${waitNote}`;
      const style = idx % 2 === 0 ? "DataGreen" : "DataGreenAlt";

      const rowVals = [
        firstVessel,
        transferType,
        String(s.etd || "").replace("T", " ").slice(0, 16),
        tsDepartText,
        motherText,
        String(s.eta || "").replace("T", " ").slice(0, 16),
        totalDuration,
        planText
      ];
      scheduleRows += `<Row ss:Height="37">${rowVals.map((v) => excelCell(v, "String", style)).join("")}</Row>`;
    });
  }

  const detailHeaders = [
    "Option / 方案序号",
    "Transfers / 中转次数",
    "Leg / 航段",
    "From / 起运港",
    "To / 目的港",
    "Vessel / 船名",
    "Voyage / 航次",
    "Carrier / 承运人",
    "ETD / 计划开船",
    "ETA / 计划到港",
    "Leg Transit (h) / 航程小时",
    "T/S Wait (h) / 衔接等待小时",
    "Port Calls (#) / 本段挂靠顺序",
    "Data Source / 数据来源"
  ];

  let detailRows = "";
  let detailCount = 2;
  schedules.forEach((s, optIdx) => {
    (s.legs || []).forEach((leg, legIdx) => {
      const stopsStr = (leg.portCalls || []).map((c) => `#${c.itemNo} ${c.portCode}`).join(" → ");
      const vals = [
        optIdx + 1,
        s.transfers ?? 0,
        legIdx + 1,
        formatPortBilingual(portsMap[leg.from], leg.from),
        formatPortBilingual(portsMap[leg.to], leg.to),
        leg.vessel || "",
        leg.voyage || "",
        leg.carrier_name || s.carrier_name || "SITC",
        String(leg.depart || "").replace("T", " ").slice(0, 16),
        String(leg.arrive || "").replace("T", " ").slice(0, 16),
        leg.transitHours ?? "",
        leg.waitBeforeHours ?? 0,
        stopsStr,
        leg.source || s.source || "sitc_ilog_voyages"
      ];
      detailRows += `<Row>${vals.map((v, colIdx) => excelCell(v, [0, 1, 2, 10, 11].includes(colIdx) && v !== "" ? "Number" : "String", "DetailData")).join("")}</Row>`;
      detailCount += 1;
    });
  });

  const exportedZh = new Date().toLocaleString("zh-CN");
  const dateRangeNote = (dateFrom || dateTo) ? `${dateFrom || "—"} 至 ${dateTo || "—"}` : "当前同步窗口";

  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
 <DocumentProperties xmlns="urn:schemas-microsoft-com:office:office">
  <Author>SITC JIAXIANG</Author><Created>${new Date().toISOString()}</Created>
 </DocumentProperties>
 ${styles}
 <Worksheet ss:Name="船期表 Schedule">
  <Table>
   ${[155, 115, 130, 195, 185, 130, 125, 340].map((w) => `<Column ss:AutoFitWidth="0" ss:Width="${w}"/>`).join("")}
   <Row ss:Height="32"><Cell ss:MergeAcross="7" ss:StyleID="WorkbookTitle"><Data ss:Type="String">SITC JIAXIANG 船期查询导出表 / Sailing Schedule Export (${excelXmlEscape(originCode)} → ${excelXmlEscape(destinationCode)})</Data></Cell></Row>
   <Row ss:Height="28"><Cell ss:MergeAcross="7" ss:StyleID="Meta"><Data ss:Type="String">查询日期区间 / Query Range: ${excelXmlEscape(dateRangeNote)} | V21 更新时间: ${excelXmlEscape(fetchedAt || "—")} | 导出时间: ${excelXmlEscape(exportedZh)} | 备注: 船期 ETA/ETD 为计划时间，以实际航次确认为准。</Data></Cell></Row>
   <Row ss:Height="7"/>
   ${scheduleRows}
  </Table>
  <WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
   <FreezePanes/><FrozenNoSplit/><SplitHorizontal>5</SplitHorizontal><TopRowBottomPane>5</TopRowBottomPane>
   <ProtectObjects>False</ProtectObjects><ProtectScenarios>False</ProtectScenarios>
  </WorksheetOptions>
 </Worksheet>
 <Worksheet ss:Name="中转明细 T-S Details">
  <Table>
   ${[60, 75, 55, 150, 150, 130, 85, 75, 120, 120, 85, 95, 250, 130].map((w) => `<Column ss:AutoFitWidth="0" ss:Width="${w}"/>`).join("")}
   <Row ss:Height="30"><Cell ss:MergeAcross="13" ss:StyleID="WorkbookTitle"><Data ss:Type="String">航段与中转明细 / Route Leg &amp; Transshipment Details</Data></Cell></Row>
   <Row ss:Height="34">${detailHeaders.map((h) => excelCell(h, "String", "DetailHeader")).join("")}</Row>
   ${detailRows}
  </Table>
  <AutoFilter x:Range="R2C1:R${Math.max(2, detailCount)}C14" xmlns="urn:schemas-microsoft-com:office:excel"/>
  <WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
   <FreezePanes/><FrozenNoSplit/><SplitHorizontal>2</SplitHorizontal><TopRowBottomPane>2</TopRowBottomPane>
   <ProtectObjects>False</ProtectObjects><ProtectScenarios>False</ProtectScenarios>
  </WorksheetOptions>
 </Worksheet>
</Workbook>`;
}

/**
 * Restores exact Git-history 19-column Batch B/L Excel template (commit b414a2b:index.html buildBatchTrackingExcelXml)
 * from real SITC ebusiness cargoTrack responses, plus Sheet 2 with full Container & Event details.
 */
export function buildBatchTrackingExcelXml({ items = [] } = {}) {
  const headers = [
    "Shipper", "ShipperRef", "B/L No", "Vol (Unit)", "VesselLeg", "VesselName", "Voyage", "POL",
    "Schedule ETD", "ETD/ATD", "POD", "Schedule ETA", "ETA/ATA", "ETB/ATB",
    "Initial Schedule ETA POL", "Standard Transit (Day)", "Transit Duration (Days)", "Delay Duration (Days)", "Remarks"
  ];

  let rows = "";
  let excelRow = 2;

  items.forEach((entry, groupIndex) => {
    const blNo = entry?.blNo || "";
    const alt = groupIndex % 2 === 0;
    const baseStyle = alt ? "TrackingDataAlt" : "TrackingData";
    const bl = entry?.status === "found" ? entry.data : null;

    if (!bl) {
      const errLabel = entry?.status === "error"
        ? `查询失败 / Error: ${entry.error || "API Timeout"}`
        : (entry?.error || "未查到 / Not found");
      const emptyVals = ["", "", blNo, "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", errLabel];
      rows += `<Row ss:Height="23">${emptyVals.map((v, idx) => excelCellMerged(v, 0, idx === 18 ? "TrackingNotFound" : baseStyle, "String")).join("")}</Row>`;
      excelRow += 1;
      return;
    }

    const legs = Array.isArray(bl.sailing) && bl.sailing.length ? bl.sailing : [{}];
    const firstLeg = legs[0] || {};
    const lastLeg = legs[legs.length - 1] || {};
    const initialEta = lastLeg.scheduleETA || "";
    const standard = trackingDaysBetween(firstLeg.scheduleETD, initialEta);
    const actualStart = trackingActualValue(firstLeg.atd, firstLeg.scheduleETD);
    const actualEnd = trackingActualValue(lastLeg.ata, trackingActualValue(lastLeg.etb, lastLeg.scheduleETA));
    const transit = trackingDaysBetween(actualStart, actualEnd);
    const delay = standard !== "" && transit !== "" ? Number(transit) - Number(standard) : "";
    const remarks = [bl.currentLabel, ...legs.map((l) => l.remark).filter(Boolean)].filter(Boolean).join(" | ");
    const mergeDown = Math.max(0, legs.length - 1);

    legs.forEach((leg, legIndex) => {
      const firstRow = legIndex === 0;
      const actualEtd = trackingActualValue(leg.atd, "");
      const actualEta = trackingActualValue(leg.ata, "");
      const actualEtb = trackingActualValue(leg.atb || leg.etb, "");
      let cells = "";

      if (firstRow) {
        cells += excelCellMerged(bl.shipper || "", mergeDown, baseStyle);
        cells += excelCellMerged(bl.shipperRef || "", mergeDown, baseStyle);
        cells += excelCellMerged(bl.blNo || blNo, mergeDown, baseStyle);
        cells += excelCellMerged(bl.volUnit || "", mergeDown, baseStyle);
        cells += excelCellMerged(trackingOrdinal(legIndex), 0, baseStyle);
      } else {
        cells += `<Cell ss:Index="5" ss:StyleID="${baseStyle}"><Data ss:Type="String">${excelXmlEscape(trackingOrdinal(legIndex))}</Data></Cell>`;
      }

      cells += excelCellMerged(leg.vessel || "", 0, baseStyle);
      cells += excelCellMerged(leg.voyage || "", 0, baseStyle);
      cells += excelCellMerged(leg.pol || leg.polName || "", 0, baseStyle);
      cells += excelCellMerged(leg.scheduleETD || "", 0, baseStyle);
      cells += excelCellMerged(actualEtd, 0, actualEtd ? "TrackingActual" : baseStyle);
      cells += excelCellMerged(leg.pod || leg.podName || "", 0, baseStyle);
      cells += excelCellMerged(leg.scheduleETA || "", 0, baseStyle);
      cells += excelCellMerged(actualEta, 0, actualEta ? "TrackingActual" : baseStyle);
      cells += excelCellMerged(actualEtb, 0, actualEtb ? "TrackingActual" : baseStyle);

      if (firstRow) {
        cells += excelCellMerged(initialEta, mergeDown, baseStyle);
        cells += excelCellMerged(standard, mergeDown, baseStyle, standard === "" ? "String" : "Number");
        cells += excelCellMerged(transit, mergeDown, "TrackingTransit", transit === "" ? "String" : "Number");
        cells += excelCellMerged(delay, mergeDown, trackingDelayStyle(delay, alt), delay === "" ? "String" : "Number");
        cells += excelCellMerged(remarks, mergeDown, baseStyle);
      }

      rows += `<Row ss:Height="23">${cells}</Row>`;
      excelRow += 1;
    });
  });

  // Sheet 2: Detailed Container & Chronological Milestones (from cargoTrack searchTrack + movementDetail)
  const detailHeaders = [
    "B/L No", "Query Status", "POL", "Final Destination", "Container No", "Seal No", "Type",
    "Current Port", "Current Status", "Latest Event Date", "Latest Event Location", "Latest Milestone", "Data Source"
  ];
  let detailRows = "";
  let detailCount = 2;

  items.forEach((entry, idx) => {
    const baseStyle = idx % 2 === 0 ? "TrackingDataAlt" : "TrackingData";
    const bl = entry?.status === "found" ? entry.data : null;
    if (!bl) {
      const vals = [entry?.blNo || "", entry?.status === "error" ? "查询失败 / Error" : "未查到 / Not found", "", "", "", "", "", "", entry?.error || "无记录", "", "", "", "sitc_ebusiness_cargo_track"];
      detailRows += `<Row ss:Height="22">${vals.map((v, cIdx) => excelCell(v, "String", cIdx === 1 ? "TrackingNotFound" : baseStyle)).join("")}</Row>`;
      detailCount += 1;
      return;
    }
    const containers = Array.isArray(bl.containers) && bl.containers.length ? bl.containers : [{}];
    containers.forEach((c) => {
      const cEvents = bl.containerEventsByNo?.[c.no] || bl.events || [];
      const latestEv = cEvents[cEvents.length - 1] || {};
      const vals = [
        bl.blNo || entry.blNo,
        "已查到 / Found",
        bl.polNameEn || bl.pol || "",
        bl.finalNameEn || bl.final || "",
        c.no || "",
        c.seal || "",
        c.type || "",
        c.currentPort || "",
        c.status || "",
        latestEv.eventDate || "",
        latestEv.portName || "",
        latestEv.movementName ? `${latestEv.movementName} (${latestEv.movementNameEn || ""})` : "",
        bl.source || "sitc_ebusiness_cargo_track"
      ];
      detailRows += `<Row ss:Height="22">${vals.map((v) => excelCell(v, "String", baseStyle)).join("")}</Row>`;
      detailCount += 1;
    });
  });

  const widths = [86, 105, 138, 80, 70, 125, 78, 92, 105, 105, 95, 105, 105, 105, 115, 95, 105, 100, 210];
  const detailWidths = [138, 100, 110, 110, 115, 95, 65, 110, 160, 95, 120, 210, 150];

  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
 <DocumentProperties xmlns="urn:schemas-microsoft-com:office:office">
  <Author>SITC JIAXIANG</Author><Created>${new Date().toISOString()}</Created>
 </DocumentProperties>
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Center"/><Font ss:FontName="Arial" ss:Size="9"/></Style>
  <Style ss:ID="TrackingHeader"><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#1F4E78"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#1F4E78"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#1F4E78"/><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#1F4E78"/></Borders><Font ss:FontName="Arial" ss:Size="9" ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#4F81BD" ss:Pattern="Solid"/></Style>
  <Style ss:ID="TrackingData"><Alignment ss:Vertical="Center" ss:WrapText="1"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/></Borders><Interior ss:Color="#FFFFFF" ss:Pattern="Solid"/></Style>
  <Style ss:ID="TrackingDataAlt"><Alignment ss:Vertical="Center" ss:WrapText="1"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/></Borders><Interior ss:Color="#DCE6F1" ss:Pattern="Solid"/></Style>
  <Style ss:ID="TrackingActual"><Alignment ss:Horizontal="Center" ss:Vertical="Center"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/></Borders><Font ss:FontName="Arial" ss:Size="9" ss:Color="#FF0000"/></Style>
  <Style ss:ID="TrackingTransit"><Alignment ss:Horizontal="Center" ss:Vertical="Center"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/></Borders><Font ss:FontName="Arial" ss:Size="9" ss:Color="#0070C0"/><Interior ss:Color="#FFF2CC" ss:Pattern="Solid"/></Style>
  <Style ss:ID="TrackingDelayPositive"><Alignment ss:Horizontal="Center" ss:Vertical="Center"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/></Borders><Font ss:FontName="Arial" ss:Size="9" ss:Bold="1" ss:Color="#FF0000"/><Interior ss:Color="#FCE4D6" ss:Pattern="Solid"/></Style>
  <Style ss:ID="TrackingDelayNegative"><Alignment ss:Horizontal="Center" ss:Vertical="Center"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/></Borders><Font ss:FontName="Arial" ss:Size="9" ss:Bold="1" ss:Color="#0070C0"/><Interior ss:Color="#E2F0D9" ss:Pattern="Solid"/></Style>
  <Style ss:ID="TrackingDelayZero"><Alignment ss:Horizontal="Center" ss:Vertical="Center"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/></Borders><Font ss:FontName="Arial" ss:Size="9" ss:Bold="1"/></Style>
  <Style ss:ID="TrackingNotFound"><Alignment ss:Vertical="Center" ss:WrapText="1"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#7F8C8D"/></Borders><Font ss:FontName="Arial" ss:Size="9" ss:Bold="1" ss:Color="#C00000"/><Interior ss:Color="#F4CCCC" ss:Pattern="Solid"/></Style>
 </Styles>
 <Worksheet ss:Name="批量提单跟踪">
  <Table>${widths.map((w) => `<Column ss:AutoFitWidth="0" ss:Width="${w}"/>`).join("")}
   <Row ss:Height="42">${headers.map((h) => excelCellMerged(h, 0, "TrackingHeader")).join("")}</Row>
   ${rows}
  </Table>
  <AutoFilter x:Range="R1C1:R${Math.max(2, excelRow - 1)}C19" xmlns="urn:schemas-microsoft-com:office:excel"/>
  <WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><FrozenNoSplit/><SplitHorizontal>1</SplitHorizontal><TopRowBottomPane>1</TopRowBottomPane><ProtectObjects>False</ProtectObjects><ProtectScenarios>False</ProtectScenarios></WorksheetOptions>
 </Worksheet>
 <Worksheet ss:Name="集装箱与事件明细 Events">
  <Table>${detailWidths.map((w) => `<Column ss:AutoFitWidth="0" ss:Width="${w}"/>`).join("")}
   <Row ss:Height="34">${detailHeaders.map((h) => excelCellMerged(h, 0, "TrackingHeader")).join("")}</Row>
   ${detailRows}
  </Table>
  <AutoFilter x:Range="R1C1:R${Math.max(2, detailCount - 1)}C13" xmlns="urn:schemas-microsoft-com:office:excel"/>
  <WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><FrozenNoSplit/><SplitHorizontal>1</SplitHorizontal><TopRowBottomPane>1</TopRowBottomPane><ProtectObjects>False</ProtectObjects><ProtectScenarios>False</ProtectScenarios></WorksheetOptions>
 </Worksheet>
</Workbook>`;
}
