import '@fontsource/overpass/400.css';
import '@fontsource/overpass/600.css';
import '@fontsource/overpass/700.css';
import './styles.css';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { Alert, App, Button, ConfigProvider, Form, Input, Layout, Menu, Result, Spin } from 'antd';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiError, hasSession, login, logout, whenSessionEnds } from './api';
import { BRAND } from './config';
import { Me, MeContext } from './me';
import { Dashboard, Reports } from './pages/overview';
import { Invoices, Payments, Refunds, Wallets } from './pages/money';
import { Bookings, Chargers, Sessions, Station, Stations } from './pages/operations';
import { Tickets, Users } from './pages/people';
import { Admins, AuditLog, Control, Networks, Operators, PromoCodes, Settings, Vehicles } from './pages/platform';

const SECTIONS: { group: string; items: { path: string; label: string; can: string; page: () => React.JSX.Element }[] }[] = [
  { group: 'Overview', items: [
    { path: '/', label: 'Dashboard', can: 'revenue.view', page: Dashboard }, { path: '/reports', label: 'Reports', can: 'revenue.view', page: Reports }] },
  { group: 'Operations', items: [
    { path: '/sessions', label: 'Live sessions', can: 'session.view', page: Sessions }, { path: '/stations', label: 'Stations', can: 'station.manage', page: Stations },
    { path: '/chargers', label: 'Chargers', can: 'station.manage', page: Chargers }, { path: '/bookings', label: 'Bookings', can: 'session.view', page: Bookings }] },
  { group: 'Money', items: [
    { path: '/invoices', label: 'Invoices', can: 'revenue.view', page: Invoices }, { path: '/refunds', label: 'Refunds', can: 'refund.decide', page: Refunds },
    { path: '/payments', label: 'Payments', can: 'user.manage', page: Payments }, { path: '/wallets', label: 'Wallets', can: 'user.manage', page: Wallets },
    { path: '/promo-codes', label: 'Promo codes', can: 'promo.manage', page: PromoCodes }] },
  { group: 'People', items: [
    { path: '/users', label: 'Customers', can: 'user.view', page: Users }, { path: '/support', label: 'Support', can: 'ticket.manage', page: Tickets }] },
  { group: 'Platform', items: [
    { path: '/control', label: 'Control', can: 'platform.control', page: Control },
    { path: '/admins', label: 'Admins', can: 'admin.manage', page: Admins }, { path: '/operators', label: 'Operators', can: 'operator.manage', page: Operators },
    { path: '/networks', label: 'Networks', can: 'provider.manage', page: Networks }, { path: '/vehicles', label: 'Vehicles', can: 'vehicle_catalogue.manage', page: Vehicles },
    { path: '/settings', label: 'Settings', can: 'settings.manage', page: Settings }, { path: '/audit', label: 'Audit log', can: 'audit.view', page: AuditLog }] },
];

const Stone = () => <svg width="26" height="30" viewBox="0 0 26 30" aria-hidden><path d="M1 29V13a12 12 0 0 1 24 0v16z" fill="#fff" stroke="#1f2a33" strokeWidth="2" /><path d="M1 14v-1a12 12 0 0 1 24 0v1z" fill="#ffc20e" stroke="#1f2a33" strokeWidth="2" /></svg>;

function Login({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (v: { email: string; password: string }) => {
    setBusy(true); setError('');
    try { await login(v.email, v.password); onDone(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return <main className="login"><div className="stone"><div className="cap">{BRAND}</div><div className="body">
    <Form layout="vertical" onFinish={submit} requiredMark={false}>
      {error && <Form.Item><Alert type="error" title={error} /></Form.Item>}
      <Form.Item name="email" label="Email" rules={[{ required: true, message: 'Enter your email' }]}><Input autoComplete="username" autoFocus /></Form.Item>
      <Form.Item name="password" label="Password" rules={[{ required: true, message: 'Enter your password' }]}><Input.Password autoComplete="current-password" /></Form.Item>
      <Button type="primary" htmlType="submit" block loading={busy}>Log in</Button>
    </Form>
  </div></div></main>;
}

function Portal() {
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('GET', '/users/me'), staleTime: Infinity });
  const { pathname } = useLocation();
  const navigate = useNavigate();
  if (me.isPending) return <main className="login"><Spin size="large" /></main>;
  if (me.isError) return <Result status="warning" title={me.error.message} extra={<Button type="primary" onClick={() => me.refetch()}>Try again</Button>} />;
  const allowed = SECTIONS.map((s) => ({ ...s, items: s.items.filter((i) => me.data.permissions.includes(i.can)) })).filter((s) => s.items.length);
  if (!allowed.length) return <Result status="info" title="Nothing is open to you yet" subTitle="Ask the super admin for permissions." extra={<Button onClick={() => logout()}>Log out</Button>} />;
  const selected = '/' + (pathname.split('/')[1] ?? '');
  return <MeContext.Provider value={me.data}>
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Sider width={220} breakpoint="lg" collapsedWidth={0} theme="light" className="side">
        <div className="brand"><Stone />{BRAND}</div>
        <Menu mode="inline" selectedKeys={[selected]} onClick={(e) => navigate(e.key)} style={{ border: 0 }}
          items={allowed.map((s) => ({ type: 'group', key: s.group, label: s.group, children: s.items.map((i) => ({ key: i.path, label: i.label })) }))} />
        <div style={{ padding: 20 }}><div style={{ overflowWrap: 'anywhere', color: '#55636d' }}>{me.data.email}</div><Button type="link" style={{ padding: 0 }} onClick={() => logout()}>Log out</Button></div>
      </Layout.Sider>
      <Layout.Content style={{ padding: 'clamp(16px, 3vw, 32px)', minWidth: 0 }}>
        <Routes>
          {allowed.flatMap((s) => s.items).map((i) => <Route key={i.path} path={i.path} element={<i.page />} />)}
          {me.data.permissions.includes('station.manage') && <Route path="/stations/:id" element={<Station />} />}
          <Route path="*" element={<Navigate to={allowed[0]?.items[0]?.path ?? '/'} replace />} />
        </Routes>
      </Layout.Content>
    </Layout>
  </MeContext.Provider>;
}

const client = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500) } } });
function Root() {
  const [inside, setInside] = useState(hasSession());
  useEffect(() => whenSessionEnds(() => { client.clear(); setInside(false); }), []);
  return inside ? <Portal /> : <Login onDone={() => setInside(true)} />;
}
createRoot(document.getElementById('root')!).render(
  <StrictMode><QueryClientProvider client={client}>
    <ConfigProvider theme={{ token: { fontFamily: 'Overpass, sans-serif', colorPrimary: '#006b54', colorLink: '#006b54', colorText: '#1f2a33', colorBgLayout: '#edf0f1', borderRadius: 6, fontSize: 15 }, components: { Menu: { itemSelectedBg: '#e2f1ed', itemSelectedColor: '#00503f' } } }}>
      <App><BrowserRouter><Root /></BrowserRouter></App>
    </ConfigProvider>
  </QueryClientProvider></StrictMode>);
