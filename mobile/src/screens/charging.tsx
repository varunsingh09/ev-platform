import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useEffect, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { api, queryClient } from '../api';
import { confirm } from '../confirm';
import { day, kwh, rupees, time, when } from '../format';
import { openInvoice } from '../invoice';
import { useBookings, useSession, useSessions, useLimits } from '../queries';
import { Props, Routes, RUNNING, Session } from '../routes';
import { c } from '../theme';
import { Button, Chips, Field, Item, Loaded, Notice, Panel, Row, Screen, Stone, T } from '../ui';

const REASONS: Record<string, string> = { USER: 'You stopped it', OPERATOR: 'Stopped by the station', AMOUNT_LIMIT: 'Your amount was reached', ENERGY_LIMIT: 'Your energy limit was reached', EVDisconnected: 'The cable was removed', PowerLoss: 'Power cut at the charger', REVIEWED: 'Checked by support' };
const took = (from: string, to: number) => { const m = Math.max(0, Math.floor((to - new Date(from).getTime()) / 60_000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

export function SessionScreen({ route, navigation }: Props<'Session'>) {
  const q = useSession(route.params.id);
  useEffect(() => { if (q.data) navigation.setOptions({ title: { STARTING: 'Starting', ACTIVE: 'Charging', STOPPING: 'Stopping', COMPLETED: 'Charging completed', FAILED: 'Not started', REVIEW: 'Being checked' }[q.data.state] }); }, [q.data, navigation]);
  if (!q.data) return <Screen><Loaded q={q}>{() => null}</Loaded></Screen>;
  return RUNNING.includes(q.data.state) ? <Live s={q.data} stale={q.isError} /> : <Summary s={q.data} />;
}

function Live({ s, stale }: { s: Session; stale: boolean }) {
  const { width } = useWindowDimensions();
  const { startTimeoutSeconds } = useLimits();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t); }, []);
  const stop = useMutation({ mutationFn: () => api('POST', `/sessions/${s.id}/stop`, {}), onSettled: () => queryClient.invalidateQueries({ queryKey: ['session', s.id] }) });
  const progress = s.energyLimitWh ? s.energyWh / s.energyLimitWh : s.socPercent !== null ? s.socPercent / 100 : s.estimatedPaise / s.amountLimitPaise;
  const starting = s.state === 'STARTING';
  return <Screen footer={<>{stop.isError && <Notice tone="bad">{stop.error.message}</Notice>}<Button kind="danger" label={s.state === 'STOPPING' ? 'Stopping' : 'Stop charging'} busy={stop.isPending || s.state === 'STOPPING'} disabled={s.state !== 'ACTIVE'} onPress={() => confirm('Stop charging?', 'You pay for the energy used so far.', 'Stop charging', () => stop.mutate())} /></>}>
    <View style={{ alignItems: 'center', paddingTop: 12 }}><Stone width={Math.min(300, width - 64)} fill={starting ? 0 : progress} cap={<T size="title" bold>{starting ? 'Starting' : s.powerW ? `${(s.powerW / 1000).toFixed(1)} kW` : 'Charging'}</T>}>
      {starting ? <><T size="title" bold>Plug in the cable</T><T color={c.soft} style={{ textAlign: 'center', paddingHorizontal: 24 }}>Waiting for the charger. This can take up to {startTimeoutSeconds} seconds.</T></>
        : <><T size="huge" bold accessibilityLabel={`${kwh(s.energyWh)} kilowatt hours`}>{kwh(s.energyWh)}</T><T size="title">kWh</T><T size="title" bold style={{ marginTop: 12 }}>{rupees(s.estimatedPaise)}</T><T size="small" color={c.soft}>with GST</T></>}</Stone></View>
    {stale && <Notice>No connection. Charging continues at the station; the numbers update when you are back online.</Notice>}
    {!starting && <Panel>{s.socPercent !== null && <Row label="Battery" value={`${s.socPercent}%`} />}<Row label="Charging for" value={s.startedAt ? took(s.startedAt, now) : ''} /><Row label="Stops at" value={s.energyLimitWh ? `${kwh(s.energyLimitWh, 0)} kWh` : rupees(s.amountLimitPaise)} /><Row label="Station" value={s.station} /><Row label="Connector" value={`${s.charger}, connector ${s.connector}`} /></Panel>}
  </Screen>;
}

function Summary({ s }: { s: Session }) {
  const nav = useNavigation<NativeStackNavigationProp<Routes>>();
  const invoice = useQuery({ queryKey: ['invoice', s.invoiceId], enabled: !!s.invoiceId, queryFn: () => api('GET', `/invoices/${s.invoiceId}`) });
  const pdf = useMutation({ mutationFn: () => openInvoice(s.invoiceId!, invoice.data.number) });
  const [stars, setStars] = useState<number | null>(null); const [comment, setComment] = useState('');
  const review = useMutation({ mutationFn: () => api('PUT', `/stations/${s.stationId}/review`, { rating: stars, comment: comment.trim() || undefined }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['station', s.stationId] }) });
  if (s.state === 'FAILED') return <Screen><T size="big" bold>Charging did not start</T><T>{s.failureReason}</T><T>Nothing was charged. The reserved money is back in your wallet.</T><Button label="Try again" onPress={() => nav.replace('Station', { id: s.stationId })} /><Button kind="quiet" label="Get help" onPress={() => nav.navigate('NewTicket', { sessionId: s.id })} /></Screen>;
  if (s.state === 'REVIEW') return <Screen><T size="big" bold>We are checking this session</T><T>The charger reported something that does not add up, so nothing has been charged yet. Support will settle it, and you will see the result here.</T><Button kind="quiet" label="Get help" onPress={() => nav.navigate('NewTicket', { sessionId: s.id })} /></Screen>;
  const d = invoice.data;
  return <Screen>
    <View><T size="big" bold accessibilityRole="header">{kwh(s.energyWh)} kWh for {rupees(s.totalPaise ?? 0)}</T><T color={c.soft}>{s.station}, {when(s.endedAt!)}</T></View>
    <Panel>{s.startedAt && <Row label="Charging time" value={took(s.startedAt, new Date(s.endedAt!).getTime())} />}<Row label="Ended because" value={REASONS[s.stopReason ?? ''] ?? 'Stopped at the charger'} />
      {d && <><Row label="Before GST" value={rupees(d.taxablePaise)} /><Row label="GST" value={rupees(d.cgstPaise + d.sgstPaise + d.igstPaise)} /><Row strong label="Paid from wallet" value={rupees(d.totalPaise)} /><Row label="Invoice" value={d.number} /></>}</Panel>
    {pdf.isError && <Notice tone="bad">{pdf.error.message}</Notice>}
    {s.invoiceId && <Button label="Open invoice" busy={pdf.isPending} disabled={!d} onPress={() => pdf.mutate()} />}
    {review.isSuccess ? <Notice>Thank you. Your rating helps other drivers.</Notice> : <Panel><T semibold>How was this station?</T><Chips value={stars} onChange={setStars} options={[1, 2, 3, 4, 5].map((v) => ({ value: v as number | null, label: String(v) }))} /><T size="small" color={c.soft}>1 is poor, 5 is excellent</T>{stars && <><Field label="Comment (optional)" value={comment} onChangeText={setComment} multiline maxLength={1000} />{review.isError && <Notice tone="bad">{review.error.message}</Notice>}<Button label="Send rating" busy={review.isPending} onPress={() => review.mutate()} /></>}</Panel>}
    <Button kind="quiet" label="Report a problem" onPress={() => nav.navigate('NewTicket', { sessionId: s.id })} />
    {(s.totalPaise ?? 0) >= 100 && <Button kind="quiet" label="Ask for a refund" onPress={() => nav.navigate('Refund', { sessionId: s.id, paidPaise: s.totalPaise! })} />}
  </Screen>;
}

export function Activity() {
  const nav = useNavigation<NativeStackNavigationProp<Routes>>();
  const sessions = useSessions(); const bookings = useBookings();
  const cancel = useMutation({ mutationFn: (id: string) => api('POST', `/bookings/${id}/cancel`), onSettled: () => queryClient.invalidateQueries({ queryKey: ['bookings'] }) });
  const open = bookings.data?.filter((b) => b.status === 'CONFIRMED') ?? [];
  return <Screen top onRefresh={() => Promise.all([sessions.refetch(), bookings.refetch()])}>
    <T size="big" bold accessibilityRole="header">Activity</T>
    {cancel.isError && <Notice tone="bad">{cancel.error.message}</Notice>}
    {open.map((b) => <Panel key={b.id}><T semibold>Booked {day(b.startsAt).toLowerCase()}, {time(b.startsAt)} to {time(b.endsAt)}</T><T>{b.station}</T><Button label="Go to connector" onPress={() => nav.navigate('Connector', { stationId: b.stationId, connectorId: b.connectorId })} /><Button kind="quiet" label="Cancel booking" busy={cancel.isPending} onPress={() => confirm('Cancel this booking?', `${b.station}, ${when(b.startsAt)}`, 'Cancel booking', () => cancel.mutate(b.id))} /></Panel>)}
    <Loaded q={sessions}>{(list) => (list.length ? <View style={{ borderRadius: 8, overflow: 'hidden' }}>{list.map((s) => <Item key={s.id} title={s.station} detail={`${when(s.requestedAt)}${s.state === 'COMPLETED' ? `, ${kwh(s.energyWh)} kWh` : ''}`} right={s.state === 'COMPLETED' ? rupees(s.totalPaise ?? 0) : { STARTING: 'Starting', ACTIVE: 'Charging', STOPPING: 'Stopping', FAILED: 'Not started', REVIEW: 'Being checked' }[s.state as 'ACTIVE']} onPress={() => nav.navigate('Session', { id: s.id })} />)}</View> : <Panel><T semibold>No charging yet</T><T>Your sessions, costs and invoices will appear here.</T><Button label="Find a charger" onPress={() => nav.navigate('Tabs', { screen: 'Find' } as never)} /></Panel>)}</Loaded>
  </Screen>;
}
