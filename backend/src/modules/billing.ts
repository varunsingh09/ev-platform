/** Price of a session, and the invoice that records it. */
import { config } from '../common/config.js';
import { Row, Sql } from '../common/db.js';

export interface Tariff { ratePaisePerKwh: number; sessionFeePaise: number; platformFeePaise: number; gstBps: number }
export interface Bill { energyPaise: number; sessionFeePaise: number; platformFeePaise: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; totalPaise: number }

/** Nothing delivered, nothing charged. Amounts are whole paise; CGST and SGST are always equal. */
export function computeBill(energyWh: number, t: Tariff, interState = false): Bill {
  const charged = energyWh > 0;
  const energyPaise = Math.round((energyWh * t.ratePaisePerKwh) / 1000);
  const sessionFeePaise = charged ? t.sessionFeePaise : 0;
  const platformFeePaise = charged ? t.platformFeePaise : 0;
  const taxablePaise = energyPaise + sessionFeePaise + platformFeePaise;
  const igstPaise = interState ? Math.round((taxablePaise * t.gstBps) / 10_000) : 0;
  const cgstPaise = interState ? 0 : Math.round((taxablePaise * t.gstBps) / 20_000);
  return { energyPaise, sessionFeePaise, platformFeePaise, taxablePaise, cgstPaise, sgstPaise: cgstPaise, igstPaise, totalPaise: taxablePaise + igstPaise + 2 * cgstPaise };
}

/** IGST only for a customer registered in another state. To be confirmed by the tax adviser. */
export const isInterState = (customerGstin: string | null, operatorState: string) => !!customerGstin && customerGstin.slice(0, 2) !== operatorState;

/** Indian financial year in IST: April 2026 to March 2027 is "2627". */
export function financialYear(at: Date): string {
  const ist = new Date(at.getTime() + 5.5 * 3_600_000);
  const start = ist.getUTCFullYear() - (ist.getUTCMonth() < 3 ? 1 : 0);
  return `${String(start).slice(2)}${String(start + 1).slice(2)}`;
}

/** Consecutive numbers per operator, series and financial year. The row lock prevents gaps and duplicates. */
async function nextNumber(sql: Sql, operator: Row, kind: 'INVOICE' | 'CREDIT_NOTE'): Promise<string> {
  const series = `${kind === 'INVOICE' ? 'I' : 'C'}${financialYear(new Date())}`;
  const { lastNumber } = (await sql.one(
    `INSERT INTO invoice_counters VALUES ($1,$2,1) ON CONFLICT (operator_id, series) DO UPDATE SET last_number = invoice_counters.last_number + 1 RETURNING last_number`,
    [operator.id, series]))!;
  return `${operator.code}${series}-${String(lastNumber).padStart(7, '0')}`; // 16 characters, the GST maximum
}

const insert = (sql: Sql, kind: string, number: string, s: Row, b: Pick<Bill, 'taxablePaise' | 'cgstPaise' | 'sgstPaise' | 'igstPaise' | 'totalPaise'>, details: object, original: string | null) =>
  sql.one(`INSERT INTO invoices (kind, number, operator_id, user_id, session_id, original_invoice_id, taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise, details)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [kind, number, s.operatorId, s.userId, s.id, original, b.taxablePaise, b.cgstPaise, b.sgstPaise, b.igstPaise, b.totalPaise, details]);

export async function issueInvoice(sql: Sql, session: Row, bill: Bill, energyWh: number) {
  const x = (await sql.one(
    `SELECT o.id, o.code, o.legal_name, o.address AS operator_address, o.gstin AS operator_gstin, o.state_code, s.name AS station, s.address AS station_address,
            cl.charge_point_id, cl.number AS connector, u.full_name, u.phone, u.gstin AS customer_gstin
       FROM connector_live cl JOIN stations s ON s.id = cl.station_id JOIN operators o ON o.id = s.operator_id, users u WHERE cl.id = $1 AND u.id = $2`, [session.connectorId, session.userId]))!;
  const { id: operatorId, code, ...parties } = x;
  const details = { ...parties, ...bill, energyWh, ratePaisePerKwh: session.ratePaisePerKwh, gstBps: session.gstBps, sac: config.sacCode, paymentMethod: 'Wallet', startedAt: session.startedAt };
  return insert(sql, 'INVOICE', await nextNumber(sql, x, 'INVOICE'), { ...session, operatorId }, bill, details, null);
}

/** Credit note for a (partial) refund, with the tax split in the invoice's proportion. */
export async function issueCreditNote(sql: Sql, sessionId: string, amountPaise: number, reason: string) {
  const inv = (await sql.one(`SELECT i.*, o.code FROM invoices i JOIN operators o ON o.id = i.operator_id WHERE i.session_id = $1 AND i.kind = 'INVOICE'`, [sessionId]))!;
  const share = (v: number) => Math.round((v * amountPaise) / inv.totalPaise);
  const [cgstPaise, igstPaise] = [share(inv.cgstPaise), share(inv.igstPaise)];
  const part = { cgstPaise, sgstPaise: cgstPaise, igstPaise, taxablePaise: amountPaise - 2 * cgstPaise - igstPaise, totalPaise: amountPaise };
  return insert(sql, 'CREDIT_NOTE', await nextNumber(sql, { id: inv.operatorId, code: inv.code }, 'CREDIT_NOTE'), { id: sessionId, operatorId: inv.operatorId, userId: inv.userId }, part,
    { ...inv.details, ...part, reason, originalNumber: inv.number }, inv.id);
}
