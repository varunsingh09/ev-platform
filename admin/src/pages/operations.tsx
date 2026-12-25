import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Descriptions, Drawer, Form, Input, InputNumber, Popconfirm, Popover, QRCode, Select, Skeleton, Space, Table, Timeline, Typography } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { APP_SCHEME, useDefaults } from '../config';
import { useCan } from '../me';
import { FormButton, kwh, List, Page, rupees, Status, useAction, when, words } from '../ui';

const need = (message: string) => [{ required: true, message }];
const CONNECTORS = ['CCS2', 'TYPE2', 'CHADEMO', 'GBT', 'BHARAT_AC001', 'BHARAT_DC001', 'LECCS'].map((value) => ({ value, label: value.replace('_', ' ') }));

const REASONS: Record<string, string> = { USER: 'Stopped in the app', OPERATOR: 'Stopped by staff', Local: 'Stopped at the charger', EVDisconnected: 'Cable was removed', PowerLoss: 'Power cut at the charger', AMOUNT_LIMIT: 'Amount limit reached', ENERGY_LIMIT: 'Energy limit reached', REVIEWED: 'Settled by staff' };

export function Sessions() {
  const can = useCan();
  const action = useAction();
  const [open, setOpen] = useState<any>(null);
  const events = useQuery({ queryKey: ['events', open?.id], enabled: !!open, queryFn: () => api<any[]>('GET', `/admin/sessions/${open.id}/events`), refetchInterval: 5000 });
  return <Page title="Live sessions">
    <List path="/admin/sessions" every={5000} empty="No charging sessions yet" onRow={setOpen} columns={[
      { title: 'State', dataIndex: 'state', render: (v) => <Status value={v} label={v === 'ACTIVE' ? 'Charging' : v === 'REVIEW' ? 'Needs review' : undefined} /> },
      { title: 'Station', render: (_, r) => `${r.station}, ${r.charger}, connector ${r.connector}` }, { title: 'Requested', dataIndex: 'requestedAt', render: when },
      { title: 'Energy', dataIndex: 'energyWh', align: 'right', render: kwh }, { title: 'Power', dataIndex: 'powerW', align: 'right', render: (v) => (v ? `${(v / 1000).toFixed(1)} kW` : '') },
      { title: 'Battery', dataIndex: 'socPercent', align: 'right', render: (v) => (v == null ? '' : `${v}%`) }, { title: 'Billed', dataIndex: 'totalPaise', align: 'right', render: rupees },
      { title: '', fixed: 'right', render: (_, r) => can('session.control') && <span onClick={(e) => e.stopPropagation()}>
        {r.state === 'ACTIVE' && <Popconfirm title="Stop charging for this customer?" okText="Stop charging" onConfirm={() => action.mutate({ method: 'POST', path: `/admin/sessions/${r.id}/stop`, body: {}, done: 'Stop sent to the charger' })}><Button size="small" danger>Stop charging</Button></Popconfirm>}
        {r.state === 'REVIEW' && <FormButton label="Settle" title="Settle this session" done="Session settled" path={`/admin/sessions/${r.id}/resolve`} convert={(v) => ({ energyWh: Math.round(v.kwh * 1000), reason: v.reason })}>
          <Alert type="info" style={{ marginBottom: 16 }} title={r.failureReason} />
          <Form.Item name="kwh" label="Energy to bill (kWh)" extra="0 closes the session without a charge" rules={need('Enter the energy')}><InputNumber min={0} max={500} step={0.1} style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="reason" label="Reason" rules={need('Explain your decision')}><Input.TextArea rows={2} /></Form.Item></FormButton>}
      </span> }]} />
    <Drawer open={!!open} onClose={() => setOpen(null)} title="Session" size={480}>{open && <>
      <Descriptions column={1} size="small" items={[{ key: 1, label: 'Session', children: <Typography.Text copyable>{open.id}</Typography.Text> }, { key: 2, label: 'Charger', children: open.chargePointId }, { key: 3, label: 'Price', children: `${rupees(open.ratePaisePerKwh)} per kWh + GST` }, { key: 4, label: 'Ended because', children: open.failureReason ?? (open.stopReason ? (REASONS[open.stopReason] ?? words(open.stopReason)) : 'Not ended') }]} />
      <h3>What happened</h3>
      {events.isError ? <Alert type="error" title={events.error.message} /> : <Timeline items={(events.data ?? []).map((e, i) => ({ key: i, content: <><strong>{words(e.type)}</strong><div>{when(e.createdAt)}</div>{Object.entries(e.data).map(([k, v]) => <div key={k} style={{ color: '#55636d' }}>{k.endsWith('Paise') ? `${words(k.replace('Paise', ''))}: ${rupees(Number(v))}` : k === 'meterWh' ? `Meter: ${kwh(Number(v))}` : k === 'chargerTime' ? `Charger clock: ${when(String(v))}` : `${words(k.replace(/([A-Z])/g, '_$1'))}: ${v}`}</div>)}</> }))} />}
    </>}</Drawer>
  </Page>;
}

export function Stations() {
  const navigate = useNavigate();
  const operators = useQuery({ queryKey: ['my-operators'], queryFn: () => api<any[]>('GET', '/admin/operators') });
  return <Page title="Stations" actions={<FormButton primary label="Add station" title="Add station" done="Station added" path="/admin/stations" onDone={(s) => navigate(`/stations/${s.id}`)}>
    <Form.Item name="operatorId" label="Operator" rules={need('Choose an operator')}><Select options={operators.data?.map((o) => ({ value: o.id, label: o.legalName }))} notFoundContent="No operator assigned to you yet" /></Form.Item>
    <Form.Item name="name" label="Name" rules={need('Enter a name')}><Input maxLength={200} /></Form.Item>
    <Form.Item name="address" label="Address" rules={need('Enter the address')}><Input maxLength={500} /></Form.Item>
    <Space align="start"><Form.Item name="city" label="City" rules={need('Enter the city')}><Input /></Form.Item><Form.Item name="pincode" label="PIN code" rules={[{ required: true, pattern: /^[1-9]\d{5}$/, message: 'Six digits' }]}><Input inputMode="numeric" /></Form.Item></Space>
    <Space align="start"><Form.Item name="latitude" label="Latitude" rules={need('Enter the latitude')}><InputNumber min={6} max={38} step={0.0001} style={{ width: 160 }} /></Form.Item><Form.Item name="longitude" label="Longitude" rules={need('Enter the longitude')}><InputNumber min={68} max={98} step={0.0001} style={{ width: 160 }} /></Form.Item></Space>
    <Form.Item name="amenities" label="Amenities"><Select mode="multiple" options={['parking', 'washroom', 'cafe', 'restaurant', 'wifi', 'shop'].map((value) => ({ value, label: words(value) }))} /></Form.Item>
  </FormButton>}>
    <List path="/admin/stations" empty="No stations yet. Add the first one." onRow={(s) => navigate(`/stations/${s.id}`)} columns={[
      { title: 'Name', dataIndex: 'name' }, { title: 'City', dataIndex: 'city' }, { title: 'PIN code', dataIndex: 'pincode' }, { title: 'Operator', dataIndex: 'operator' },
      { title: 'Chargers online', render: (_, s) => `${(s.chargers ?? []).filter((c: any) => c.online).length} of ${(s.chargers ?? []).length}` }, { title: 'Shown to customers', dataIndex: 'active', render: (v) => <Status value={v ? 'ACTIVE' : 'HIDDEN'} label={v ? 'Yes' : 'No'} /> }]} />
  </Page>;
}

const KeyNote = ({ chargePointId, authKey }: { chargePointId: string; authKey: string }) => <>
  <p>Enter these in the charger. <strong>The key is shown only now.</strong></p>
  <Descriptions column={1} size="small" bordered items={[{ key: 1, label: 'Server address', children: <Typography.Text copyable>{`ws://${location.hostname}:3001/ocpp`}</Typography.Text> }, { key: 2, label: 'Charge point ID', children: <Typography.Text copyable>{chargePointId}</Typography.Text> }, { key: 3, label: 'Key', children: <Typography.Text copyable style={{ wordBreak: 'break-all' }}>{authKey}</Typography.Text> }]} />
  <p>In production use the wss:// address of your load balancer.</p></>;

const clock = (m: number) => `${Math.floor(m / 60) % 12 || 12}${m % 60 ? `:${String(m % 60).padStart(2, '0')}` : ''} ${m < 720 ? 'am' : 'pm'}`;
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => ({ value: i * 30, label: clock(i * 30) }));

export function Station() {
  const { id } = useParams();
  const { modal } = App.useApp();
  const action = useAction();
  const can = useCan();
  const gst = (useDefaults().data?.defaultGstBps ?? 1800) / 100;
  const q = useQuery({ queryKey: ['station', id], queryFn: () => api('GET', `/admin/stations/${id}`), refetchInterval: 10_000 });
  if (q.isError) return <Alert type="error" title={q.error.message} action={<Link to="/stations">All stations</Link>} />;
  if (!q.data) return <Skeleton active />;
  const s = q.data;
  const showKey = (k: any) => modal.success({ title: 'Connect the charger', width: 560, content: <KeyNote {...k} />, okText: 'I have saved the key' });
  return <Page title={s.name} actions={<>
    {can('charger.control') && s.chargers.length > 0 && <FormButton danger label="Emergency stop" title={`Emergency stop at ${s.name}`} done="Emergency stop carried out" path={`/admin/stations/${id}/emergency-stop`} onDone={(r) => modal[r.notStopped ? 'warning' : 'info']({ title: `${r.stopped} ${r.stopped === 1 ? 'session' : 'sessions'} stopped`, content: r.notStopped ? `${r.notStopped} could not be stopped because the charger did not answer. Switch it off on site.` : 'All chargers here are in maintenance. Put each one back in service when it is safe.' })}>
      <p>Stops every session at this station and puts all its chargers in maintenance. In danger, use the switch on site first.</p>
      <Form.Item name="reason" label="Reason" rules={need('Enter the reason')}><Input maxLength={300} /></Form.Item></FormButton>}
    <FormButton label="Edit station" confirm="Save changes" title="Edit station" done="Station changed" method="PATCH" path={`/admin/stations/${id}`} initial={{ name: s.name, openingHours: s.openingHours, amenities: s.amenities }}>
      <Form.Item name="name" label="Name" rules={need('Enter a name')}><Input /></Form.Item><Form.Item name="openingHours" label="Opening hours" extra="24x7, or for example 06:00-23:00" rules={need('Enter the opening hours')}><Input /></Form.Item>
      <Form.Item name="amenities" label="Amenities"><Select mode="multiple" options={['parking', 'washroom', 'cafe', 'restaurant', 'wifi', 'shop'].map((value) => ({ value, label: words(value) }))} /></Form.Item></FormButton>
    <Popconfirm title={s.active ? 'Customers will no longer see this station.' : 'Customers will see this station again.'} okText={s.active ? 'Hide station' : 'Show station'} onConfirm={() => action.mutate({ method: 'PATCH', path: `/admin/stations/${id}`, body: { active: !s.active }, done: s.active ? 'Station hidden' : 'Station shown' })}><Button>{s.active ? 'Hide station' : 'Show station'}</Button></Popconfirm>
    <FormButton label="Set price" title="Set price" done="Price set" path={`/admin/stations/${id}/prices`} initial={{ current: '', gst, fee: 0 }} convert={(v) => ({ fromMinute: v.from, toMinute: v.to, current: v.current || undefined, ratePaisePerKwh: Math.round(v.rate * 100), sessionFeePaise: Math.round(v.fee * 100), gstBps: Math.round(v.gst * 100) })}>
      <p>Applies to new sessions at once. Running sessions keep their price.</p>
      <Form.Item name="current" label="For"><Select options={[{ value: '', label: 'All connectors' }, { value: 'DC', label: 'DC connectors' }, { value: 'AC', label: 'AC connectors' }]} /></Form.Item>
      <Form.Item name="rate" label="Price per kWh, before GST (₹)" rules={need('Enter a price')}><InputNumber min={0} max={1000} step={0.5} style={{ width: '100%' }} /></Form.Item>
      <Form.Item name="fee" label="Fee per session, before GST (₹)"><InputNumber min={0} max={1000} style={{ width: '100%' }} /></Form.Item>
      <Space align="start"><Form.Item name="from" label="Only from" dependencies={['to']} rules={[({ getFieldValue }) => ({ validator: async (_, v) => { if ((v === undefined) !== (getFieldValue('to') === undefined)) throw new Error('Choose both times, or none'); if (v !== undefined && v === getFieldValue('to')) throw new Error('Choose two different times'); } })]}><Select allowClear showSearch={{ optionFilterProp: "label" }} placeholder="all day" options={HALF_HOURS} style={{ width: 150 }} /></Form.Item><Form.Item name="to" label="until"><Select allowClear showSearch={{ optionFilterProp: "label" }} placeholder="all day" options={HALF_HOURS} style={{ width: 150 }} /></Form.Item></Space>
      <Form.Item name="gst" label="GST (%)" extra="Not charged if the operator has no GSTIN"><InputNumber min={0} max={28} style={{ width: '100%' }} /></Form.Item></FormButton>
    <FormButton primary label="Add charger" title="Add charger" done="Charger added" path={`/admin/stations/${id}/chargers`} onDone={showKey}>
      <Form.Item name="label" label="Name for customers" rules={need('Enter a name')}><Input placeholder="Charger 1" /></Form.Item>
      <Form.Item name="chargePointId" label="Charge point ID" extra="Letters, digits, - and _. The charger connects with it, and it is part of the QR code." rules={[{ required: true, pattern: /^[A-Za-z0-9_-]{3,48}$/, message: '3 to 48 letters, digits, - or _' }]}><Input placeholder="VS-BLR-001" /></Form.Item></FormButton></>}>
    <section className="panel"><Descriptions column={{ xs: 1, md: 2 }} items={[{ key: 1, label: 'Address', children: `${s.address}, ${s.city} ${s.pincode}` }, { key: 2, label: 'Operator', children: s.operator }, { key: 3, label: 'Open', children: s.openingHours }, { key: 4, label: 'Amenities', children: s.amenities.map(words).join(', ') || 'None entered' }]} /></section>
    {s.prices.length === 0 && <Alert type="warning" showIcon style={{ marginBottom: 20 }} title="Nobody can charge here until you set a price." />}
    {s.chargers.length === 0 && <section className="panel">No chargers yet. Add the first one, then its connectors.</section>}
    {s.chargers.map((c: any) => <section className="panel" key={c.id}>
      <header className="page-head"><h3 style={{ margin: 0 }}>{c.label} <Status value={c.online ? 'ONLINE' : 'OFFLINE'} />{c.maintenance && <Status value="MAINTENANCE" />}</h3><Space wrap>
        <Button onClick={() => action.mutate({ method: 'PATCH', path: `/admin/chargers/${c.id}`, body: { maintenance: !c.maintenance }, done: c.maintenance ? 'Back in service' : 'In maintenance' })}>{c.maintenance ? 'Back in service' : 'Start maintenance'}</Button>
        {can('charger.control') && <Popconfirm title="Restart this charger? It is offline for a minute or two." okText="Restart" onConfirm={() => action.mutate({ method: 'POST', path: `/admin/chargers/${c.id}/restart`, body: {}, done: 'The charger is restarting' })}><Button disabled={!c.online}>Restart</Button></Popconfirm>}
        <Popconfirm title="The current key stops working at the charger's next connection." okText="Create new key" onConfirm={async () => showKey((await action.mutateAsync({ method: 'POST', path: `/admin/chargers/${c.id}/key`, body: {} })).result)}><Button>New key</Button></Popconfirm>
        <FormButton label="Add connector" title="Add connector" done="Connector added" path={`/admin/chargers/${c.id}/connectors`} initial={{ number: c.connectors.length + 1, type: 'CCS2', current: 'DC' }} convert={(v) => ({ ...v, kw: undefined, maxPowerW: Math.round(v.kw * 1000) })}>
          <Form.Item name="number" label="Number on the charger" rules={need('Enter the number')}><InputNumber min={1} max={20} /></Form.Item><Form.Item name="type" label="Type"><Select options={CONNECTORS} /></Form.Item>
          <Form.Item name="current" label="Current"><Select options={['DC', 'AC'].map((value) => ({ value }))} /></Form.Item><Form.Item name="kw" label="Highest power (kW)" rules={need('Enter the power')}><InputNumber min={1} max={1000} /></Form.Item></FormButton></Space></header>
      <p>ID {c.chargePointId}{c.vendor && `, ${c.vendor} ${c.model}`}. {c.lastSeenAt ? `Last contact ${when(c.lastSeenAt)}.` : 'Has never connected.'}</p>
      <Table rowKey="id" size="small" pagination={false} dataSource={c.connectors as any[]} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No connectors yet' }} columns={[{ title: 'Connector', dataIndex: 'number' }, { title: 'Type', render: (_, k) => `${k.type.replace('_', ' ')} ${k.current}` }, { title: 'Power', dataIndex: 'maxPowerW', render: (v) => `${v / 1000} kW` }, { title: 'Status', dataIndex: 'status', render: (v) => <Status value={v} /> },
        { title: 'QR code', render: (_, k) => <Popover trigger="click" title={`${c.label}, connector ${k.number}`} content={<QRCode value={`${APP_SCHEME}://connector/${c.chargePointId}/${k.number}`} errorLevel="H" size={220} bordered={false} />}><Button size="small">Show QR code</Button></Popover> },
        { title: '', render: (_, k) => <Space>{can('charger.control') && <Popconfirm title="Release the cable of this connector?" okText="Unlock" onConfirm={() => action.mutate({ method: 'POST', path: `/admin/connectors/${k.id}/unlock`, body: {}, done: 'Cable unlocked' })}><Button size="small" disabled={!c.online}>Unlock cable</Button></Popconfirm>}
          <Button size="small" onClick={() => action.mutate({ method: 'PATCH', path: `/admin/connectors/${k.id}`, body: { outOfService: !k.outOfService }, done: k.outOfService ? 'Connector back in service' : 'Connector out of service' })}>{k.outOfService ? 'Back in service' : 'Take out of service'}</Button></Space> }]} /></section>)}
    {s.prices.length > 0 && <section className="panel"><h3>Prices</h3><Table rowKey="id" size="small" pagination={{ pageSize: 5, hideOnSinglePage: true }} dataSource={s.prices as any[]} scroll={{ x: 'max-content' }} rowClassName={(p) => (p.endedAt ? 'ended' : '')} columns={[{ title: 'Since', dataIndex: 'effectiveFrom', render: when }, { title: 'Hours', render: (_, p) => (p.fromMinute === null ? 'All day' : `${clock(p.fromMinute)} to ${clock(p.toMinute)}`) }, { title: 'For', dataIndex: 'current', render: (v) => v ?? 'All connectors' }, { title: 'Per kWh', dataIndex: 'ratePaisePerKwh', render: rupees }, { title: 'Per session', dataIndex: 'sessionFeePaise', render: rupees }, { title: 'GST', dataIndex: 'gstBps', render: (v) => `${v / 100}%` },
      { title: '', render: (_, p) => (p.endedAt ? 'Ended' : p.fromMinute !== null && <Popconfirm title="New sessions in these hours pay the normal price again." okText="End price" onConfirm={() => action.mutate({ method: 'DELETE', path: `/admin/prices/${p.id}`, done: 'Price ended' })}><Button size="small">End price</Button></Popconfirm>) }]} /></section>}
  </Page>;
}

export function Chargers() {
  const navigate = useNavigate();
  return <Page title="Chargers"><List path="/admin/chargers" every={10_000} empty="No chargers yet. Add them on a station's page." onRow={(c) => navigate(`/stations/${c.stationId}`)} columns={[
    { title: 'Connection', render: (_, c) => (!c.active ? <Status value="INACTIVE" /> : c.maintenance ? <Status value="MAINTENANCE" /> : <Status value={c.online ? 'ONLINE' : 'OFFLINE'} />) }, { title: 'Charger', render: (_, c) => `${c.label} (${c.chargePointId})` }, { title: 'Station', render: (_, c) => `${c.station}, ${c.city}` },
    { title: 'Connectors', dataIndex: 'connectorStatus', render: (v: string[]) => v.map((x, i) => <Status key={i} value={x} />) }, { title: 'Last contact', dataIndex: 'lastSeenAt', render: (v) => when(v) || 'Never' }]} /></Page>;
}
export function Bookings() { const can = useCan(); return <Page title="Bookings"><List path="/admin/bookings" empty="No bookings yet" columns={[
  { title: 'Status', dataIndex: 'status', render: (v) => <Status value={v} /> }, { title: 'From', dataIndex: 'startsAt', render: when }, { title: 'To', dataIndex: 'endsAt', render: when }, { title: 'Station', render: (_, b) => `${b.station}, ${b.charger}, connector ${b.connector}` }, { title: 'Customer', dataIndex: 'phone' },
  { title: '', fixed: 'right', render: (_, b) => can('session.control') && b.status === 'CONFIRMED' && <FormButton small danger label="Cancel booking" title={`Cancel the booking of ${b.phone}`} done="Booking cancelled" path={`/admin/bookings/${b.id}/cancel`}><Form.Item name="reason" label="Reason" extra="The customer sees this text" rules={need('Enter the reason')}><Input maxLength={300} /></Form.Item></FormButton> }]} /></Page>; }
