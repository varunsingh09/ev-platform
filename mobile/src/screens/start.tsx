import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { api, logIn, queryClient } from '../api';
import { BRAND } from '../config';
import { plug } from '../format';
import type { Props } from '../routes';
import { c } from '../theme';
import { Button, Chips, Field, Loaded, Notice, Screen, Stone, T } from '../ui';

export function Login() {
  const { width } = useWindowDimensions();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [wait, setWait] = useState(0);
  const full = `+91${phone}`;
  const request = useMutation({ mutationFn: () => api('POST', '/auth/otp/request', { phone: full }), onSuccess: () => { setCode(''); setWait(30); } });
  const verify = useMutation({ mutationFn: () => logIn(full, code) });
  useEffect(() => { if (!wait) return; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t); }, [wait]);
  const problem = verify.error?.message ?? request.error?.message;
  return <Screen top>
    <View style={{ alignItems: 'center', paddingVertical: 24 }}><Stone width={Math.min(240, width * 0.6)} cap={<T bold>{BRAND}</T>}><T size="big" bold>Next charge</T><T color={c.soft}>nearer than you think</T></Stone></View>
    {!request.isSuccess ? <>
      <Field label="Mobile number" value={phone} onChangeText={(t) => setPhone(t.replace(/\D/g, '').slice(-10))} keyboardType="phone-pad" autoComplete="tel-national" hint="10 digits, India (+91)" autoFocus />
      {problem && <Notice tone="bad">{problem}</Notice>}
      <Button label="Send code" busy={request.isPending} disabled={!/^[6-9]\d{9}$/.test(phone)} onPress={() => request.mutate()} />
    </> : <>
      <Field label={`Code sent to ${full}`} value={code} onChangeText={(t) => setCode(t.replace(/\D/g, ''))} keyboardType="number-pad" autoComplete="sms-otp" textContentType="oneTimeCode" maxLength={6} autoFocus />
      {problem && <Notice tone="bad">{problem}</Notice>}
      <Button label="Log in" busy={verify.isPending} disabled={code.length !== 6} onPress={() => verify.mutate()} />
      <Button kind="quiet" label={wait ? `New code in ${wait} s` : 'Send a new code'} disabled={wait > 0} busy={request.isPending} onPress={() => { verify.reset(); request.mutate(); }} />
      <Button kind="quiet" label="Change number" onPress={() => { verify.reset(); request.reset(); }} />
    </>}
  </Screen>;
}

type Brand = { id: string; name: string; models: { id: string; name: string; batteryWh: number | null; connectorTypes: string[] }[] };
/** First run and "Add vehicle" are the same form. */
export function VehicleForm({ first, onDone }: { first?: boolean; onDone?: () => void }) {
  const brands = useQuery({ queryKey: ['brands'], queryFn: () => api<Brand[]>('GET', '/brands'), staleTime: 3_600_000 });
  const [brand, setBrand] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [reg, setReg] = useState('');
  const save = useMutation({ mutationFn: () => api('POST', '/vehicles', { modelId: model, registrationNumber: reg }), onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['vehicles'] }); onDone?.(); } });
  const models = brands.data?.find((b) => b.id === brand)?.models ?? [];
  const chosen = models.find((m) => m.id === model);
  return <Screen top={first} footer={<Button label="Save vehicle" busy={save.isPending} disabled={!model || !/^[A-Z0-9]{4,12}$/.test(reg)} onPress={() => save.mutate()} />}>
    {first && <View><T size="big" bold accessibilityRole="header">What do you drive?</T><T color={c.soft}>We only show plugs that fit your car.</T></View>}
    <Loaded q={brands}>{(list) => <><T semibold>Brand</T><Chips value={brand} options={list.filter((b) => b.models.length).map((b) => ({ value: b.id, label: b.name }))} onChange={(v) => { setBrand(v); setModel(null); }} /></>}</Loaded>
    {brand && <><T semibold>Model</T><Chips value={model} options={models.map((m) => ({ value: m.id, label: m.name }))} onChange={setModel} /></>}
    {chosen && <T color={c.soft}>{`Fits ${chosen.connectorTypes.map(plug).join(' and ')}${chosen.batteryWh ? `, ${chosen.batteryWh / 1000} kWh battery` : ''}`}</T>}
    <Field label="Registration number" value={reg} onChangeText={(t) => setReg(t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12))} autoCapitalize="characters" autoCorrect={false} placeholder="KA01AB1234" />
    {save.isError && <Notice tone="bad">{save.error.message}</Notice>}
  </Screen>;
}
export const AddVehicle = ({ navigation }: Props<'AddVehicle'>) => <VehicleForm onDone={() => navigation.goBack()} />;
