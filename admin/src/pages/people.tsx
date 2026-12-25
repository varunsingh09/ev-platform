import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Drawer, Form, Input, Popconfirm, Select, Space } from 'antd';
import { useState } from 'react';
import { api } from '../api';
import { useCan } from '../me';
import { List, Page, Status, useAction, when, words } from '../ui';

export function Users() {
  const [search, setSearch] = useState('');
  const can = useCan();
  const action = useAction();
  return <Page title="Customers" actions={<Input.Search allowClear placeholder="Phone, email or name" onSearch={setSearch} style={{ width: 280 }} />}>
    <List path="/admin/users" params={search && `&q=${encodeURIComponent(search)}`} empty={search ? 'Nobody matches your search' : 'No customers yet'} columns={[
      { title: 'Phone', dataIndex: 'phone' }, { title: 'Name', dataIndex: 'fullName' }, { title: 'Email', dataIndex: 'email' }, { title: 'Joined', dataIndex: 'createdAt', render: when }, { title: 'Status', dataIndex: 'status', render: (v) => <Status value={v} /> },
      { title: '', fixed: 'right', render: (_, u) => { const stop = u.status === 'ACTIVE'; const label = stop ? 'Suspend' : 'Restore'; return can('user.manage') && <Popconfirm title={stop ? 'Suspend this customer? They are logged out everywhere at once.' : 'Let this customer log in again?'} okText={label} onConfirm={() => action.mutate({ method: 'PATCH', path: `/super-admin/users/${u.id}/status`, body: { status: stop ? 'SUSPENDED' : 'ACTIVE' }, done: stop ? 'Customer suspended' : 'Customer restored' })}><Button size="small" danger={stop}>{label}</Button></Popconfirm>; } },
      { title: '', fixed: 'right', render: (_, u) => can('user.manage') && <Popconfirm title="End all logins of this person? They can log in again with a new code." okText="Log out everywhere" onConfirm={() => action.mutate({ method: 'POST', path: `/super-admin/users/${u.id}/logout`, body: {}, done: 'Logged out everywhere' })}><Button size="small">Log out everywhere</Button></Popconfirm> }]} /></Page>;
}

const options = (codes: string[]) => codes.map((value) => ({ value, label: words(value) }));
export function Tickets() {
  const [open, setOpen] = useState<any>(null);
  const [form] = Form.useForm();
  const action = useAction();
  const messages = useQuery({ queryKey: ['messages', open?.id], enabled: !!open, refetchInterval: 10_000, queryFn: () => api<any[]>('GET', `/support/tickets/${open.id}/messages`) });
  const change = async (body: object) => { await action.mutateAsync({ method: 'PATCH', path: `/admin/tickets/${open.id}`, body, done: 'Ticket changed' }); setOpen({ ...open, ...body }); };
  const reply = async (v: { body: string; internal?: boolean }) => { await action.mutateAsync({ method: 'POST', path: `/support/tickets/${open.id}/messages`, body: { body: v.body, internal: !!v.internal }, done: v.internal ? 'Note added' : 'Reply sent' }); form.resetFields(); };
  return <Page title="Support"><List path="/admin/tickets" empty="No tickets. Customers open them in the app." onRow={setOpen} columns={[
    { title: 'Status', dataIndex: 'status', render: (v) => <Status value={v} /> }, { title: 'Priority', dataIndex: 'priority', render: (v) => <Status value={v} /> }, { title: 'About', dataIndex: 'category', render: words }, { title: 'Station', dataIndex: 'station', render: (v) => v ?? '' }, { title: 'Subject', dataIndex: 'subject' }, { title: 'Customer', dataIndex: 'phone' }, { title: 'Opened', dataIndex: 'createdAt', render: when }]} />
    <Drawer open={!!open} onClose={() => { setOpen(null); form.resetFields(); }} size={560} title={open?.subject}>{open && <>
      <Space style={{ marginBottom: 20 }}><Select aria-label="Status" value={open.status} style={{ width: 150 }} onChange={(status) => change({ status }).catch(() => undefined)} options={options(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'])} /><Select aria-label="Priority" value={open.priority} style={{ width: 130 }} onChange={(priority) => change({ priority }).catch(() => undefined)} options={options(['LOW', 'NORMAL', 'HIGH', 'URGENT'])} /></Space>
      {messages.isError && <Alert type="error" title={messages.error.message} />}
      {messages.data?.map((m) => <div key={m.id} className={`message ${m.internal ? 'internal' : m.authorId !== open.userId ? 'staff' : ''}`}><small>{m.internal ? 'Internal note' : m.authorId === open.userId ? open.phone : 'Support'}, {when(m.createdAt)}</small>{m.body}</div>)}
      <Form form={form} layout="vertical" onFinish={(v) => reply(v).catch(() => undefined)}><Form.Item name="body" label="Reply" rules={[{ required: true, message: 'Write a message' }]}><Input.TextArea rows={4} maxLength={4000} /></Form.Item><Form.Item name="internal" valuePropName="checked"><Checkbox>Internal note, hidden from the customer</Checkbox></Form.Item><Button type="primary" htmlType="submit" loading={action.isPending}>Send</Button></Form></>}</Drawer></Page>;
}
