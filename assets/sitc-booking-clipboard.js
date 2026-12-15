(() => {
  "use strict";

  const codePattern = /^[A-Z]{2}[A-Z0-9]{3}$/;
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const maxRows = 150;
  const maxTextLength = 160000;

  function cellText(value) {
    return typeof value === "string" ? value.normalize("NFKC").trim().replace(/\s+/g, " ") : "";
  }

  function validDate(value) {
    if (typeof value !== "string" || !datePattern.test(value) || value.startsWith("0000-")) return false;
    const date = new Date(value + "T00:00:00Z");
    return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
  }

  function searchEndDate(startDate, weeks = 2) {
    const date = new Date(startDate + "T00:00:00Z");
    if (!["number", "string"].includes(typeof weeks) || !/^[1-4]$/.test(weeks)) return "";
    date.setUTCDate(date.getUTCDate() + Number(weeks) * 7);
    return date.getUTCFullYear() > 9999 ? "9999-12-31" : date.toISOString().slice(0, 10);
  }

  function portCode(value) {
    if (codePattern.test(value)) return value;
    const code = globalThis.SitcBookingQuery?.normalizeQuery({ origin: value }).origin;
    return codePattern.test(code) ? code : "";
  }

  function matchesPort(value, code, name) {
    const normalized = cellText(value).toUpperCase();
    return Boolean(normalized) && (normalized === cellText(name).toUpperCase() || portCode(normalized) === code);
  }

  function availabilityFrom(value) {
    if (/(?:^|\s)(?:no space|无舱位|无舱)$/i.test(value)) return "no-space";
    if (/(?:^|\s)(?:space tight|舱位紧张)$/i.test(value)) return "space-tight";
    if (/(?:^|\s)(?:space|有舱位|有舱)$/i.test(value)) return "space";
    return "";
  }

  function parseRow(row) {
    if (!Array.isArray(row?.cells) || row.cells.length < 9 || row.cells.length > 12) return null;
    const cells = row.cells.map(cellText);
    if (!cells[0]) cells.shift(); // Transfer includes an unlabeled expansion column.
    if (!/^\d{1,5}$/.test(cells[0])) return null;
    const service = cells[1];
    const vessel = /^(.{1,128})\s+([A-Z0-9/-]{1,20})$/i.exec(cells[2]);
    const ports = /^POL\s*:?\s*(.+?)\s*POD\s*:?\s*(.+)$/i.exec(cells[3]);
    if (!service || !vessel || !ports || !/\d/.test(vessel[2])) return null;
    const dateColumn = /^POL\s*ETD/i.test(cells[5]) ? 5 : 6;
    const times = /^POL\s*ETD[:\s]*(\d{4}-\d{2}-\d{2})(?:\s+\d\d:\d\d(?::\d\d)?)?\s*POD\s*ETA[:\s]*(\d{4}-\d{2}-\d{2})/i.exec(cells[dateColumn] ?? "");
    const availability = availabilityFrom(cells[dateColumn + 3] || "");
    if (!times || !validDate(times[1]) || !validDate(times[2]) || !availability) return null;
    const transfer = dateColumn === 6;
    const receipt = transfer ? cells[4].replace(/^POR\s*:?\s*/i, "") : "";
    const receiptPort = portCode(receipt.toUpperCase());
    if (transfer && !receiptPort) return null;
    const bookingEnabled = typeof row.bookingEnabled === "boolean" ? row.bookingEnabled : null;
    return {
      vessel: vessel[1], voyage: vessel[2].toUpperCase(), service,
      origin: ports[1], destination: ports[2], mode: transfer ? "transfer" : "direct",
      terminal: cells[dateColumn - 1], etd: times[1], eta: times[2], receiptPort,
      availability, bookable: availability === "no-space" ? false : bookingEnabled,
      ...(row.transitPort ? { viaCodes: [row.transitPort] } : {}),
    };
  }

  function parseRows(rows, criteria = {}) {
    const { origin, originName, destination, destinationName, startDate, mode, transit } = criteria;
    if (!Array.isArray(rows) || !validDate(startDate) || !codePattern.test(origin) ||
        !codePattern.test(destination) || origin === destination || !["direct", "transfer"].includes(mode)) {
      return { status: "unrecognized", sailings: [] };
    }
    const endDate = searchEndDate(startDate, criteria.rangeWeeks);
    if (!endDate) return { status: "unrecognized", sailings: [] };
    let recognized = false;
    const matched = new Map();
    for (const row of rows.slice(0, maxRows)) {
      const sailing = parseRow(row);
      if (!sailing) continue;
      recognized = true;
      if (sailing.mode !== mode || sailing.etd < startDate || sailing.etd > endDate ||
          !matchesPort(sailing.origin, origin, originName) || !matchesPort(sailing.destination, destination, destinationName)) continue;
      if (mode === "transfer" && criteria.receiptPort && sailing.receiptPort !== criteria.receiptPort) continue;
      if (mode === "transfer" && transit && !sailing.viaCodes?.includes(portCode(cellText(transit).toUpperCase()))) continue;

      const id = [origin, destination, sailing.service, sailing.vessel, sailing.voyage, sailing.etd,
        sailing.terminal, sailing.receiptPort].join(":");
      const existing = matched.get(id);
      if (!existing || sailing.bookable === false || (existing.bookable === null && sailing.bookable === true)) {
        matched.set(id, { ...sailing, id, origin, destination });
      }
    }
    const status = matched.size ? "ok" : recognized ? "no-match" : "unrecognized";
    return { status, endDate, sailings: [...matched.values()].filter(row => row.bookable !== false) };
  }

  function textRow(text) {
    const row = { cells: text.split("\t"), bookingEnabled: null };
    if (parseRow(row)) return row;

    // Block-level elements in Chromium's copied table can replace some tab delimiters with line breaks.
    const start = /^(\t?)(\d{1,5})\t([^\t\r\n]{1,128})\t([\s\S]+)$/.exec(text);
    if (!start) return row;
    const [, expansion, number, service, body] = start;
    const rawLines = body.split(/\r?\n/).filter(line => cellText(line));
    const lines = rawLines.map(cellText);
    const pol = lines.findIndex(line => /^POL\s+(?!ETD\b)\S/i.test(line));
    const pod = lines.findIndex(line => /^POD\s+(?!ETA\b)\S/i.test(line));
    const etd = lines.findIndex(line => /^POL\s*ETD\b/i.test(line));
    const eta = lines.findIndex(line => /^POD\s*ETA\b/i.test(line));
    if (pol < 1 || pod !== pol + 1 || etd <= pod || eta !== etd + 1) return row;
    const extra = rawLines.slice(pod + 1, etd).flatMap(line => line.split("\t").map(cellText)).filter(Boolean);
    if (extra.length > 2 || (expansion && !extra.length)) return row;
    const space = lines.slice(eta + 1).find(line => availabilityFrom(line));
    if (!space) return row;
    const transfer = expansion || extra.length === 2;
    const receipt = transfer ? [extra[0]] : [];
    const terminal = extra[transfer ? 1 : 0] || "";
    return { cells: [
      number, service, lines.slice(0, pol).join(" "), lines[pol] + " " + lines[pod],
      ...receipt, terminal, lines[etd] + " " + lines[eta], "", "", space, "",
    ], bookingEnabled: null };
  }

  function parseText(text, criteria) {
    if (typeof text !== "string" || text.length > maxTextLength) return { status: "unrecognized", sailings: [] };
    const rows = text.trimEnd().split(/\r?\n(?=\t?\d{1,5}\t)/).map(textRow);
    return parseRows(rows, criteria);
  }

  globalThis.SitcBookingClipboard = Object.freeze({ parseRows, parseText });
})();
