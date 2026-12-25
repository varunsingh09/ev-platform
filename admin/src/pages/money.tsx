import { App, Button, Drawer, Form, Input, InputNumber, Popconfirm, Radio, Space } from 'antd';
import { useState } from 'react';
import { download, saveFile } from '../api';
import { useCan } from '../me';
import { FormButton, List, Page, rupees, Status, useAction, when, words } from '../ui';

export function Invoices() {
  const { message } = App.useApp();
  return <Page title="Invoices"><List path="/admin/invoices" empty="No invoices yet. They appear after the first paid session." columns={[
    { title: 'Number', dataIndex: 'number' }, { title: 'Kind', dataIndex: 'kind', render: words }, { title: 'Date', dataIndex: 'issuedAt', render: when }, { title: 'Customer', dataIndex: 'phone' }, { title: 'Taxable', dataIndex: 'taxablePaise', align: 'right', render: rupees }, { title: 'GST', dataIndex: 'gstPaise', align: 'right', render: rupees }, { title: 'Total', dataIndex: 'totalPaise', align: 'right', render: rupees },
    { title: '', fixed: 'right', render: (_, i) => <Button size="small" onClick={() => download(`/invoices/${i.id}/pdf`).then((b) => saveFile(b, `${i.number}.pdf`), (e) => message.error(e.message))}>Download PDF</Button> }]} /></Page>;
}
export function Refunds() {
  const action = useAction();
  const decide = (r: any, decision: string) => action.mutate({ method: 'POST', path: `/admin/refunds/${r.id}/decide`, body: { decision }, done: decision === 'APPROVED' ? 'Refund approved and credited' : 'Refund rejected' });
  return <Page title="Refunds"><List path="/admin/refunds" empty="No refund requests" columns={[
    { title: 'Status', dataIndex: 'status', render: (v) => <Status value={v} /> }, { title: 'Requested', dataIndex: 'createdAt', render: when }, { title: 'Customer', dataIndex: 'phone' }, { title: 'Station', dataIndex: 'station' }, { title: 'Reason', dataIndex: 'reason', width: 260 },
    { title: 'Refund', dataIndex: 'amountPaise', align: 'right', render: rupees }, { title: 'Paid', dataIndex: 'sessionTotalPaise', align: 'right', render: rupees },
    { title: '', fixed: 'right', render: (_, r) => r.status === 'REQUESTED' && <Space><Popconfirm title={`Credit ${rupees(r.amountPaise)} to the customer's wallet? This cannot be undone.`} okText="Approve" onConfirm={() => decide(r, 'APPROVED')}><Button size="small" type="primary">Approve</Button></Popconfirm><Popconfirm title="Reject this request?" okText="Reject" onConfirm={() => decide(r, 'REJECTED')}><Button size="small">Reject</Button></Popconfirm></Space> }]} /></Page>;
}
export const Payments = () => <Page title="Payments"><List path="/admin/payments" empty="No payments yet" columns={[
  { title: 'Status', dataIndex: 'status', render: (v) => <Status value={v} label={v === 'CREATED' ? 'Not completed' : undefined} /> }, { title: 'Time', dataIndex: 'createdAt', render: when }, { title: 'Customer', dataIndex: 'phone' }, { title: 'Amount', dataIndex: 'amountPaise', align: 'right', render: rupees }, { title: 'Gateway', dataIndex: 'gateway', render: words }, { title: 'Method', dataIndex: 'method' }, { title: 'Gateway payment', dataIndex: 'gatewayPaymentId' }, { title: 'Problem', dataIndex: 'failureReason' }]} /></Page>;
export function Wallets() {
  const [open, setOpen] = useState<any>(null);
  const can = useCan();
  return <Page title="Wallets"><List path="/admin/wallets" empty="No wallets yet" onRow={setOpen} columns={[
    { title: 'Customer', dataIndex: 'phone' }, { title: 'Name', dataIndex: 'fullName' }, { title: 'Balance', dataIndex: 'balancePaise', align: 'right', render: rupees }, { title: 'Reserved', dataIndex: 'heldPaise', align: 'right', render: rupees }, { title: 'Last used', dataIndex: 'lastUsedAt', render: (v) => when(v) || 'Never' }]} />
    <Drawer open={!!open} onClose={() => setOpen(null)} size={640} title={open && `Wallet of ${open.phone}`} extra={open && can('wallet.adjust') && <FormButton once label="Correct balance" title={`Correct the wallet of ${open.phone}`} done="Balance corrected" path={`/super-admin/wallets/${open.id}/adjust`} initial={{ sign: 1 }} convert={(v) => ({ amountPaise: Math.round(v.amount * 100) * v.sign, reason: v.reason })}>
      <Form.Item name="sign" label="What"><Radio.Group options={[{ value: 1, label: 'Add money' }, { value: -1, label: 'Take money away' }]} /></Form.Item><Form.Item name="amount" label="Amount (₹)" rules={[{ required: true, message: 'Enter an amount' }]}><InputNumber min={0.01} max={100000} precision={2} style={{ width: '100%' }} /></Form.Item>
      <Form.Item name="reason" label="Reason" extra="The customer sees this text" rules={[{ required: true, message: 'Enter the reason' }]}><Input maxLength={200} /></Form.Item></FormButton>}>{open && <List path={`/admin/wallets/${open.id}/transactions`} empty="No transactions yet" columns={[{ title: 'Time', dataIndex: 'createdAt', render: when }, { title: 'Type', dataIndex: 'type', render: words }, { title: 'Amount', dataIndex: 'amountPaise', align: 'right', render: rupees }, { title: 'Balance after', dataIndex: 'balanceAfterPaise', align: 'right', render: rupees }]} />}</Drawer></Page>;
}
