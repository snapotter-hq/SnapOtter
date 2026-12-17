import { SafeError } from "@snapotter/shared";

interface CronField {
  values: ReadonlySet<number>;
  wildcard: boolean;
}

interface ParsedCron {
  normalized: string;
  minute: CronField;
  hour: CronField;
  dayOfMonth: CronField;
  month: CronField;
  dayOfWeek: CronField;
}

const MAX_DAYS_PER_MONTH: Record<number, number> = {
  1: 31,
  2: 29,
  3: 31,
  4: 30,
  5: 31,
  6: 30,
  7: 31,
  8: 31,
  9: 30,
  10: 31,
  11: 30,
  12: 31,
};

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function invalidCronError(message: string): SafeError {
  return new SafeError(message, {
    kind: "operational",
    code: "INVALID_CRON",
    statusCode: 400,
  });
}

function parseNonNegativeInt(raw: string, label: string): number {
  if (!/^\d+$/.test(raw)) {
    throw invalidCronError(`Invalid ${label} token "${raw}" in cron expression`);
  }
  const value = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(value)) {
    throw invalidCronError(`Invalid ${label} value "${raw}" in cron expression`);
  }
  return value;
}

function parseCronField(
  raw: string,
  min: number,
  max: number,
  label: string,
  mapSevenToZero = false,
): CronField {
  if (!raw) throw invalidCronError(`Missing ${label} field in cron expression`);
  const values = new Set<number>();

  for (const part of raw.split(",")) {
    if (!part) {
      throw invalidCronError(`Empty list item in ${label} field of cron expression`);
    }
    const slashParts = part.split("/");
    if (slashParts.length > 2) {
      throw invalidCronError(`Invalid step syntax "${part}" in ${label} field`);
    }
    const [rangePart, stepPart] = slashParts;
    let step = 1;
    if (stepPart !== undefined) {
      step = parseNonNegativeInt(stepPart, `${label} step`);
      if (step < 1 || step > max) {
        throw invalidCronError(`Step in ${label} field must be between 1 and ${max}`);
      }
    }

    let start: number;
    let end: number;
    if (rangePart === "*") {
      start = min;
      end = max;
    } else if (rangePart.includes("-")) {
      const dashParts = rangePart.split("-");
      if (dashParts.length !== 2 || !dashParts[0] || !dashParts[1]) {
        throw invalidCronError(`Invalid range "${rangePart}" in ${label} field`);
      }
      start = parseNonNegativeInt(dashParts[0], label);
      end = parseNonNegativeInt(dashParts[1], label);
      if (start < min || end > max || start > end) {
        throw invalidCronError(
          `Range "${rangePart}" in ${label} field must be within ${min}-${max}`,
        );
      }
    } else {
      if (stepPart !== undefined) {
        start = parseNonNegativeInt(rangePart, label);
        end = max;
      } else {
        start = parseNonNegativeInt(rangePart, label);
        end = start;
      }
      if (start < min || start > max) {
        throw invalidCronError(
          `Value "${rangePart}" in ${label} field must be within ${min}-${max}`,
        );
      }
    }

    for (let v = start; v <= end; v += step) {
      values.add(mapSevenToZero && v === 7 ? 0 : v);
    }
  }

  if (values.size === 0) {
    throw invalidCronError(`No matching values in ${label} field`);
  }

  // cron-parser, which BullMQ uses to fire, reads a field that covers its whole
  // range (such as 1-31) as a wildcard, so day-matching here has to agree.
  const span = mapSevenToZero ? max : max - min + 1;
  return { values, wildcard: raw === "*" || values.size >= span };
}

function parseCronExpression(raw: string): ParsedCron {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw invalidCronError("Cron expression is required");
  }
  const fields = trimmed.split(/\s+/);
  if (fields.length !== 5) {
    throw invalidCronError(
      "Cron expression must have 5 fields (minute hour day-of-month month day-of-week)",
    );
  }

  const minute = parseCronField(fields[0], 0, 59, "minute");
  const hour = parseCronField(fields[1], 0, 23, "hour");
  const dayOfMonth = parseCronField(fields[2], 1, 31, "day-of-month");
  const month = parseCronField(fields[3], 1, 12, "month");
  const dayOfWeek = parseCronField(fields[4], 0, 7, "day-of-week", true);

  // Reject impossible day-of-month and month combinations such as Feb 31 or Apr 31
  // when day-of-week is wildcard (otherwise POSIX OR matching can still fire on dow).
  if (dayOfWeek.wildcard) {
    let possible = false;
    for (const m of month.values) {
      const maxDay = MAX_DAYS_PER_MONTH[m] ?? 31;
      for (const d of dayOfMonth.values) {
        if (d <= maxDay) {
          possible = true;
          break;
        }
      }
      if (possible) break;
    }
    if (!possible) {
      throw invalidCronError("Cron expression names an impossible calendar date");
    }
  }

  return {
    normalized: fields.join(" "),
    minute,
    hour,
    dayOfMonth,
    month,
    dayOfWeek,
  };
}

/** Whether a string is a valid IANA or UTC timezone accepted by Intl.DateTimeFormat. */
export function isValidCronTimezone(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 100) return false;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      weekday: "short",
      hourCycle: "h23",
    });
    if (formatterCache.size > 128) formatterCache.clear();
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

function zonedParts(
  fmt: Intl.DateTimeFormat,
  timestampMs: number,
): { month: number; day: number; hour: number; minute: number; dow: number } {
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let dow = 0;
  for (const part of fmt.formatToParts(timestampMs)) {
    switch (part.type) {
      case "month":
        month = Number.parseInt(part.value, 10);
        break;
      case "day":
        day = Number.parseInt(part.value, 10);
        break;
      case "hour":
        hour = Number.parseInt(part.value, 10);
        if (hour === 24) hour = 0;
        break;
      case "minute":
        minute = Number.parseInt(part.value, 10);
        break;
      case "weekday":
        dow = WEEKDAY_MAP[part.value] ?? 0;
        break;
    }
  }
  return { month, day, hour, minute, dow };
}

function matchesCronDay(cron: ParsedCron, day: number, dow: number): boolean {
  if (cron.dayOfMonth.wildcard && cron.dayOfWeek.wildcard) return true;
  if (cron.dayOfMonth.wildcard) return cron.dayOfWeek.values.has(dow);
  if (cron.dayOfWeek.wildcard) return cron.dayOfMonth.values.has(day);
  return cron.dayOfMonth.values.has(day) || cron.dayOfWeek.values.has(dow);
}

/**
 * Compute the next fire timestamp strictly after `after` for a 5-field cron
 * expression in `timeZone`, or null if none occurs within 8 years.
 */
export function computeNextCronRun(
  rawExpression: string,
  timeZone = "UTC",
  after: Date = new Date(),
): Date | null {
  const cron = parseCronExpression(rawExpression);
  const tz = timeZone.trim() || "UTC";
  if (!isValidCronTimezone(tz)) {
    throw new SafeError(`Invalid timezone "${timeZone}"`, {
      kind: "operational",
      code: "INVALID_TIMEZONE",
      statusCode: 400,
    });
  }

  const fmt = getFormatter(tz);
  let ts = Math.floor(after.getTime() / 60_000) * 60_000 + 60_000;
  const maxTs = ts + 8 * 366 * 86_400_000;

  while (ts <= maxTs) {
    const parts = zonedParts(fmt, ts);
    if (!cron.month.values.has(parts.month) || !matchesCronDay(cron, parts.day, parts.dow)) {
      const minsLeftInDay = (23 - parts.hour) * 60 + (60 - parts.minute);
      // Leave a 90-minute buffer before midnight so 1-hour or 2-hour DST shifts never skip a day.
      const jump = minsLeftInDay > 120 ? minsLeftInDay - 90 : 1;
      ts += jump * 60_000;
      continue;
    }
    if (!cron.hour.values.has(parts.hour)) {
      const minsToNextHour = 60 - parts.minute;
      const jump = minsToNextHour > 30 ? minsToNextHour - 15 : 1;
      ts += jump * 60_000;
      continue;
    }
    if (!cron.minute.values.has(parts.minute)) {
      ts += 60_000;
      continue;
    }
    return new Date(ts);
  }

  return null;
}

/** Validate and normalize a 5-field cron expression, throwing a 400 SafeError on invalid input. */
export function normalizeCronExpression(raw: string, timeZone = "UTC"): string {
  const parsed = parseCronExpression(raw);
  if (!computeNextCronRun(parsed.normalized, timeZone)) {
    throw invalidCronError("Cron expression never fires within the next 8 years");
  }
  return parsed.normalized;
}
