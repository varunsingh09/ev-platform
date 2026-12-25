import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { token } from './api';
import { SERVER } from './config';
export async function openInvoice(id: string, number: string) {
  const target = new File(Paths.cache, `${number}.pdf`);
  if (target.exists) target.delete();
  const file = await File.downloadFileAsync(`${SERVER}/api/v1/invoices/${id}/pdf`, target, { headers: { authorization: `Bearer ${await token()}` } });
  await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: number });
}
