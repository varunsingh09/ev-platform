import { useQuery } from '@tanstack/react-query';
import { Alert, Checkbox, DatePicker, Form, Input, InputNumber, Popconfirm, Button, Select, Skeleton, Space, Switch, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { api } from '../api';
import { useDefaults } from '../config';
import { FormButton, List, Page, rupees, Status, useAction, when, words } from '../ui';

const need = (message: string) => [{ required: true, message }];
function Whole({ path, columns, empty, rowKey = 'id' }: { path: string; columns: ColumnsType<any>; empty: string; rowKey?: string }) {
  const q = useQuery({ queryKey: [path], queryFn: () => api<any[]>('GET', path) });
  return q.isError ? <Alert type="error" title={q.error.message} /> : <Table rowKey={rowKey} loading={q.isPending} dataSource={q.data} columns={columns} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: empty }} />;
}

export function Control() {
  const q = useQuery({ queryKey: ['/super-admin/control'], queryFn: () => api('GET', '/super-admin/control') });
  if (!q.data) return q.isError ? <Alert type="error" title={q.error.message} /> : <Skeleton active />;
  const s = q.data; const paused = s.chargingPaused || s.topupsPaused;
  return <Page title="Control">
    <Alert type={paused ? 'warning' : 'success'} showIcon style={{ marginBottom: 20 }} title={paused ? `Paused: ${[s.chargingPaused && 'new charging', s.topupsPaused && 'adding money'].filter(Boolean).join(' and ')}` : 'Everything is running'} />
    <section className="panel"><h3>Platform switches</h3>
      <p>A pause stops new sessions or payments at all stations. Running sessions finish normally. {s.notice ? <>Notice in the app now: <b>{s.notice}</b></> : 'No notice is shown in the app.'}</p>
      <FormButton primary label="Change switches" confirm="Save switches" title="Platform switches" done="Switches changed" method="PUT" path="/super-admin/control" initial={{ ...s, notice: s.notice ?? '' }}>
        <Form.Item name="chargingPaused" label="Pause new charging" valuePropName="checked"><Switch /></Form.Item><Form.Item name="topupsPaused" label="Pause adding money" valuePropName="checked"><Switch /></Form.Item>
        <Form.Item name="notice" label="Notice in the app" extra="Shown at the top of the app until you remove it"><Input.TextArea maxLength={300} rows={3} /></Form.Item></FormButton></section>
    <section className="panel"><h3>Message to all customers</h3><p>Appears under Notifications in the app. It cannot be taken back.</p>
      <FormButton label="Write message" confirm="Send to all" title="Message to all customers" done="Message sent" path="/super-admin/messages"><Form.Item name="title" label="Title" rules={need('Enter a title')}><Input maxLength={80} /></Form.Item><Form.Item name="body" label="Text" rules={need('Enter the text')}><Input.TextArea maxLength={500} rows={4} /></Form.Item></FormButton></section>
  </Page>;
}

export function PromoCodes() {
  const action = useAction();
  return <Page title="Promo codes" actions={<FormButton primary label="Add promo code" title="Add promo code" done="Promo code added" path="/super-admin/promo-codes" initial={{ amount: 100, maxUses: 100 }} convert={(v) => ({ code: v.code, amountPaise: Math.round(v.amount * 100), maxUses: v.maxUses, validUntil: v.until.endOf('day').toISOString() })}>
    <p>Each customer can use a code once. The credit can be spent on charging only.</p>
    <Form.Item name="code" label="Code" normalize={(v: string) => v.toUpperCase()} rules={[{ required: true, pattern: /^[A-Z0-9]{5,20}$/, message: '5 to 20 letters and digits' }]}><Input maxLength={20} /></Form.Item>
    <Form.Item name="amount" label="Wallet credit (₹)" rules={need('Enter an amount')}><InputNumber min={1} max={100000} style={{ width: '100%' }} /></Form.Item>
    <Form.Item name="maxUses" label="Number of customers" rules={need('Enter a number')}><InputNumber min={1} max={1000000} precision={0} style={{ width: '100%' }} /></Form.Item>
    <Form.Item name="until" label="Last day" rules={need('Choose the last day')}><DatePicker style={{ width: '100%' }} disabledDate={(d) => d.endOf('day').valueOf() < Date.now()} /></Form.Item></FormButton>}>
    <List path="/super-admin/promo-codes" empty="No promo codes yet" columns={[{ title: 'Code', dataIndex: 'code' }, { title: 'Credit', dataIndex: 'amountPaise', align: 'right', render: rupees }, { title: 'Used', align: 'right', render: (_, p) => `${p.uses} of ${p.maxUses}` }, { title: 'Credit given', align: 'right', render: (_, p) => rupees(p.uses * p.amountPaise) }, { title: 'Last day', dataIndex: 'validUntil', render: when },
      { title: 'Status', render: (_, p) => { const over = new Date(p.validUntil).getTime() < Date.now(); return <Status value={p.active && !over && p.uses < p.maxUses ? 'ACTIVE' : 'INACTIVE'} label={!p.active ? 'Stopped' : over ? 'Expired' : p.uses >= p.maxUses ? 'Used up' : 'Active'} />; } },
      { title: '', render: (_, p) => <Button size="small" danger={p.active} onClick={() => action.mutate({ method: 'PATCH', path: `/super-admin/promo-codes/${p.code}`, body: { active: !p.active }, done: p.active ? 'Promo code stopped' : 'Promo code active again' })}>{p.active ? 'Stop' : 'Resume'}</Button> }]} /></Page>;
}

export function Admins() {
  const operators = useQuery({ queryKey: ['/super-admin/operators'], queryFn: () => api<any[]>('GET', '/super-admin/operators') });
  const permissions = useQuery({ queryKey: ['admin-permissions'], queryFn: () => api<{ code: string; description: string }[]>('GET', '/super-admin/admin-permissions') });
  const action = useAction();
  return <Page title="Admins" actions={<FormButton primary label="Add admin" title="Add admin" done="Admin added. Now assign an operator." path="/super-admin/admins">
    <Form.Item name="fullName" label="Name" rules={need('Enter a name')}><Input /></Form.Item><Form.Item name="email" label="Email" rules={[{ required: true, type: 'email', message: 'Enter an email address' }]}><Input autoComplete="off" /></Form.Item>
    <Form.Item name="password" label="First password" extra="Pass it on by a safe route" rules={[{ required: true, min: 12, message: 'At least 12 characters' }]}><Input.Password autoComplete="new-password" /></Form.Item></FormButton>}>
    <Whole path="/super-admin/admins" empty="No admins yet" columns={[{ title: 'Name', dataIndex: 'fullName' }, { title: 'Email', dataIndex: 'email' }, { title: 'Operators', dataIndex: 'operators', render: (v: string[]) => v.join(', ') || 'None, so nothing is visible yet' }, { title: 'Status', dataIndex: 'status', render: (v) => <Status value={v} /> },
      { title: '', fixed: 'right', render: (_, a) => <FormButton label="Assign operator" title={`Assign an operator to ${a.fullName}`} done="Operator assigned" path={`/super-admin/admins/${a.id}/operators`}><Form.Item name="operatorId" label="Operator" rules={need('Choose an operator')}><Select options={operators.data?.map((o) => ({ value: o.id, label: o.legalName }))} /></Form.Item></FormButton> },
      { title: '', fixed: 'right', render: (_, a) => <Space><FormButton label="Permissions" confirm="Save permissions" title={`What ${a.fullName} may do`} done="Permissions changed" method="PUT" path={`/super-admin/admins/${a.id}/permissions`} initial={{ permissions: a.permissions }}><Form.Item name="permissions"><Checkbox.Group options={permissions.data?.map((p) => ({ value: p.code, label: p.description }))} style={{ display: 'grid', gap: 10 }} /></Form.Item></FormButton>
        <FormButton label="New password" confirm="Set password" title={`New password for ${a.fullName}`} done="Password changed" path={`/super-admin/admins/${a.id}/password`}><p>All logins of this admin end at once.</p><Form.Item name="password" label="Password" extra="Pass it on by a safe route" rules={[{ required: true, min: 12, message: 'At least 12 characters' }]}><Input.Password autoComplete="new-password" /></Form.Item></FormButton></Space> },
      { title: '', fixed: 'right', render: (_, a) => { const stop = a.status === 'ACTIVE'; const label = stop ? 'Suspend' : 'Restore'; return <Popconfirm title={stop ? 'Suspend this admin? They are logged out at once.' : 'Let this admin log in again?'} okText={label} onConfirm={() => action.mutate({ method: 'PATCH', path: `/super-admin/users/${a.id}/status`, body: { status: stop ? 'SUSPENDED' : 'ACTIVE' }, done: stop ? 'Admin suspended' : 'Admin restored' })}><Button danger={stop}>{label}</Button></Popconfirm>; } }]} /></Page>;
}
export function Operators() {
  const commission = (useDefaults().data?.defaultCommissionBps ?? 1000) / 100;
  const action = useAction();
  return <Page title="Operators" actions={<FormButton primary label="Add operator" title="Add operator" done="Operator added" path="/super-admin/operators" initial={{ commission }} convert={({ commission, ...v }) => ({ ...v, gstin: v.gstin || undefined, commissionBps: Math.round(commission * 100) })}>
  <Form.Item name="legalName" label="Legal name" rules={need('Enter the legal name')}><Input /></Form.Item><Form.Item name="address" label="Address for invoices" rules={need('Enter the address')}><Input /></Form.Item>
  <Form.Item name="code" label="Invoice prefix" extra="Three letters. Cannot be changed later." rules={[{ required: true, pattern: /^[A-Z]{3}$/, message: 'Three capital letters' }]}><Input maxLength={3} /></Form.Item>
  <Form.Item name="stateCode" label="GST state code" extra="For example 29 for Karnataka" rules={[{ required: true, pattern: /^\d{2}$/, message: 'Two digits' }]}><Input maxLength={2} /></Form.Item>
  <Form.Item name="gstin" label="GSTIN" extra="Leave empty if not registered. No GST is charged then." rules={[{ pattern: /^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/, message: 'This is not a valid GSTIN' }]}><Input maxLength={15} /></Form.Item>
  <Form.Item name="commission" label="Commission (%)"><InputNumber min={0} max={100} step={0.5} /></Form.Item></FormButton>}>
  <Whole path="/super-admin/operators" empty="No operators yet" columns={[{ title: 'Name', dataIndex: 'legalName' }, { title: 'Prefix', dataIndex: 'code' }, { title: 'GSTIN', dataIndex: 'gstin', render: (v) => v ?? 'Not registered' }, { title: 'State code', dataIndex: 'stateCode' }, { title: 'Commission', dataIndex: 'commissionBps', align: 'right', render: (v) => `${v / 100}%` }, { title: 'Status', dataIndex: 'status', render: (v) => <Status value={v} /> },
    { title: '', fixed: 'right', render: (_, o) => { const stop = o.status === 'ACTIVE'; return <Space><FormButton label="Edit" confirm="Save changes" title={`Edit ${o.legalName}`} done="Operator changed" method="PATCH" path={`/super-admin/operators/${o.id}`} initial={{ legalName: o.legalName, address: o.address, commission: o.commissionBps / 100 }} convert={({ commission, ...v }) => ({ ...v, commissionBps: Math.round(commission * 100) })}>
      <Form.Item name="legalName" label="Legal name" rules={need('Enter the legal name')}><Input /></Form.Item><Form.Item name="address" label="Address for invoices" rules={need('Enter the address')}><Input /></Form.Item><Form.Item name="commission" label="Commission (%)" extra="For sessions that start from now on" rules={need('Enter the commission')}><InputNumber min={0} max={100} step={0.5} /></Form.Item></FormButton>
      <Popconfirm title={stop ? 'Suspend this operator? Its stations disappear from the app. Running sessions finish.' : 'Show the stations of this operator again?'} okText={stop ? 'Suspend' : 'Restore'} onConfirm={() => action.mutate({ method: 'PATCH', path: `/super-admin/operators/${o.id}`, body: { status: stop ? 'SUSPENDED' : 'ACTIVE' }, done: stop ? 'Operator suspended' : 'Operator restored' })}><Button danger={stop}>{stop ? 'Suspend' : 'Restore'}</Button></Popconfirm></Space>; } }]} /></Page>;
}
export const Networks = () => <Page title="Networks"><Alert type="info" showIcon style={{ marginBottom: 20 }} title="A partner network can be switched on only after a signed agreement and with its adapter installed. Until then its chargers cannot be used here." />
  <Whole path="/super-admin/providers" empty="No networks" columns={[{ title: 'Network', dataIndex: 'name' }, { title: 'Connection', dataIndex: 'adapter', render: (v) => ({ OCPP16: 'OCPP 1.6J', OCPP201: 'OCPP 2.0.1', OCPI221: 'OCPI 2.2.1', PARTNER_API: 'Partner API' })[v as string] }, { title: 'Status', dataIndex: 'enabled', render: (v) => <Status value={v ? 'ACTIVE' : 'OFF'} label={v ? 'In use' : 'Not connected'} /> }]} /></Page>;
export const Vehicles = () => <Page title="Vehicles" actions={<FormButton primary label="Add model" title="Add model" done="Model added" path="/brands/models" convert={(v) => ({ brand: v.brand, name: v.name, connectorTypes: v.connectorTypes, batteryWh: v.battery ? Math.round(v.battery * 1000) : undefined, maxAcW: v.ac ? Math.round(v.ac * 1000) : undefined, maxDcW: v.dc ? Math.round(v.dc * 1000) : undefined })}>
  <Form.Item name="brand" label="Brand" extra="A new name creates a new brand" rules={need('Enter the brand')}><Input /></Form.Item><Form.Item name="name" label="Model" rules={need('Enter the model')}><Input /></Form.Item>
  <Form.Item name="connectorTypes" label="Connectors" rules={need('Choose at least one')}><Select mode="multiple" options={['CCS2', 'TYPE2', 'CHADEMO', 'GBT', 'BHARAT_AC001', 'BHARAT_DC001', 'LECCS'].map((value) => ({ value, label: value.replace('_', ' ') }))} /></Form.Item>
  <Form.Item name="battery" label="Battery (kWh)"><InputNumber min={1} max={300} /></Form.Item><Form.Item name="ac" label="Highest AC power (kW)"><InputNumber min={1} max={50} /></Form.Item><Form.Item name="dc" label="Highest DC power (kW)"><InputNumber min={1} max={500} /></Form.Item></FormButton>}>
  <Models /></Page>;
function Models() {
  const q = useQuery({ queryKey: ['brands'], queryFn: () => api<any[]>('GET', '/brands') });
  const kw = (v: number | null) => (v ? `${v / 1000} kW` : 'Not entered');
  return <Table rowKey="id" loading={q.isPending} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} dataSource={q.data?.flatMap((b) => b.models.map((m: any) => ({ ...m, brand: b.name })))} columns={[{ title: 'Brand', dataIndex: 'brand' }, { title: 'Model', dataIndex: 'name' }, { title: 'Battery', dataIndex: 'batteryWh', render: (v) => (v ? `${v / 1000} kWh` : 'Not entered') }, { title: 'Connectors', dataIndex: 'connectorTypes', render: (v: string[]) => v.map((x) => x.replace('_', ' ')).join(', ') }, { title: 'AC', dataIndex: 'maxAcW', render: kw }, { title: 'DC', dataIndex: 'maxDcW', render: kw }]} />;
}
const show = (s: any) => (s.key.endsWith('_paise') ? `₹${(Number(s.value) / 100).toLocaleString('en-IN')}` : s.key.endsWith('_minutes') ? `${s.value} minutes` : String(s.value));
export const Settings = () => <Page title="Settings"><Whole rowKey="key" path="/super-admin/settings" empty="No settings" columns={[{ title: 'Setting', dataIndex: 'description' }, { title: 'Value', align: 'right', render: (_, s) => show(s) },
  { title: '', fixed: 'right', render: (_, s) => { const paise = s.key.endsWith('_paise'); return <FormButton label="Change" title={s.description} done="Setting changed" method="PUT" path={`/super-admin/settings/${s.key}`} initial={{ value: paise ? Number(s.value) / 100 : Number(s.value) }} convert={(v) => ({ value: Math.round(v.value * (paise ? 100 : 1)) })}><Form.Item name="value" label={paise ? 'Rupees' : 'Minutes'} rules={need('Enter a value')}><InputNumber min={0} /></Form.Item></FormButton>; } }]} /></Page>;
export const AuditLog = () => <Page title="Audit log"><List path="/super-admin/audit-logs" empty="Nothing recorded yet" columns={[{ title: 'Time', dataIndex: 'createdAt', render: when }, { title: 'Who', dataIndex: 'actor' }, { title: 'What', dataIndex: 'action', render: (v) => words(v.replace('.', ' ')) }, { title: 'Details', dataIndex: 'data', render: (v) => <code style={{ wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>{JSON.stringify(v)}</code>, width: 480 }]} /></Page>;
