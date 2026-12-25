/** Written by hand: number and date formatting differs between phones. */
const group = (n: string) => n.replace(/^(\d+)(\d{3})$/, (_, a: string, b: string) => `${a.replace(/\B(?=(\d{2})+$)/g, ',')},${b}`);
export function rupees(paise: number): string {
  const [whole, part] = (Math.abs(paise) / 100).toFixed(2).split('.');
  return `${paise < 0 ? '-' : ''}₹${group(whole)}${part === '00' ? '' : `.${part}`}`;
}
export const kwh = (wh: number, digits = 2) => (wh / 1000).toFixed(digits);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');
export const time = (t: string | number | Date) => { const d = new Date(t); return `${d.getHours() % 12 || 12}:${two(d.getMinutes())} ${d.getHours() < 12 ? 'am' : 'pm'}`; };
export function day(t: string | number | Date): string {
  const d = new Date(t); const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === new Date().getFullYear() ? '' : ` ${d.getFullYear()}`}`;
}
export const when = (t: string) => `${day(t)}, ${time(t)}`;
export const clock = (minute: number) => time(new Date(2000, 0, 1, 0, minute)).replace(':00', '');
export const words = (code: string) => { const s = code.replace(/_/g, ' ').toLowerCase(); return s[0].toUpperCase() + s.slice(1); };
export const plug = (type: string) => ({ CCS2: 'CCS2', TYPE2: 'Type 2', CHADEMO: 'CHAdeMO', GBT: 'GB/T', BHARAT_AC001: 'Bharat AC', BHARAT_DC001: 'Bharat DC', LECCS: 'LECCS' })[type] ?? type;
export const withGst = (paise: number, gstBps: number) => Math.round(paise * (1 + gstBps / 10_000));
export const STATUS: Record<string, { label: string; tone: 'good' | 'busy' | 'bad' }> = {
  AVAILABLE: { label: 'Available', tone: 'good' }, PREPARING: { label: 'Cable plugged in', tone: 'busy' }, CHARGING: { label: 'In use', tone: 'busy' }, OCCUPIED: { label: 'Occupied', tone: 'busy' }, RESERVED: { label: 'Reserved', tone: 'busy' },
  FAULTED: { label: 'Out of order', tone: 'bad' }, OFFLINE: { label: 'Offline', tone: 'bad' }, MAINTENANCE: { label: 'Under maintenance', tone: 'bad' },
};
