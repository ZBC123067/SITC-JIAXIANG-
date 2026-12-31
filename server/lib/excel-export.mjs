import { chinaTime } from "./china-day.mjs";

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

  const exportedZh = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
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
   <Row ss:Height="28"><Cell ss:MergeAcross="7" ss:StyleID="Meta"><Data ss:Type="String">查询日期区间 / Query Range: ${excelXmlEscape(dateRangeNote)} | V21 更新时间: ${excelXmlEscape(chinaTime(fetchedAt) || "—")} | 导出时间: ${excelXmlEscape(exportedZh)} | 备注: 船期 ETA/ETD 为计划时间，以实际航次确认为准。</Data></Cell></Row>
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
