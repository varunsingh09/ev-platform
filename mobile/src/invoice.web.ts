import { token } from './api';
import { SERVER } from './config';
export async function openInvoice(id: string, number: string) {
  const res = await fetch(`${SERVER}/api/v1/invoices/${id}/pdf`, { headers: { authorization: `Bearer ${await token()}` } });
  if (!res.ok) throw new Error('The invoice could not be loaded');
  Object.assign(document.createElement('a'), { href: URL.createObjectURL(await res.blob()), download: `${number}.pdf` }).click();
}
