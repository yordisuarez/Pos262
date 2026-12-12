export const UPDATE_SNOOZE_MS = 30 * 60 * 1000;

export interface UpdateSnooze {
  version: string;
  until: number;
}

export function makeUpdateSnooze(version: string, now = Date.now()): UpdateSnooze {
  return { version, until: now + UPDATE_SNOOZE_MS };
}

export function isUpdateSnoozed(
  snooze: UpdateSnooze | null,
  version: string | undefined,
  now = Date.now(),
): boolean {
  return Boolean(snooze && version && snooze.version === version && snooze.until > now);
}

export function parseUpdateSnooze(raw: string | null): UpdateSnooze | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<UpdateSnooze>;
    if (typeof parsed.version !== 'string' || typeof parsed.until !== 'number') return null;
    return { version: parsed.version, until: parsed.until };
  } catch {
    return null;
  }
}
