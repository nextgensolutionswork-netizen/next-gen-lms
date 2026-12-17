/**
 * Checks whether a mock interview slot's date and end time have already passed
 * (evaluated in Asia/Kolkata +05:30).
 */
export function isMockSlotExpired(
  slot: { slot_date?: string | null; slot_time?: string | null },
  now: Date = new Date()
): boolean {
  const rawDate = (slot.slot_date || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    return false;
  }

  const rawTime = (slot.slot_time || '').trim();
  const rangeParts = rawTime.split(/\s*(?:-|–|—|\bto\b)\s*/i).filter(Boolean);
  const endPart = rangeParts.length > 1 ? rangeParts[rangeParts.length - 1] : rangeParts[0] || '';

  let hours = 23;
  let minutes = 59;

  const timeMatch = endPart.match(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?/i);
  if (timeMatch) {
    let parsedHour = Number(timeMatch[1]);
    const parsedMinute = timeMatch[2] ? Number(timeMatch[2]) : 0;
    const meridiem = timeMatch[3]?.toUpperCase();

    if (meridiem === 'PM' && parsedHour < 12) {
      parsedHour += 12;
    } else if (meridiem === 'AM' && parsedHour === 12) {
      parsedHour = 0;
    }

    if (
      Number.isFinite(parsedHour) &&
      parsedHour >= 0 &&
      parsedHour <= 23 &&
      Number.isFinite(parsedMinute) &&
      parsedMinute >= 0 &&
      parsedMinute <= 59
    ) {
      hours = parsedHour;
      minutes = parsedMinute;
    }
  }

  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const slotEndMs = new Date(`${rawDate}T${hh}:${mm}:00+05:30`).getTime();
  if (Number.isNaN(slotEndMs)) {
    return false;
  }

  return now.getTime() > slotEndMs;
}
