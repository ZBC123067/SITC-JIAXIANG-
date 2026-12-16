/* SITC JIAXIANG · Centralized Official B/L Tracking Status & 8-Step Timeline Mapper (P10-R3.1 Work Package H)
 * Single source of truth for:
 *   1. Official 8-step B/L progress timeline (放箱中 → 进场中 → 开船 → 靠泊 → 卸船 → 换单 → 提货中 → 还箱中)
 *   2. Strict evidence-only step activation (NEVER infers unoccurred steps from movementCode alone)
 *   3. Verbatim preservation of any official status outside the 8 steps
 *   4. Batch B/L input parser & loose alphanumeric validator (8–30 chars, no hardcoded prefix)
 */

export const TRACKING_STEPS = Object.freeze([
  { key: "empty_release", index: 0, label: "放箱中", labelEn: "Empty Release" },
  { key: "gate_in",       index: 1, label: "进场中", labelEn: "Gate In" },
  { key: "departed",      index: 2, label: "开船",   labelEn: "Departed" },
  { key: "berthed",       index: 3, label: "靠泊",   labelEn: "Berthed" },
  { key: "discharged",    index: 4, label: "卸船",   labelEn: "Discharged" },
  { key: "do_exchange",   index: 5, label: "换单",   labelEn: "D/O Exchange" },
  { key: "pickup",        index: 6, label: "提货中", labelEn: "Gate Out / Pickup" },
  { key: "empty_return",  index: 7, label: "还箱中", labelEn: "Empty Return" }
]);

// Official SITC movementCode / status text mapping grounded in real ebusiness.sitcline.com responses (2026-12-15)
export const OFFICIAL_MOVEMENT_CODE_MAP = Object.freeze({
  OP: { stepKey: "empty_release", labelCn: "空箱提离", labelEn: "Empty Equipment Dispatched" },
  OC: { stepKey: "gate_in",       labelCn: "重箱进场", labelEn: "Export Container Received" },
  VL: { stepKey: null,            labelCn: "重箱装船", labelEn: "Loaded Onto Vessel" },
  IC: { stepKey: "discharged",    labelCn: "重箱卸船", labelEn: "Discharged From Vessel" },
  TS: { stepKey: null,            labelCn: "中转装卸", labelEn: "Transshipment", isTransshipment: true },
  DO: { stepKey: "do_exchange",   labelCn: "换单",     labelEn: "Delivery Order Issued" },
  ID: { stepKey: "pickup",        labelCn: "重箱提离", labelEn: "Import Full Gate Out" },
  MT: { stepKey: "empty_return",  labelCn: "空箱返回", labelEn: "Empty Container Returned" }
});

export const BL_VALIDATION_RULE = Object.freeze({
  MIN_LEN: 8,
  MAX_LEN: 30,
  PATTERN: /^[A-Z0-9]{8,30}$/
});

export function isValidBlNumber(raw) {
  const s = String(raw || "").trim().toUpperCase();
  return BL_VALIDATION_RULE.PATTERN.test(s);
}

/**
 * Parse single or batch B/L text (newline, comma, semicolon, tab, or whitespace delimited).
 * Normalizes whitespace/case, deduplicates, and separates valid vs invalid tokens.
 */
export function parseBatchBlInput(rawText = "") {
  const tokens = String(rawText || "")
    .split(/[\s,;，；、]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

  const seen = new Set();
  const valid = [];
  const invalid = [];
  let duplicateCount = 0;

  for (const tok of tokens) {
    if (seen.has(tok)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(tok);
    if (isValidBlNumber(tok)) {
      valid.push(tok);
    } else {
      invalid.push(tok);
    }
  }

  return {
    totalTokens: tokens.length,
    valid,
    invalid,
    duplicateCount
  };
}

function normalizePortMatch(a, b) {
  const s1 = String(a || "").trim().toUpperCase();
  const s2 = String(b || "").trim().toUpperCase();
  if (!s1 || !s2) return false;
  if (s1 === s2) return true;
  const base1 = s1.split(",")[0].trim();
  const base2 = s2.split(",")[0].trim();
  return Boolean(base1 && base1 === base2);
}

/**
 * Classify a movement as a timeline step, a known extra event (VL/TS), or an unknown status.
 */
export function classifyOfficialMovement(code = "", nameCn = "", nameEn = "") {
  const normCode = String(code || "").trim().toUpperCase();
  if (Object.hasOwn(OFFICIAL_MOVEMENT_CODE_MAP, normCode)) {
    const m = OFFICIAL_MOVEMENT_CODE_MAP[normCode];
    return {
      stepKey: m.stepKey,
      matched: true,
      extraCode: m.stepKey ? null : normCode,
      isTransshipment: Boolean(m.isTransshipment),
      rawText: [normCode, nameCn, nameEn].filter(Boolean).join(" / ")
    };
  }

  const combined = `${nameCn || ""} ${nameEn || ""}`.trim();
  const lower = combined.toLowerCase();
  if (!lower) return { stepKey: null, matched: false, isTransshipment: false, rawText: "" };

  if (lower.includes("空箱提离") || lower.includes("放箱") || lower.includes("empty equipment dispatched") || lower.includes("empty release") || lower.includes("empty pick")) {
    return { stepKey: "empty_release", matched: true, isTransshipment: false, rawText: combined };
  }
  if (lower.includes("重箱进场") || lower.includes("出口重箱入场") || lower.includes("进场") || lower.includes("gate in") || lower.includes("export container received") || lower.includes("full in")) {
    return { stepKey: "gate_in", matched: true, isTransshipment: false, rawText: combined };
  }
  if (lower.includes("中转") || lower.includes("transship")) {
    return { stepKey: null, matched: true, extraCode: "TS", isTransshipment: true, rawText: combined };
  }
  if (lower.includes("装船") || /\bloaded (?:onto|on) vessel\b/.test(lower)) {
    return { stepKey: null, matched: true, extraCode: "VL", isTransshipment: false, rawText: combined };
  }
  if (lower.includes("重箱卸船") || lower.includes("进口重箱入场") || lower.includes("卸船") || lower.includes("discharged from vessel") || lower.includes("unloaded")) {
    return { stepKey: "discharged", matched: true, isTransshipment: false, rawText: combined };
  }
  if (lower.includes("换单") || lower.includes("delivery order") || /\bd\/o\b/.test(lower)) {
    return { stepKey: "do_exchange", matched: true, isTransshipment: false, rawText: combined };
  }
  if (lower.includes("重箱提离") || lower.includes("提货") || lower.includes("gate out") || lower.includes("import delivery") || lower.includes("full out")) {
    return { stepKey: "pickup", matched: true, isTransshipment: false, rawText: combined };
  }
  if (lower.includes("空箱返回") || lower.includes("空箱入场") || lower.includes("还箱") || lower.includes("empty container returned") || lower.includes("empty return")) {
    return { stepKey: "empty_return", matched: true, isTransshipment: false, rawText: combined };
  }

  return { stepKey: null, matched: false, isTransshipment: false, rawText: combined };
}

/**
 * Build the strict 8-step official progress timeline from real sailing legs, container statuses,
 * and chronological container movement events.
 *
 * Rules:
 * - ONLY lights up steps supported by real official timestamps/events returned by SITC.
 * - NEVER infers unoccurred steps (e.g., never assumes berthed/discharged just because movementCode="8").
 * - Loading (VL) and arrival (ATA) are not evidence of departure (ATD) or berthing (ATB).
 * - A multi-leg discharge requires a matching final port, even when it is the latest event.
 * - Preserves any official status outside the 8 steps verbatim in `extraStatuses` / `unknownStatuses`.
 */
export function buildOfficialTrackingTimeline({
  sailing = [],
  containers = [],
  events = [],
  finalPortName = "",
  finalPortCode = ""
} = {}) {
  const stepData = new Map();
  for (const step of TRACKING_STEPS) {
    stepData.set(step.key, {
      key: step.key,
      index: step.index,
      label: step.label,
      labelEn: step.labelEn,
      completed: false,
      current: false,
      time: null,
      location: null,
      detail: null
    });
  }

  const markStep = (key, { time = null, location = null, detail = null } = {}) => {
    const s = stepData.get(key);
    if (!s) return;
    s.completed = true;
    if (time && !s.time) s.time = time;
    if (location && !s.location) s.location = location;
    if (detail && !s.detail) s.detail = detail;
  };

  const extraStatuses = [];
  const unknownStatuses = [];
  const seenExtra = new Set();
  const seenUnknown = new Set();
  const addExtra = (code, parts, raw) => {
    const text = parts.filter(Boolean).join(" · ");
    if (!text || seenExtra.has(text)) return;
    seenExtra.add(text);
    extraStatuses.push({ code, text, raw });
  };

  const legs = Array.isArray(sailing) ? sailing : [];
  const firstLeg = legs[0] || null;
  const lastLeg = legs.length ? legs[legs.length - 1] : null;
  const isTransshipment = legs.length > 1;
  const destCandidates = [
    finalPortCode,
    finalPortName,
    lastLeg?.pod,
    lastLeg?.podName,
    lastLeg?.podNameEn,
    lastLeg?.podNameCn
  ].filter(value => value && value !== "-" && value !== "—");

  const isAtFinalDest = (...names) => names.some(name =>
    destCandidates.some(candidate => normalizePortMatch(name, candidate)));

  // 1. Real vessel departure & arrival/berth timestamps from official sailing legs
  if (firstLeg?.atd) {
    markStep("departed", {
      time: firstLeg.atd,
      location: firstLeg.polNameCn || firstLeg.polName || firstLeg.pol || null,
      detail: [firstLeg.vessel, firstLeg.voyage].filter(Boolean).join(" ") || null
    });
  }
  if (lastLeg?.atb) {
    markStep("berthed", {
      time: lastLeg.atb,
      location: lastLeg.podNameCn || lastLeg.podName || lastLeg.pod || null,
      detail: "实际靠泊"
    });
  } else if (lastLeg?.ata) {
    addExtra("ATA", ["实际抵港 (ATA)", lastLeg.podNameCn || lastLeg.podName || lastLeg.pod, lastLeg.ata]);
  }

  // 2. Chronological container movement events (when loaded)
  for (const ev of Array.isArray(events) ? events : []) {
    const cls = classifyOfficialMovement(ev.movementCode, ev.movementName, ev.movementNameEn);
    const evPort = ev.portNameCn || ev.portName || ev.portCode || null;
    const unconfirmedDischarge = cls.stepKey === "discharged" && isTransshipment &&
      !(ev.portCode ? isAtFinalDest(ev.portCode) : isAtFinalDest(ev.portName, ev.portNameCn));
    if (cls.extraCode || unconfirmedDischarge) {
      const code = cls.extraCode || "IC";
      const name = ev.movementName || ev.movementNameEn || OFFICIAL_MOVEMENT_CODE_MAP[code].labelCn;
      addExtra(ev.movementCode || code, [name, evPort, ev.eventDate], ev);
      continue;
    }

    if (!cls.matched) {
      const rawLabel = cls.rawText || ev.movementCode || "";
      if (rawLabel && !seenUnknown.has(rawLabel)) {
        seenUnknown.add(rawLabel);
        unknownStatuses.push(rawLabel);
      }
      continue;
    }

    markStep(cls.stepKey, {
      time: ev.eventDate || null,
      location: evPort,
      detail: ev.movementName || ev.movementNameEn || null
    });
  }

  // 3. Container current status summary (always present in searchTrack list3, even before movementDetail)
  const cntrList = Array.isArray(containers) ? containers : [];
  for (const c of cntrList) {
    const rawStatus = String(c?.status || "").trim().replace(/^[-—]$/, "");
    const rawStatusEn = String(c?.statusEn || "").trim().replace(/^[-—]$/, "");
    if (!rawStatus && !rawStatusEn) continue;
    const cls = classifyOfficialMovement("", rawStatus, rawStatusEn);
    if (cls.extraCode || (cls.stepKey === "discharged" && isTransshipment && !isAtFinalDest(c.currentPort))) {
      addExtra(cls.extraCode || "IC_TS", [rawStatus || rawStatusEn, c.currentPort]);
      continue;
    }
    if (!cls.matched) {
      const rawLabel = rawStatus || rawStatusEn;
      if (rawLabel && !seenUnknown.has(rawLabel)) {
        seenUnknown.add(rawLabel);
        unknownStatuses.push(rawLabel);
      }
      continue;
    }
    markStep(cls.stepKey, {
      location: c.currentPort || null,
      detail: rawStatus || rawStatusEn || null
    });
  }

  // Determine the furthest actually-confirmed step as "current" (do NOT retroactively fill skipped unconfirmed steps)
  const steps = TRACKING_STEPS.map((s) => stepData.get(s.key));
  let lastCompletedIdx = -1;
  for (let i = 0; i < steps.length; i += 1) {
    if (steps[i].completed) lastCompletedIdx = i;
  }
  if (lastCompletedIdx >= 0) {
    steps[lastCompletedIdx].current = true;
  }

  const currentStep = lastCompletedIdx >= 0 ? steps[lastCompletedIdx] : null;
  const fallbackLabel = unknownStatuses[0] || extraStatuses[0]?.text || "暂无官方节点";

  return {
    steps,
    currentStepKey: currentStep ? currentStep.key : null,
    currentStepLabel: currentStep ? currentStep.label : fallbackLabel,
    completedCount: steps.filter((s) => s.completed).length,
    extraStatuses,
    unknownStatuses
  };
}
