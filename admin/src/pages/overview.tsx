import { useQuery } from '@tanstack/react-query';
import { Alert, Button, DatePicker, Empty, Segmented, Skeleton, Table } from 'antd';
import dayjs, { Dayjs } from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, saveFile } from '../api';
import { useCan } from '../me';
import { kwh, Page, rupees } from '../ui';

type Range = [Dayjs, Dayjs];
const last30 = (): Range => [dayjs().subtract(29, 'day').startOf('day'), dayjs().endOf('day')];
const query = (r: Range) => `from=${encodeURIComponent(r[0].toISOString())}&to=${encodeURIComponent(r[1].toISOString())}`;
const RangePicker = ({ value, onChange }: { value: Range; onChange: (r: Range) => void }) => (
  <DatePicker.RangePicker value={value} allowClear={false} onChange={(v) => v?.[0] && v[1] && onChange([v[0].startOf('day'), v[1].endOf('day')])}
    presets={[{ label: 'Today', value: [dayjs().startOf('day'), dayjs().endOf('day')] }, { label: 'Last 7 days', value: [dayjs().subtract(6, 'day').startOf('day'), dayjs().endOf('day')] }, { label: 'Last 30 days', value: last30() }, { label: 'This month', value: [dayjs().startOf('month'), dayjs().endOf('day')] }]} />
);
const Figure = ({ name, value }: { name: string; value: string | number }) => <div><dt>{name}</dt><dd>{typeof value === 'number' ? value.toLocaleString('en-IN') : value}</dd></div>;

export function Dashboard() {
  const [range, setRange] = useState(last30);
  const can = useCan();
  const q = useQuery({ queryKey: ['dashboard', query(range)], queryFn: () => api('GET', `/admin/dashboard?${query(range)}`), refetchInterval: 15_000, placeholderData: (old: any) => old });
  if (q.isError && !q.data) return <Alert type="error" title={q.error.message} action={<Button onClick={() => q.refetch()}>Try again</Button>} />;
  const d = q.data;
  if (!d) return <Skeleton active />;
  const days: any[] = [];
  for (let t = range[0]; t.isBefore(range[1]); t = t.add(1, 'day')) { const day = t.format('YYYY-MM-DD'); days.push({ day, revenue: (d.days.find((x: any) => x.day === day)?.revenuePaise ?? 0) / 100 }); }
  const attention = [
    d.chargersOffline > 0 && <Link key="o" to="/chargers">{d.chargersOffline} of {d.chargers} chargers offline</Link>,
    d.sessions.needingReview > 0 && <Link key="r" to="/sessions">{d.sessions.needingReview === 1 ? '1 session needs' : `${d.sessions.needingReview} sessions need`} a review</Link>,
    d.refundRequests > 0 && <Link key="f" to="/refunds">{d.refundRequests === 1 ? '1 refund request' : `${d.refundRequests} refund requests`} waiting</Link>,
  ].filter(Boolean);
  return <Page title="Dashboard" actions={<RangePicker value={range} onChange={setRange} />}>
    {attention.length > 0 && <Alert type="warning" showIcon style={{ marginBottom: 20 }} title={<span style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>{attention}</span>} />}
    <section className="panel"><h3>Right now</h3><dl className="figures">
      <Figure name="Charging" value={d.sessions.active} /><Figure name="Free connectors" value={`${d.connectorsAvailable} of ${d.connectors}`} /><Figure name="Chargers online" value={`${d.chargers - d.chargersOffline} of ${d.chargers}`} /><Figure name="Stations" value={d.stations} />
    </dl></section>
    <section className="panel"><h3>In this period</h3><dl className="figures">
      <Figure name="Revenue with GST" value={rupees(d.sessions.revenuePaise)} /><Figure name="Energy" value={kwh(d.sessions.energyWh)} /><Figure name="Completed sessions" value={d.sessions.completed} />
      {can('user.manage') && <Figure name="New customers" value={`${d.newCustomers} of ${d.customers}`} />}
    </dl></section>
    <section className="panel"><h3>Revenue per day</h3>
      {d.sessions.completed ? <ResponsiveContainer width="100%" height={260}><BarChart data={days} margin={{ left: 12, right: 24 }}>
        <CartesianGrid vertical={false} stroke="#e3e8ea" /><XAxis dataKey="day" tickFormatter={(t) => dayjs(t).format('D MMM')} tickLine={false} minTickGap={24} />
        <YAxis tickFormatter={(v) => `₹${Number(v).toLocaleString('en-IN')}`} tickLine={false} axisLine={false} width={72} />
        <Tooltip cursor={{ fill: '#edf0f1' }} formatter={(v) => [rupees(Number(v) * 100), 'Revenue']} labelFormatter={(t) => dayjs(String(t)).format('dddd, D MMMM YYYY')} />
        <Bar dataKey="revenue" fill="#006b54" radius={[3, 3, 0, 0]} maxBarSize={36} isAnimationActive={false} /></BarChart></ResponsiveContainer>
        : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No completed sessions in this period" />}
    </section>
  </Page>;
}

/** A leading =, +, - or @ would run as a formula in a spreadsheet, so it is defused. */
const csv = (rows: (string | number)[][]) => rows.map((r) => r.map((c) => { const t = typeof c === 'string' && /^[=+\-@\t]/.test(c) ? `'${c}` : String(c); return `"${t.replaceAll('"', '""')}"`; }).join(',')).join('\r\n');

export function Reports() {
  const [range, setRange] = useState(last30);
  const [by, setBy] = useState('station');
  const q = useQuery({ queryKey: ['report', by, query(range)], queryFn: () => api<any[]>('GET', `/admin/reports?by=${by}&${query(range)}`) });
  const sum = (k: string) => (q.data ?? []).reduce((n, r) => n + r[k], 0);
  const label = { station: 'Station', city: 'City', operator: 'Operator' }[by]!;
  const save = () => saveFile(new Blob(['\ufeff' + csv([[label, 'Sessions', 'Energy (kWh)', 'Charging hours', 'In use (%)', 'Revenue with GST (INR)', 'Commission (INR)'], ...q.data!.map((r) => [r.name, r.sessions, r.energyWh / 1000, r.chargingHours, r.usagePercent, r.revenuePaise / 100, r.commissionPaise / 100])])], { type: 'text/csv' }), `report-${by}-${range[0].format('YYYYMMDD')}-${range[1].format('YYYYMMDD')}.csv`);
  return <Page title="Reports" actions={<><Segmented value={by} onChange={setBy} options={[{ label: 'By station', value: 'station' }, { label: 'By city', value: 'city' }, { label: 'By operator', value: 'operator' }]} /><RangePicker value={range} onChange={setRange} /><Button onClick={save} disabled={!q.data?.length}>Download CSV</Button></>}>
    {q.isError ? <Alert type="error" title={q.error.message} /> : <Table rowKey="id" loading={q.isPending} dataSource={q.data} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No stations yet' }}
      columns={[{ title: label, dataIndex: 'name' }, { title: 'Sessions', dataIndex: 'sessions', align: 'right', sorter: (a, b) => a.sessions - b.sessions }, { title: 'Energy', dataIndex: 'energyWh', align: 'right', render: kwh, sorter: (a, b) => a.energyWh - b.energyWh },
        { title: 'Charging hours', dataIndex: 'chargingHours', align: 'right' }, { title: 'In use', dataIndex: 'usagePercent', align: 'right', render: (v) => (v === null ? '' : `${v}%`), sorter: (a, b) => (a.usagePercent ?? 0) - (b.usagePercent ?? 0) }, { title: 'Revenue with GST', dataIndex: 'revenuePaise', align: 'right', render: rupees, sorter: (a, b) => a.revenuePaise - b.revenuePaise }, { title: 'Commission', dataIndex: 'commissionPaise', align: 'right', render: rupees }]}
      summary={() => q.data && q.data.length > 1 && <Table.Summary.Row style={{ fontWeight: 700 }}><Table.Summary.Cell index={0}>Total</Table.Summary.Cell><Table.Summary.Cell index={1} align="right">{sum('sessions')}</Table.Summary.Cell><Table.Summary.Cell index={2} align="right">{kwh(sum('energyWh'))}</Table.Summary.Cell><Table.Summary.Cell index={3} align="right">{sum('chargingHours').toFixed(1)}</Table.Summary.Cell><Table.Summary.Cell index={4} /><Table.Summary.Cell index={5} align="right">{rupees(sum('revenuePaise'))}</Table.Summary.Cell><Table.Summary.Cell index={6} align="right">{rupees(sum('commissionPaise'))}</Table.Summary.Cell></Table.Summary.Row>} />}
  </Page>;
}
