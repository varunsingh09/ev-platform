import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import PDFDocument from 'pdfkit';
import { Caller, Me } from '../common/auth.js';
import { Db, Row } from '../common/db.js';
import { PageQuery } from '../common/fields.js';

const rs = (paise: number) => `Rs. ${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Prints the frozen invoice data, so an old invoice never changes when an address or a tax rate does. */
export function invoicePdf(i: Row): PDFKit.PDFDocument {
  const d = i.details;
  const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: i.number } });
  const note = i.kind === 'CREDIT_NOTE';
  doc.fontSize(18).text(note ? 'Credit note' : d.operatorGstin ? 'Tax invoice' : 'Bill of supply').moveDown(0.4);
  doc.fontSize(10);
  const line = (label: string, value: unknown) => {
    if (value === null || value === undefined || value === '') return;
    const y = doc.y;
    doc.fillColor('#666').text(label, 50, y, { width: 170 }).fillColor('#000').text(String(value), 230, y, { width: 315 }).moveDown(0.25);
  };
  const heading = (t: string) => doc.moveDown(0.8).fontSize(12).text(t, 50).moveDown(0.3).fontSize(10);
  line('Number', i.number);
  line('Date', new Date(i.issuedAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }));
  if (note) { line('For invoice', d.originalNumber); line('Reason', d.reason); }
  heading('Supplier'); line('Name', d.legalName); line('Address', d.operatorAddress); line('GSTIN', d.operatorGstin);
  heading('Customer'); line('Name', d.fullName); line('Phone', d.phone); line('GSTIN', d.customerGstin);
  heading('Charging'); line('Station', `${d.station}, ${d.stationAddress}`); line('Charger', `${d.chargePointId}, connector ${d.connector}`); line('Session', i.sessionId);
  line('Energy', `${(d.energyWh / 1000).toFixed(3)} kWh`); line('Rate per kWh', rs(d.ratePaisePerKwh)); line('SAC', d.sac);
  heading('Amount');
  if (!note) { line('Energy charge', rs(d.energyPaise)); if (d.sessionFeePaise) line('Session fee', rs(d.sessionFeePaise)); if (d.platformFeePaise) line('Platform fee', rs(d.platformFeePaise)); }
  line('Taxable value', rs(i.taxablePaise));
  if (i.cgstPaise) { line(`CGST ${d.gstBps / 200}%`, rs(i.cgstPaise)); line(`SGST ${d.gstBps / 200}%`, rs(i.sgstPaise)); }
  if (i.igstPaise) line(`IGST ${d.gstBps / 100}%`, rs(i.igstPaise));
  doc.font('Helvetica-Bold'); line('Total', rs(i.totalPaise)); doc.font('Helvetica');
  line('Paid with', d.paymentMethod);
  doc.end();
  return doc;
}

@ApiTags('Invoices') @ApiBearerAuth()
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly db: Db) {}
  @Get() @ApiOperation({ summary: 'My invoices and credit notes' })
  list(@Me() me: Caller, @Query() q: PageQuery) { return this.db.all('SELECT id, kind, number, session_id, taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise, issued_at FROM invoices WHERE user_id = $1 ORDER BY issued_at DESC LIMIT $2 OFFSET $3', [me.id, q.limit, q.offset]); }
  private async find(me: Caller, id: string) {
    const i = await this.db.one('SELECT * FROM invoices WHERE id = $1', [id]);
    const staff = i && me.permissions.includes('revenue.view') && (!me.operatorIds || me.operatorIds.includes(i.operatorId));
    if (!i || (i.userId !== me.id && !staff)) throw new NotFoundException('Invoice not found');
    return i;
  }
  @Get(':id') @ApiOperation({ summary: 'One invoice' }) one(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) { return this.find(me, id); }
  @Get(':id/pdf') @ApiProduces('application/pdf') @ApiOperation({ summary: 'Download as PDF' })
  async pdf(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const i = await this.find(me, id);
    res.set({ 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${i.number}.pdf"` });
    invoicePdf(i).pipe(res);
  }
}
