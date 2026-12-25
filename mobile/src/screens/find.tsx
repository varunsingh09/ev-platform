import { useMutation, useQuery } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Location from 'expo-location';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { api, ApiError, queryClient } from '../api';
import { SCHEME } from '../config';
import { clock, day, plug, rupees, STATUS, time, withGst, words } from '../format';
import { useWatchStation } from '../live';
import { useBookings, useSessions, useStation, useVehicles, useWallet, useLimits } from '../queries';
import { Connector, Props, Routes, RUNNING, Station } from '../routes';
import { Place, StationMap } from '../StationMap';
import { c } from '../theme';
import { Button, Chips, Field, Hours, Loaded, Notice, Panel, Row, Screen, Stone, T } from '../ui';

const TONE = { good: c.green, busy: c.amber, bad: c.red };
export const StatusText = ({ status }: { status: string }) => { const s = STATUS[status] ?? { label: words(status), tone: 'bad' as const }; return <T semibold color={TONE[s.tone]}>{s.label}</T>; };
const price = (k: Connector) => (k.ratePaisePerKwh === null ? 'No price yet' : `${rupees(withGst(k.ratePaisePerKwh, k.gstBps ?? 0))} per kWh`);

export function Find() {
  const nav = useNavigation<NativeStackNavigationProp<Routes>>();
  const [here, setHere] = useState<Place | null>(null);
  const [asked, setAsked] = useState(false);
  const [center, setCenter] = useState<Place | null>(null);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'free' | 'fast'>('all');
  const [more, setMore] = useState(false); const [sort, setSort] = useState<'distance' | 'price' | 'power'>('distance'); const [wanted, setWanted] = useState<string[]>([]);
  const { chargingPaused, notice } = useLimits();
  const freeNow = useQuery({ queryKey: ['notifications'], queryFn: () => api<any[]>('GET', '/notifications?limit=50') }).data?.find((n) => n.type === 'STATION_FREE' && !n.readAt && Date.now() - new Date(n.createdAt).getTime() < 1_800_000);
  const vehicle = useVehicles().data?.find((v) => v.isDefault);
  const running = useSessions().data?.find((s) => RUNNING.includes(s.state));
  useEffect(() => { (async () => {
    try {
      if ((await Location.requestForegroundPermissionsAsync()).granted) { const p = (await Location.getLastKnownPositionAsync()) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })); setHere({ latitude: p.coords.latitude, longitude: p.coords.longitude }); }
    } catch { /* location switched off: search still works */ } finally { setAsked(true); }
  })(); }, []);
  useEffect(() => { const t = setTimeout(() => setSearch(text.trim()), 400); return () => clearTimeout(t); }, [text]);
  const near = center ?? here;
  const params = new URLSearchParams({ limit: '50' });
  if (search) params.set('q', search); else if (near) { params.set('latitude', String(near.latitude)); params.set('longitude', String(near.longitude)); params.set('radiusKm', '50'); }
  if (vehicle) params.set('modelId', vehicle.modelId);
  if (filter === 'free') params.set('availableOnly', 'true');
  if (filter === 'fast') params.set('minPowerW', '50000');
  params.set('sort', sort); if (wanted.length) params.set('amenities', wanted.join(','));
  const q = useQuery({ queryKey: ['stations', params.toString()], enabled: asked, queryFn: () => api<Station[]>('GET', `/stations?${params}`), refetchInterval: 30_000, placeholderData: (old) => old });
  const first = q.data?.[0];
  const start = useRef<Place | null>(null); // without location the map opens at the first result and then stays put
  if (!start.current && first) start.current = first;
  const focus = search && first ? first : (here ?? start.current);
  return <Screen top onRefresh={() => q.refetch()}>
    {running && <Pressable accessibilityRole="button" onPress={() => nav.navigate('Session', { id: running.id })} style={{ backgroundColor: c.green, borderRadius: 8, padding: 16 }}><T semibold color={c.white}>Charging at {running.station}</T><T color={c.white}>Tap to see live progress</T></Pressable>}
    {(notice || chargingPaused) && <Notice tone={chargingPaused ? 'bad' : 'info'}>{notice ?? 'Charging is paused at the moment. Please try again later.'}</Notice>}
    {freeNow && <Pressable accessibilityRole="button" onPress={() => { api('POST', '/notifications/read', {}).then(() => queryClient.invalidateQueries({ queryKey: ['notifications'] }), () => undefined); nav.navigate('Station', { id: freeNow.data.stationId }); }} style={{ backgroundColor: c.yellow, borderRadius: 8, padding: 16 }}><T semibold>{freeNow.title}</T><T>{freeNow.body}</T></Pressable>}
    <Field label="Find a charger" value={text} onChangeText={setText} placeholder="City, area, station or PIN code" returnKeyType="search" clearButtonMode="while-editing" />
    <Chips value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'free', label: 'Free now' }, { value: 'fast', label: '50 kW and faster' }]} />
    {more ? <Panel><T semibold>Sort by</T><Chips value={sort} onChange={setSort} options={[{ value: 'distance', label: 'Nearest' }, { value: 'price', label: 'Cheapest' }, { value: 'power', label: 'Fastest' }]} />
      <T semibold>Must have</T><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{['parking', 'washroom', 'cafe', 'restaurant', 'wifi', 'shop'].map((a) => { const on = wanted.includes(a); return <Pressable key={a} accessibilityRole="checkbox" accessibilityState={{ checked: on }} aria-checked={on} onPress={() => setWanted(on ? wanted.filter((x) => x !== a) : [...wanted, a])} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 8, borderWidth: 1.5, borderColor: on ? c.asphalt : '#8A979F', backgroundColor: on ? c.asphalt : c.white }}><T size="small" semibold color={on ? c.white : c.asphalt}>{words(a)}</T></Pressable>; })}</View></Panel>
      : <Button kind="quiet" label={sort !== 'distance' || wanted.length ? 'Change sorting and filters' : 'Sort and more filters'} onPress={() => setMore(true)} />}
    <Button kind="quiet" label="Scan QR code on a charger" onPress={() => nav.navigate('Scan')} />
    {focus && <StationMap center={{ latitude: focus.latitude, longitude: focus.longitude }} me={!!here} stations={q.data ?? []} onPress={(id: string) => nav.navigate('Station', { id })} onMove={setCenter} />}
    {asked && !here && !search && <T size="small" color={c.soft}>Allow location to see distances and the nearest chargers first.</T>}
    <Loaded q={q}>{(list) => list.length === 0
      ? <Panel><T semibold>{search ? `No charger found for "${search}"` : 'No charger found here'}</T><T>{vehicle ? `Only plugs that fit your ${vehicle.model} are shown. ` : ''}Try another place{filter !== 'all' || wanted.length ? ' or remove the filter' : ''}.</T>{(filter !== 'all' || wanted.length > 0) && <Button kind="quiet" label="Show all" onPress={() => { setFilter('all'); setWanted([]); }} />}</Panel>
      : list.map((s) => <StationCard key={s.id} s={s} onPress={() => nav.navigate('Station', { id: s.id })} />)}</Loaded>
  </Screen>;
}

function StationCard({ s, onPress }: { s: Station; onPress: () => void }) {
  const rates = s.connectors.flatMap((k) => (k.ratePaisePerKwh === null ? [] : [withGst(k.ratePaisePerKwh, k.gstBps ?? 0)]));
  const top = Math.max(...s.connectors.map((k) => k.maxPowerW)) / 1000;
  return <Pressable accessibilityRole="button" accessibilityLabel={`${s.name}, ${s.available} of ${s.total} free`} onPress={onPress} style={({ pressed }) => [{ flexDirection: 'row', gap: 16, alignItems: 'center', backgroundColor: c.white, borderRadius: 8, padding: 14 }, pressed && { opacity: 0.85 }]}>
    <View style={{ backgroundColor: c.concrete, paddingHorizontal: 6, paddingTop: 6, borderRadius: 4 }}><Stone width={68} cap={<T size="small" bold>{`${top} kW`}</T>}><T bold>{s.distanceKm === null ? s.available : s.distanceKm < 10 ? s.distanceKm.toFixed(1) : Math.round(s.distanceKm)}</T><T size="small" color={c.soft} style={{ lineHeight: 16 }}>{s.distanceKm === null ? 'free' : 'km'}</T></Stone></View>
    <View style={{ flex: 1 }}><T semibold>{s.name}</T><T size="small" color={c.soft} numberOfLines={1}>{s.city} {s.pincode}</T>
      <T semibold color={s.available ? c.green : c.amber}>{s.available ? `${s.available} of ${s.total} free` : 'None free now'}</T>
      {rates.length > 0 && <T size="small">{`From ${rupees(Math.min(...rates))} per kWh with GST${s.rating ? `, rated ${s.rating}` : ''}`}</T>}</View>
  </Pressable>;
}

export function StationScreen({ route, navigation }: Props<'Station'>) {
  const q = useStation(route.params.id);
  const vehicle = useVehicles().data?.find((v) => v.isDefault);
  const saved = useQuery({ queryKey: ['favourites'], queryFn: () => api<{ id: string }[]>('GET', '/users/me/favourites') });
  const isSaved = !!saved.data?.some((s) => s.id === route.params.id);
  const save = useMutation({ mutationFn: () => api(isSaved ? 'DELETE' : 'PUT', `/stations/${route.params.id}/favourite`), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['favourites'] }) });
  useWatchStation(route.params.id);
  const busy = useQuery({ queryKey: ['busy', route.params.id], staleTime: 3_600_000, queryFn: () => api<number[]>('GET', `/stations/${route.params.id}/busy-hours`) });
  const alerts = useQuery({ queryKey: ['alerts'], queryFn: () => api<{ stationId: string }[]>('GET', '/users/me/alerts') });
  const waiting = !!alerts.data?.some((a) => a.stationId === route.params.id);
  const alert = useMutation({ mutationFn: () => api(waiting ? 'DELETE' : 'POST', `/stations/${route.params.id}/alert`, waiting ? undefined : {}), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['alerts'] }) });
  return <Screen onRefresh={() => q.refetch()}><Loaded q={q}>{(s) => {
    const at = `${s.latitude},${s.longitude}`;
    return <>
      <View><T size="big" bold accessibilityRole="header">{s.name}</T><T color={c.soft}>{s.address === s.name ? `${s.city} ${s.pincode}` : `${s.address}, ${s.city} ${s.pincode}`}</T></View>
      <View style={{ flexDirection: 'row', gap: 10 }}><View style={{ flex: 1 }}><Button kind="quiet" label="Directions" onPress={() => Linking.openURL(Platform.select({ ios: `http://maps.apple.com/?daddr=${at}`, default: `https://www.google.com/maps/dir/?api=1&destination=${at}` }))} /></View><View style={{ flex: 1 }}><Button kind="quiet" label={isSaved ? 'Saved' : 'Save'} busy={save.isPending} onPress={() => save.mutate()} /></View></View>
      {s.connectors.length > 0 && !s.connectors.some((k) => k.status === 'AVAILABLE' && (!vehicle || vehicle.connectorTypes.includes(k.type))) && <Panel><T semibold>{vehicle ? `Nothing free for your ${vehicle.model} now` : 'Nothing free now'}</T>{waiting && <T>We will tell you in the app as soon as a charger is free.</T>}{alert.isError && <T color={c.red}>{alert.error.message}</T>}<Button kind="quiet" label={waiting ? 'Stop waiting' : 'Tell me when free'} busy={alert.isPending} onPress={() => alert.mutate()} /></Panel>}
      <T size="title" bold accessibilityRole="header">Connectors</T>
      {s.connectors.length === 0 && <T>This station has no connectors yet.</T>}
      {s.connectors.map((k) => { const fits = !vehicle || vehicle.connectorTypes.includes(k.type); return <Pressable key={k.id} accessibilityRole="button" onPress={() => navigation.navigate('Connector', { stationId: s.id, connectorId: k.id })} style={({ pressed }) => [{ backgroundColor: c.white, borderRadius: 8, padding: 16, gap: 2 }, pressed && { opacity: 0.85 }]}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}><T semibold>{plug(k.type)}, {k.maxPowerW / 1000} kW</T><StatusText status={k.status} /></View>
        <T size="small" color={c.soft}>{k.charger}, connector {k.number}</T><T size="small">{price(k)}{k.ratePaisePerKwh !== null && ' with GST'}</T>{!fits && <T size="small" color={c.red}>Does not fit your {vehicle!.model}</T>}</Pressable>; })}
      <Panel><Row label="Open" value={s.openingHours === '24x7' ? 'All day, every day' : s.openingHours} /><Row label="At the station" value={s.amenities.length ? s.amenities.map(words).join(', ') : 'Not listed'} /><Row label="Run by" value={s.operator ?? ''} /></Panel>
      {!!s.timePrices?.length && <Panel><T semibold>Prices by time of day</T>{s.timePrices.map((w, i) => <Row key={i} label={`${clock(w.fromMinute)} to ${clock(w.toMinute)}${w.current ? `, ${w.current}` : ''}`} value={`${rupees(withGst(w.ratePaisePerKwh, w.gstBps))} per kWh`} />)}<T size="small" color={c.soft}>With GST. The price at the start holds for the whole session.</T></Panel>}
      {!!busy.data?.length && <Panel><T semibold>Busy hours</T><Hours percent={busy.data} /></Panel>}
      <Button kind="quiet" label="Report a problem here" onPress={() => navigation.navigate('NewTicket', { stationId: s.id, station: s.name })} />
      <T size="title" bold accessibilityRole="header">Reviews</T>
      {s.reviews?.length ? s.reviews.map((r, i) => <Panel key={i}><T semibold>{r.rating} out of 5</T>{r.comment ? <T>{r.comment}</T> : null}<T size="small" color={c.soft}>{day(r.createdAt)}</T></Panel>) : <T color={c.soft}>No reviews yet. You can rate this station after charging here.</T>}
    </>; }}</Loaded></Screen>;
}

const LIMITS = [{ value: 'none', label: 'Until I stop' }, { value: 'p20000', label: '₹200' }, { value: 'p50000', label: '₹500' }, { value: 'p100000', label: '₹1,000' }, { value: 'e10000', label: '10 kWh' }, { value: 'e20000', label: '20 kWh' }];
export function ConnectorScreen({ route, navigation }: Props<'Connector'>) {
  const { stationId, connectorId } = route.params;
  const { chargingPaused, notice } = useLimits();
  const station = useStation(stationId); const vehicles = useVehicles(); const wallet = useWallet(); const bookings = useBookings();
  const [chosen, setChosen] = useState<string | null>(null);
  const [limit, setLimit] = useState('none');
  const key = useRef(randomUUID());
  useWatchStation(stationId);
  const vehicle = vehicles.data?.find((v) => v.id === chosen) ?? vehicles.data?.find((v) => v.isDefault) ?? vehicles.data?.[0];
  const start = useMutation({
    mutationFn: () => api('POST', '/sessions', { connectorId, vehicleId: vehicle!.id, amountLimitPaise: limit[0] === 'p' ? Number(limit.slice(1)) : undefined, energyLimitWh: limit[0] === 'e' ? Number(limit.slice(1)) : undefined }, { 'idempotency-key': key.current }),
    onSuccess: (s) => { queryClient.setQueryData(['session', s.id], s); queryClient.invalidateQueries({ queryKey: ['sessions'] }); queryClient.invalidateQueries({ queryKey: ['wallet'] }); navigation.replace('Session', { id: s.id }); },
    // Without an answer the request may have worked: keep the key, so trying again cannot start a second session.
    onError: (e) => { if (e instanceof ApiError && e.status !== 0) key.current = randomUUID(); },
  });
  const k = station.data?.connectors.find((x) => x.id === connectorId);
  if (!station.data || !k) return <Screen><Loaded q={station}>{() => <Notice tone="bad">This connector is no longer listed.</Notice>}</Loaded></Screen>;
  const mine = bookings.data?.find((b) => b.connectorId === connectorId && b.status === 'CONFIRMED' && new Date(b.startsAt).getTime() <= Date.now() && new Date(b.endsAt).getTime() > Date.now());
  const free = ['AVAILABLE', 'PREPARING'].includes(k.status) || (k.status === 'RESERVED' && !!mine);
  const fits = !!vehicle?.connectorTypes.includes(k.type);
  const low = start.error instanceof ApiError && start.error.status === 402;
  return <Screen footer={<>
    {start.isError && <Notice tone="bad">{start.error.message}</Notice>}
    {low ? <Button label="Add money" onPress={() => { start.reset(); navigation.navigate('AddMoney'); }} /> : <Button label="Start charging" busy={start.isPending} disabled={!free || !fits || k.ratePaisePerKwh === null || !!chargingPaused} onPress={() => start.mutate()} />}
    <Button kind="quiet" label="Book for later" disabled={!fits || k.status === 'MAINTENANCE'} onPress={() => navigation.navigate('Book', { stationId, connectorId })} /></>}>
    <View><T size="big" bold accessibilityRole="header">{plug(k.type)}, {k.maxPowerW / 1000} kW</T><T color={c.soft}>{station.data.name}, {k.charger}, connector {k.number}</T><StatusText status={k.status} /></View>
    {chargingPaused && <Notice tone="bad">{notice ?? 'Charging is paused at the moment. Please try again later.'}</Notice>}
    {mine && <Notice>This connector is reserved for you until {time(mine.endsAt)}.</Notice>}
    {free && <Notice>Plug the cable into your car first, then start.</Notice>}
    {k.ratePaisePerKwh !== null && <Panel><Row label="Energy" value={`${rupees(k.ratePaisePerKwh)} per kWh`} />{!!k.sessionFeePaise && <Row label="Fee per session" value={rupees(k.sessionFeePaise)} />}<Row label="GST" value={`${(k.gstBps ?? 0) / 100}%`} /><Row strong label="You pay" value={price(k)} />{wallet.data && <Row label="In your wallet" value={rupees(wallet.data.availablePaise)} />}</Panel>}
    <T semibold>Vehicle</T><Loaded q={vehicles}>{(list) => <Chips value={vehicle?.id ?? null} options={list.map((v) => ({ value: v.id, label: `${v.model}, ${v.registrationNumber}` }))} onChange={setChosen} />}</Loaded>
    {vehicle && !fits && <Notice tone="bad">{`This plug does not fit your ${vehicle.model}. It needs ${vehicle.connectorTypes.map(plug).join(' or ')}.`}</Notice>}
    {vehicle && fits && k.ratePaisePerKwh !== null && <Estimate connectorId={connectorId} vehicleId={vehicle.id} />}
    <T semibold>Stop at</T><Chips value={limit} options={LIMITS} onChange={setLimit} />
    <T size="small" color={c.soft}>The amount is reserved in your wallet. After charging you pay only for what you used.</T>
  </Screen>;
}

function Estimate({ connectorId, vehicleId }: { connectorId: string; vehicleId: string }) {
  const [from, setFrom] = useState(20); const [to, setTo] = useState(80);
  const q = useQuery({ queryKey: ['estimate', connectorId, vehicleId, from, to], placeholderData: (old) => old, queryFn: () => api<{ energyWh: number; minutes: number; totalPaise: number; addedKm: number }>('GET', `/estimate?connectorId=${connectorId}&vehicleId=${vehicleId}&fromPercent=${from}&toPercent=${to}`) });
  if (q.error instanceof ApiError && q.error.status === 409) return null; // battery size unknown: no guess
  const e = q.data; const h = e ? Math.floor(e.minutes / 60) : 0;
  return <Panel><T semibold>How long and how much?</T>
    <T size="small" color={c.soft}>Battery now</T><Chips value={from} onChange={setFrom} options={[10, 20, 40, 60].map((v) => ({ value: v, label: `${v}%` }))} />
    <T size="small" color={c.soft}>Charge to</T><Chips value={to} onChange={setTo} options={[80, 90, 100].map((v) => ({ value: v, label: `${v}%` }))} />
    {e && <><Row strong label="About" value={`${h ? `${h} h ${e.minutes % 60} min` : `${e.minutes} min`}, ${rupees(Math.round(e.totalPaise / 100) * 100)}`} /><Row label="Adds" value={`about ${e.addedKm} km`} /></>}
    <T size="small" color={c.soft}>An estimate. Weather, battery and other cars change it. You pay for the energy actually used.</T></Panel>;
}

export function Book({ route, navigation }: Props<'Book'>) {
  const { connectorId } = route.params;
  const limits = useLimits();
  const vehicle = useVehicles().data?.find((v) => v.isDefault);
  const [offset, setOffset] = useState(0); const [minutes, setMinutes] = useState(60); const [at, setAt] = useState<number | null>(null);
  const taken = useQuery({ queryKey: ['taken', connectorId], queryFn: () => api<{ startsAt: string; endsAt: string }[]>('GET', `/bookings/taken?connectorId=${connectorId}`), refetchInterval: 15_000 });
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0); midnight.setDate(midnight.getDate() + offset);
  const slots = Array.from({ length: 48 }, (_, i) => midnight.getTime() + i * 1_800_000).filter((t) => t > Date.now() && t < Date.now() + limits.bookingDaysAhead * 86_400_000 && !taken.data?.some((b) => t < new Date(b.endsAt).getTime() && t + minutes * 60_000 > new Date(b.startsAt).getTime()));
  const chosen = at !== null && slots.includes(at) ? at : null;
  const book = useMutation({ mutationFn: () => api('POST', '/bookings', { connectorId, vehicleId: vehicle!.id, startsAt: new Date(chosen!).toISOString(), minutes }), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['bookings'] }); queryClient.invalidateQueries({ queryKey: ['taken'] }); navigation.popTo('Tabs', { screen: 'Activity' } as never); }, onError: () => { taken.refetch(); } });
  return <Screen footer={<>{book.isError && <Notice tone="bad">{book.error.message}</Notice>}<Button label={chosen ? `Book ${day(chosen).toLowerCase()} at ${time(chosen)}` : 'Choose a time'} disabled={!chosen || !vehicle} busy={book.isPending} onPress={() => book.mutate()} /></>}>
    <T semibold>Day</T><Chips value={offset} onChange={setOffset} options={Array.from({ length: limits.bookingDaysAhead }, (_, i) => ({ value: i, label: day(Date.now() + i * 86_400_000) }))} />
    <T semibold>How long</T><Chips value={minutes} onChange={setMinutes} options={[30, 60, 90, 120].map((v) => ({ value: v, label: `${v} min` }))} />
    <T semibold>Start</T><Loaded q={taken}>{() => (slots.length ? <Chips value={chosen} onChange={setAt} options={slots.map((t) => ({ value: t as number | null, label: time(t) }))} /> : <T>No free time on this day. Try another day or a shorter time.</T>)}</Loaded>
    <T size="small" color={c.soft}>Booking is free. Arrive within {limits.bookingGraceMinutes} minutes of the start, or the slot goes to someone else.</T>
  </Screen>;
}

export function Scan({ navigation }: Props<'Scan'>) {
  const { height } = useWindowDimensions();
  const [permission, ask] = useCameraPermissions();
  const [wrong, setWrong] = useState(false);
  const done = useRef(false);
  if (!permission) return <Screen><View /></Screen>;
  if (!permission.granted) return <Screen><T size="title" bold>Scan the code on the charger</T><T>The camera is needed for this. You can also find the station on the map and choose the connector there.</T><Button label={permission.canAskAgain ? 'Allow camera' : 'Open settings'} onPress={() => (permission.canAskAgain ? ask() : Linking.openSettings())} /></Screen>;
  return <View style={{ flex: 1, backgroundColor: c.asphalt }}><CameraView style={{ height: height * 0.6 }} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => {
    const m = data.startsWith(`${SCHEME}://`) ? /^connector\/([A-Za-z0-9_-]{3,48})\/(\d{1,2})$/.exec(data.slice(SCHEME.length + 3)) : null;
    if (!m) return setWrong(true);
    if (!done.current) { done.current = true; navigation.replace('Code', { code: m[1], number: m[2] }); }
  }} /><View style={{ padding: 24, gap: 8 }}><T size="title" bold color={c.white}>Point at the QR code on the charger</T>{wrong && <T color={c.yellow}>This is not a code from one of our chargers.</T>}</View></View>;
}
/** Reached from the scanner or by opening <scheme>://connector/<id>/<number> with the phone's own camera. */
export function Code({ route, navigation }: Props<'Code'>) {
  const { code, number } = route.params;
  const q = useQuery({ queryKey: ['code', code, number], queryFn: () => api<{ id: string; stationId: string }>('GET', `/connectors/${encodeURIComponent(code)}/${encodeURIComponent(number)}`) });
  useEffect(() => { if (q.data) navigation.replace('Connector', { stationId: q.data.stationId, connectorId: q.data.id }); }, [q.data, navigation]);
  return <Screen><Loaded q={q}>{() => null}</Loaded></Screen>;
}
