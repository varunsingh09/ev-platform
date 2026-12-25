import { useMutation, useQuery } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { api, ApiError, logOut, queryClient } from '../api';
import { Cancelled, pay } from '../checkout';
import { confirm } from '../confirm';
import { kwh, rupees, when, words } from '../format';
import { openInvoice } from '../invoice';
import { useVehicles, useWallet, useLimits } from '../queries';
import type { Props, Routes } from '../routes';
import { c } from '../theme';
import { Button, Chips, Field, Item, Loaded, Notice, Panel, Row, Screen, T } from '../ui';

const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => api<{ phone: string; fullName: string | null; email: string | null; gstin: string | null }>('GET', '/users/me') });
const Group = ({ children }: { children: React.ReactNode }) => <View style={{ borderRadius: 8, overflow: 'hidden' }}>{children}</View>;
const ENTRY: Record<string, string> = { TOPUP: 'Money added', CHARGE: 'Charging', REFUND: 'Refund', PROMO: 'Promotional credit', ADJUSTMENT: 'Correction' };

export function Wallet() {
  const nav = useNavigation<NativeStackNavigationProp<Routes>>();
  const wallet = useWallet();
  const list = useQuery({ queryKey: ['wallet', 'transactions'], queryFn: () => api<any[]>('GET', '/wallet/transactions?limit=50') });
  return <Screen top onRefresh={() => Promise.all([wallet.refetch(), list.refetch()])}>
    <T size="big" bold accessibilityRole="header">Wallet</T>
    <Loaded q={wallet}>{(w) => <Panel><T color={c.soft}>Available</T><T size="big" bold>{rupees(w.availablePaise)}</T>{w.heldPaise > 0 && <T size="small" color={c.soft}>{`${rupees(w.heldPaise)} is reserved for charging now`}</T>}<Button label="Add money" onPress={() => nav.navigate('AddMoney')} /></Panel>}</Loaded>
    <Promo />
    <Loaded q={list}>{(rows) => (rows.length ? <Group>{rows.map((t) => <Item key={t.id} title={ENTRY[t.type]} detail={when(t.createdAt)} right={`${t.amountPaise > 0 ? '+' : ''}${rupees(t.amountPaise)}`} onPress={t.type === 'CHARGE' ? () => nav.navigate('Session', { id: t.referenceId }) : undefined} />)}</Group> : <T color={c.soft}>Nothing here yet. Add money to start charging.</T>)}</Loaded>
  </Screen>;
}
function Promo() {
  const [open, setOpen] = useState(false); const [code, setCode] = useState('');
  const use = useMutation({ mutationFn: () => api<{ amountPaise: number }>('POST', '/wallet/promo', { code }), onSuccess: () => { setOpen(false); setCode(''); return queryClient.invalidateQueries({ queryKey: ['wallet'] }); } });
  if (!open) return <>{use.data && <Notice>{rupees(use.data.amountPaise)} was added to your wallet.</Notice>}<Button kind="quiet" label="Use a promo code" onPress={() => { use.reset(); setOpen(true); }} /></>;
  return <Panel><Field label="Promo code" value={code} onChangeText={(t) => setCode(t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20))} autoCapitalize="characters" autoCorrect={false} error={use.error?.message} /><Button label="Use code" busy={use.isPending} disabled={code.length < 5} onPress={() => use.mutate()} /></Panel>;
}
type Sum = { sessions: number; energyWh: number; totalPaise: number; km: number };
export function Insights() {
  const q = useQuery({ queryKey: ['insights'], queryFn: () => api<{ kmPerKwh: number; months: (Sum & { month: string })[]; vehicles: (Sum & { id: string; model: string; registrationNumber: string })[] }>('GET', '/users/me/insights') });
  return <Screen onRefresh={() => q.refetch()}><Loaded q={q}>{(d) => {
    if (!d.vehicles.length && !d.months.some((m) => m.sessions)) return <T color={c.soft}>After your first charging session, this page shows your energy, costs and distance.</T>;
    const top = Math.max(...d.months.map((m) => m.totalPaise), 1); const name = (m: string) => ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m.slice(5)) - 1];
    return <>
      <T size="title" bold accessibilityRole="header">Cost per month</T>
      <Panel>{d.months.map((m) => <View key={m.month} accessible accessibilityLabel={`${name(m.month)}: ${rupees(m.totalPaise)}, ${kwh(m.energyWh, 0)} kilowatt hours`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}><T size="small" style={{ width: 34 }}>{name(m.month)}</T><View style={{ flex: 1 }}><View style={{ height: 18, width: `${(m.totalPaise / top) * 100}%`, backgroundColor: c.green, borderRadius: 2 }} /></View><View style={{ width: 104, alignItems: 'flex-end' }}><T size="small" semibold>{rupees(m.totalPaise)}</T></View></View>)}</Panel>
      <T size="title" bold accessibilityRole="header">Per vehicle, last 6 months</T>
      {d.vehicles.map((v) => <Panel key={v.id}><View><T semibold>{v.model}</T><T size="small" color={c.soft}>{v.registrationNumber}</T></View><Row label="Charged" value={`${v.sessions} ${v.sessions === 1 ? 'time' : 'times'}, ${kwh(v.energyWh, 1)} kWh`} /><Row label="Paid" value={rupees(v.totalPaise)} /><Row label="Distance" value={`about ${v.km} km`} />{v.km > 0 && <Row strong label="Cost per km" value={`about ${rupees(Math.round(v.totalPaise / v.km))}`} />}</Panel>)}
      <T size="small" color={c.soft}>{`Only charging with this app is counted. Distance is an estimate with ${d.kmPerKwh} km per kWh.`}</T></>; }}</Loaded></Screen>;
}
export function AddMoney({ navigation }: Props<'AddMoney'>) {
  const { topupMinPaise, topupMaxPaise, topupsPaused, notice } = useLimits();
  const [text, setText] = useState('500');
  const [gateway, setGateway] = useState<string | null>(null);
  const me = useMe();
  const gateways = useQuery({ queryKey: ['gateways'], queryFn: () => api<string[]>('GET', '/payments/gateways') });
  const chosen = gateway ?? gateways.data?.[0] ?? null;
  const amount = Number(text);
  const key = useRef(randomUUID());
  const add = useMutation({
    mutationFn: async () => {
      const p = await api('POST', '/payments/topups', { amountPaise: amount * 100, gateway: chosen }, { 'idempotency-key': key.current });
      key.current = randomUUID();
      if (!p.checkout) throw new Error('This payment was already started. Try again.');
      const paid = await pay(p.checkout, me.data?.phone ?? '');
      const done = await api('POST', `/payments/${p.id}/verify`, paid).catch((e) => { throw e instanceof ApiError && e.status === 0 ? new Cancelled('Your payment went through, but the connection was lost. The money will appear in your wallet shortly.') : e; });
      if (done.status !== 'PAID') throw new Cancelled(done.failureReason ?? 'Your bank has not confirmed the payment yet. The money is added as soon as it does.');
    },
    onSuccess: () => navigation.goBack(),
    onError: (e) => { if (e instanceof ApiError && e.status !== 0) key.current = randomUUID(); },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['wallet'] }),
  });
  const valid = Number.isInteger(amount) && amount * 100 >= topupMinPaise && amount * 100 <= topupMaxPaise;
  return <Screen footer={<>{add.isError && <Notice tone="bad">{add.error.message}</Notice>}<Button label={valid ? `Add ${rupees(amount * 100)}` : 'Add money'} disabled={!valid || !chosen || !!topupsPaused} busy={add.isPending} onPress={() => add.mutate()} /></>}>
    {topupsPaused && <Notice tone="bad">{notice ?? 'Adding money is paused at the moment. Please try again later.'}</Notice>}
    <Field label="Amount in rupees" value={text} onChangeText={(t) => { setText(t.replace(/\D/g, '')); key.current = randomUUID(); }} keyboardType="number-pad" maxLength={7} error={text && !valid ? `Enter ${rupees(topupMinPaise)} to ${rupees(topupMaxPaise)}` : undefined} />
    <Chips value={text} onChange={(t) => { setText(t); key.current = randomUUID(); }} options={['200', '500', '1000', '2000'].map((value) => ({ value, label: rupees(Number(value) * 100) }))} />
    <Loaded q={gateways}>{(g) => (g.length === 0 ? <Notice tone="bad">Payments are not available right now.</Notice> : <><T semibold>Pay with</T><Chips value={chosen} onChange={setGateway} options={g.map((value) => ({ value: value as string | null, label: value === 'MOCK' ? 'Test payment (development)' : words(value) }))} /></>)}</Loaded>
    <T size="small" color={c.soft}>UPI, cards, net banking and wallets, on the payment provider's own secure page.</T>
  </Screen>;
}

export function Account() {
  const nav = useNavigation<NativeStackNavigationProp<Routes>>();
  const me = useMe();
  const unread = useQuery({ queryKey: ['notifications'], queryFn: () => api<any[]>('GET', '/notifications?limit=50') }).data?.filter((n) => !n.readAt).length ?? 0;
  const saved = useQuery({ queryKey: ['favourites'], queryFn: () => api<any[]>('GET', '/users/me/favourites') });
  return <Screen top>
    <Loaded q={me}>{(m) => <View><T size="big" bold accessibilityRole="header">{m.fullName ?? 'Your account'}</T><T color={c.soft}>{m.phone}</T></View>}</Loaded>
    <Group><Item title="Profile and GSTIN" onPress={() => nav.navigate('Profile')} /><Item title="Vehicles" onPress={() => nav.navigate('Vehicles')} /><Item title="Energy and costs" onPress={() => nav.navigate('Insights')} /><Item title="Invoices" onPress={() => nav.navigate('Invoices')} /><Item title="Notifications" right={unread ? `${unread} new` : undefined} onPress={() => nav.navigate('Notifications')} /><Item title="Help and support" onPress={() => nav.navigate('Support')} /></Group>
    <T size="title" bold accessibilityRole="header">Saved stations</T>
    <Loaded q={saved}>{(list) => (list.length ? <Group>{list.map((s) => <Item key={s.id} title={s.name} detail={s.city} onPress={() => nav.navigate('Station', { id: s.id })} />)}</Group> : <T color={c.soft}>Save a station on its page to find it here.</T>)}</Loaded>
    <Button kind="quiet" label="Log out" onPress={() => confirm('Log out?', 'You need a new code to log in again.', 'Log out', () => { void logOut(); })} />
  </Screen>;
}
export function Profile({ navigation }: Props<'Profile'>) {
  const me = useMe();
  const [v, setV] = useState({ fullName: '', email: '', gstin: '' });
  useEffect(() => { if (me.data) setV({ fullName: me.data.fullName ?? '', email: me.data.email ?? '', gstin: me.data.gstin ?? '' }); }, [me.data]);
  const save = useMutation({ mutationFn: () => api('PATCH', '/users/me', Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim()]).filter(([, x]) => x))), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['me'] }); navigation.goBack(); } });
  const gst = !v.gstin || /^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(v.gstin);
  return <Screen footer={<>{save.isError && <Notice tone="bad">{save.error.message}</Notice>}<Button label="Save changes" busy={save.isPending} disabled={!me.data || !gst} onPress={() => save.mutate()} /></>}>
    <Field label="Name" value={v.fullName} onChangeText={(fullName) => setV({ ...v, fullName })} autoComplete="name" maxLength={100} />
    <Field label="Email" value={v.email} onChangeText={(email) => setV({ ...v, email })} autoComplete="email" keyboardType="email-address" autoCapitalize="none" />
    <Field label="GSTIN (for business invoices)" value={v.gstin} onChangeText={(t) => setV({ ...v, gstin: t.toUpperCase() })} autoCapitalize="characters" maxLength={15} error={gst ? undefined : 'This is not a valid GSTIN'} hint="Printed on invoices from now on" />
  </Screen>;
}
export function Vehicles({ navigation }: Props<'Vehicles'>) {
  const q = useVehicles();
  const act = useMutation({ mutationFn: (a: [string, string]) => api(a[0], a[1]), onSettled: () => { queryClient.invalidateQueries({ queryKey: ['vehicles'] }); queryClient.invalidateQueries({ queryKey: ['stations'] }); } });
  return <Screen footer={<Button label="Add vehicle" onPress={() => navigation.navigate('AddVehicle')} />}>{act.isError && <Notice tone="bad">{act.error.message}</Notice>}
    <Loaded q={q}>{(list) => list.map((v) => <Panel key={v.id}><T semibold>{v.brand} {v.model}</T><T color={c.soft}>{v.registrationNumber}{v.isDefault ? ', used for searching' : ''}</T>{!v.isDefault && <Button kind="quiet" label="Use this vehicle" busy={act.isPending} onPress={() => act.mutate(['POST', `/vehicles/${v.id}/default`])} />}{list.length > 1 && !v.isDefault && <Button kind="danger" label="Remove" onPress={() => confirm('Remove this vehicle?', 'Its charging history stays.', 'Remove', () => act.mutate(['DELETE', `/vehicles/${v.id}`]))} />}</Panel>)}</Loaded></Screen>;
}
export function Notifications({ navigation }: Props<'Notifications'>) {
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => api<any[]>('GET', '/notifications?limit=50') });
  const loaded = !!q.data;
  useEffect(() => { if (loaded) return () => { api('POST', '/notifications/read', {}).then(() => queryClient.invalidateQueries({ queryKey: ['notifications'] }), () => undefined); }; }, [loaded]);
  return <Screen onRefresh={() => q.refetch()}><Loaded q={q}>{(list) => (list.length ? <Group>{list.map((n) => <Item key={n.id} title={n.readAt ? n.title : `${n.title} (new)`} detail={`${n.body}\n${when(n.createdAt)}`} onPress={n.data?.sessionId ? () => navigation.navigate('Session', { id: n.data.sessionId }) : undefined} />)}</Group> : <T color={c.soft}>No notifications yet.</T>)}</Loaded></Screen>;
}
export function Invoices() {
  const q = useQuery({ queryKey: ['invoices'], queryFn: () => api<any[]>('GET', '/invoices?limit=100') });
  const pdf = useMutation({ mutationFn: (i: any) => openInvoice(i.id, i.number) });
  return <Screen onRefresh={() => q.refetch()}>{pdf.isError && <Notice tone="bad">{pdf.error.message}</Notice>}<Loaded q={q}>{(list) => (list.length ? <Group>{list.map((i) => <Item key={i.id} title={i.number} detail={`${words(i.kind)}, ${when(i.issuedAt)}`} right={rupees(i.totalPaise)} onPress={() => pdf.mutate(i)} />)}</Group> : <T color={c.soft}>Your invoices appear here after charging.</T>)}</Loaded></Screen>;
}

export function Support({ navigation }: Props<'Support'>) {
  const q = useQuery({ queryKey: ['tickets'], queryFn: () => api<any[]>('GET', '/support/tickets') });
  const refunds = useQuery({ queryKey: ['refunds'], queryFn: () => api<any[]>('GET', '/refunds') });
  return <Screen footer={<Button label="Contact support" onPress={() => navigation.navigate('NewTicket')} />} onRefresh={() => q.refetch()}>
    <Loaded q={q}>{(list) => (list.length ? <Group>{list.map((t) => <Item key={t.id} title={t.subject} detail={when(t.createdAt)} right={words(t.status)} onPress={() => navigation.navigate('Ticket', { id: t.id, subject: t.subject })} />)}</Group> : <T color={c.soft}>You have not contacted support yet. For a problem with one session, open it under Activity and choose "Report a problem".</T>)}</Loaded>
    {!!refunds.data?.length && <><T size="title" bold accessibilityRole="header">Refunds</T><Group>{refunds.data.map((r) => <Item key={r.id} title={rupees(r.amountPaise)} detail={r.reason} right={words(r.status)} />)}</Group></>}
  </Screen>;
}
export function NewTicket({ route, navigation }: Props<'NewTicket'>) {
  const { sessionId, stationId, station } = route.params ?? {};
  const [category, setCategory] = useState(sessionId ? 'CHARGING' : stationId ? 'STATION' : 'OTHER'); const [subject, setSubject] = useState(''); const [message, setMessage] = useState('');
  const send = useMutation({ mutationFn: () => api('POST', '/support/tickets', { category, subject: subject.trim(), message: message.trim(), sessionId, stationId }), onSuccess: (t) => { queryClient.invalidateQueries({ queryKey: ['tickets'] }); navigation.replace('Ticket', { id: t.id, subject: t.subject }); } });
  return <Screen footer={<>{send.isError && <Notice tone="bad">{send.error.message}</Notice>}<Button label="Send" busy={send.isPending} disabled={!subject.trim() || !message.trim()} onPress={() => send.mutate()} /></>}>
    <T semibold>What is it about?</T><Chips value={category} onChange={setCategory} options={(stationId ? ['STATION'] : ['CHARGING', 'PAYMENT', 'ACCOUNT', 'OTHER']).map((value) => ({ value, label: value === 'STATION' ? station! : words(value) }))} />
    {stationId && <><T semibold>Common problems</T><Chips value={subject} onChange={setSubject} options={['Charger does not work', 'Blocked by a parked car', 'Cable or plug damaged', 'Wrong place on the map', 'Not clean or not safe'].map((v) => ({ value: v, label: v }))} /></>}
    <Field label="Subject" value={subject} onChangeText={setSubject} maxLength={150} /><Field label="What happened?" value={message} onChangeText={setMessage} multiline maxLength={4000} />{sessionId && <T size="small" color={c.soft}>The details of this charging session are attached.</T>}</Screen>;
}
export function Ticket({ route }: Props<'Ticket'>) {
  const { id } = route.params;
  const me = useQuery({ queryKey: ['ticket', id], queryFn: () => api<any[]>('GET', `/support/tickets/${id}/messages`), refetchInterval: 10_000 });
  const [body, setBody] = useState('');
  const send = useMutation({ mutationFn: () => api('POST', `/support/tickets/${id}/messages`, { body: body.trim() }), onSuccess: () => { setBody(''); return me.refetch(); } });
  return <Screen footer={<>{send.isError && <Notice tone="bad">{send.error.message}</Notice>}<Field label="Reply" value={body} onChangeText={setBody} maxLength={4000} /><Button label="Send" busy={send.isPending} disabled={!body.trim()} onPress={() => send.mutate()} /></>}>
    <Loaded q={me}>{(list) => list.map((m) => { const own = m.authorId === list[0].authorId; return <View key={m.id} style={{ backgroundColor: own ? c.white : c.pale, borderRadius: 8, padding: 14, marginLeft: own ? 32 : 0, marginRight: own ? 0 : 32 }}><T size="small" color={c.soft}>{own ? 'You' : 'Support'}, {when(m.createdAt)}</T><T>{m.body}</T></View>; })}</Loaded></Screen>;
}
export function Refund({ route, navigation }: Props<'Refund'>) {
  const { sessionId, paidPaise } = route.params;
  const [text, setText] = useState(String(paidPaise / 100)); const [reason, setReason] = useState('');
  const paise = Math.round(Number(text) * 100); const valid = paise >= 100 && paise <= paidPaise;
  const ask = useMutation({ mutationFn: () => api('POST', '/refunds', { sessionId, amountPaise: paise, reason: reason.trim() }).catch((e) => { throw e.status === 409 ? new Error('You already asked for a refund of this session. We will answer soon.') : e; }), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['refunds'] }); navigation.replace('Support'); } });
  return <Screen footer={<>{ask.isError && <Notice tone="bad">{ask.error.message}</Notice>}<Button label="Ask for refund" busy={ask.isPending} disabled={!valid || !reason.trim()} onPress={() => ask.mutate()} /></>}>
    <Panel><Row label="You paid" value={rupees(paidPaise)} /></Panel><Field label="Refund in rupees" value={text} onChangeText={(t) => setText(t.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" error={valid ? undefined : `Enter ₹1 to ${rupees(paidPaise)}`} /><Field label="Why?" value={reason} onChangeText={setReason} multiline maxLength={500} /><T size="small" color={c.soft}>The station decides. If approved, the money goes to your wallet.</T></Screen>;
}
