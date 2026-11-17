/** `0:01.20`: minutes, seconds and hundredths, rounded to the nearest hundredth. */
export function clockText(seconds: number): string {
  const total = Math.round(Math.max(0, seconds) * 100);
  const whole = Math.floor(total / 100);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}.${String(total % 100).padStart(2, '0')}`;
}
