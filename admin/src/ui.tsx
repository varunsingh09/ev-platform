import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Form, Modal, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { ReactNode, useState, useRef } from 'react';
import { api } from './api';

export const rupees = (paise: number | null | undefined) => (paise == null ? '' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100));
export const kwh = (wh: number | null | undefined) => (wh == null ? '' : `${(wh / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} kWh`);
export const when = (t: string | null | undefined) => (t ? dayjs(t).format('D MMM YYYY, HH:mm') : '');
export const words = (code: string) => { const t = code.replaceAll('_', ' ').toLowerCase(); return t[0].toUpperCase() + t.slice(1); };

const COLORS: Record<string, string> = {
  AVAILABLE: 'green', COMPLETED: 'green', PAID: 'green', APPROVED: 'green', ACTIVE: 'green', RESOLVED: 'green', ONLINE: 'green', USED: 'green',
  CHARGING: 'blue', PREPARING: 'blue', STARTING: 'blue', STOPPING: 'blue', CONFIRMED: 'blue', IN_PROGRESS: 'blue',
  RESERVED: 'gold', OCCUPIED: 'gold', REVIEW: 'gold', REQUESTED: 'gold', OPEN: 'gold', CREATED: 'gold',
  FAULTED: 'red', FAILED: 'red', SUSPENDED: 'red', REJECTED: 'red', OFFLINE: 'red', URGENT: 'red', HIGH: 'red',
};
export const Status = ({ value, label }: { value: string; label?: string }) => <Tag color={COLORS[value] ?? 'default'}>{label ?? words(value)}</Tag>;

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return <><header className="page-head"><Typography.Title level={2}>{title}</Typography.Title><Space wrap>{actions}</Space></header>{children}</>;
}

const SIZE = 25;
/** A paged list from the API, with loading, empty and error states. */
export function List({ path, columns, empty, every, onRow, params = '' }: { path: string; columns: ColumnsType<any>; empty: string; every?: number; onRow?: (row: any) => void; params?: string }) {
  const [state, setState] = useState({ page: 0, params });
  const page = state.params === params ? state.page : 0;
  const go = (p: number) => setState({ page: p, params });
  const q = useQuery({ queryKey: [path, params, page], queryFn: () => api<any[]>('GET', `${path}?limit=${SIZE}&offset=${page * SIZE}${params}`), refetchInterval: every, placeholderData: (old) => old });
  if (q.isError && !q.data) return <Alert type="error" showIcon title={q.error.message} action={<Button onClick={() => q.refetch()}>Try again</Button>} />;
  return <>
    <Table rowKey="id" size="middle" columns={columns} dataSource={q.data} loading={q.isPending} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: q.isPending ? ' ' : empty }}
      onRow={onRow && ((r) => ({ onClick: () => onRow(r), tabIndex: 0, onKeyDown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onRow(r); }, className: 'clickable' }))} />
    {(page > 0 || q.data?.length === SIZE) && <Space className="pager"><Button disabled={page === 0} onClick={() => go(page - 1)}>Previous</Button><span>Page {page + 1}</span><Button disabled={q.data?.length !== SIZE} onClick={() => go(page + 1)}>Next</Button></Space>}
  </>;
}

/** Runs a change, says how it went, and reloads what is on screen. */
export function useAction() {
  const { message } = App.useApp();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (a: { method: string; path: string; body?: unknown; done?: string; key?: string }) => ({ result: await api(a.method, a.path, a.body, a.key), done: a.done }),
    onSuccess: ({ done }) => { if (done) message.success(done); return client.invalidateQueries(); },
    onError: (e: Error) => { message.error(e.message); },
  });
}

/** Button that opens a form and sends it. */
export function FormButton({ label, title, done, method = 'POST', path, children, initial, convert = (v) => v, primary, onDone, danger, small, once, confirm = label }: {
  confirm?: string;   small?: boolean; once?: boolean; label: string; title: string; done: string; method?: string; path: string; children: ReactNode; initial?: object; convert?: (v: any) => object; primary?: boolean; danger?: boolean; onDone?: (result: any) => void;
}) {
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const action = useAction();
  const key = useRef(''); // `once`: sending again after a lost answer must not act twice
  const submit = async (values: any) => {
    const { result } = await action.mutateAsync({ method, path, body: convert(values), done, key: once ? key.current : undefined });
    setOpen(false); onDone?.(result);
  };
  return <>
    <Button size={small ? 'small' : undefined} type={primary ? 'primary' : 'default'} danger={danger} onClick={() => { key.current = crypto.randomUUID(); form.resetFields(); setOpen(true); }}>{label}</Button>
    <Modal title={title} open={open} onCancel={() => setOpen(false)} okText={confirm} okButtonProps={{ danger }} onOk={form.submit} confirmLoading={action.isPending} forceRender>
      <Form form={form} layout="vertical" initialValues={initial} onFinish={(v) => submit(v).catch(() => undefined)} requiredMark="optional">{children}</Form>
    </Modal>
  </>;
}
