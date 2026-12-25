import type { UseQueryResult } from '@tanstack/react-query';
import { HeaderHeightContext } from '@react-navigation/elements';
import { ReactNode, useContext, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TextInputProps, TextProps, View, ViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { c, font } from './theme';

const SIZES = { small: 14, body: 16, title: 20, big: 28, huge: 56 };
export function T({ size = 'body', bold, semibold, color = c.asphalt, style, ...p }: TextProps & { size?: keyof typeof SIZES; bold?: boolean; semibold?: boolean; color?: string }) {
  const n = SIZES[size];
  return <Text maxFontSizeMultiplier={size === 'huge' ? 1.2 : 1.6} {...p} style={[{ fontFamily: bold ? font.bold : semibold ? font.semibold : font.regular, fontSize: n, lineHeight: Math.round(n * (n > 24 ? 1.2 : 1.45)), color }, style]} />;
}
export function Button({ label, onPress, busy, disabled, kind = 'main' }: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean; kind?: 'main' | 'quiet' | 'danger' }) {
  const off = disabled || busy;
  const ink = kind === 'main' ? c.white : kind === 'danger' ? c.red : c.green;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!off, busy: !!busy }} disabled={off} onPress={onPress}
    style={({ pressed }) => [s.button, kind === 'main' ? { backgroundColor: c.green } : { borderWidth: 1.5, borderColor: ink, backgroundColor: c.white }, off && { opacity: 0.55 }, pressed && { opacity: 0.8 }]}>
    {busy ? <ActivityIndicator color={ink} /> : <T semibold color={ink}>{label}</T>}
  </Pressable>;
}
export function Field({ label, error, hint, ...p }: TextInputProps & { label: string; error?: string; hint?: string }) {
  return <View style={{ gap: 6 }}><T semibold>{label}</T><TextInput accessibilityLabel={label} placeholderTextColor={c.soft} {...p} style={[s.input, p.multiline && { minHeight: 110, textAlignVertical: 'top' }, error ? { borderColor: c.red } : null]} />{error ? <T size="small" color={c.red} accessibilityLiveRegion="polite">{error}</T> : hint ? <T size="small" color={c.soft}>{hint}</T> : null}</View>;
}
export function Chips<V extends string | number | null>({ value, options, onChange }: { value: V; options: { value: V; label: string }[]; onChange: (v: V) => void }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{options.map((o) => <Pressable key={String(o.value)} accessibilityRole="radio" accessibilityState={{ checked: o.value === value }} aria-checked={o.value === value} onPress={() => onChange(o.value)} style={[s.chip, o.value === value && { backgroundColor: c.asphalt, borderColor: c.asphalt }]}><T size="small" semibold color={o.value === value ? c.white : c.asphalt}>{o.label}</T></Pressable>)}</View>;
}
export const Panel = ({ style, ...p }: ViewProps) => <View {...p} style={[s.panel, style]} />;
export const Row = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => <View style={s.row}><T color={strong ? c.asphalt : c.soft} semibold={strong} style={{ flexShrink: 0 }}>{label}</T><T semibold bold={strong} style={{ flexShrink: 1, textAlign: 'right' }}>{value}</T></View>;
export function Item({ title, detail, right, onPress }: { title: string; detail?: string; right?: string; onPress?: () => void }) {
  return <Pressable accessibilityRole={onPress ? 'button' : undefined} disabled={!onPress} onPress={onPress} style={({ pressed }) => [s.item, pressed && { backgroundColor: c.concrete }]}><View style={{ flex: 1 }}><T semibold>{title}</T>{detail ? <T size="small" color={c.soft}>{detail}</T> : null}</View>{right ? <T semibold>{right}</T> : null}</Pressable>;
}
export const Notice = ({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'bad' }) => <View accessibilityLiveRegion="polite" style={[s.notice, tone === 'bad' && { backgroundColor: '#FBE9E7' }]}><T color={tone === 'bad' ? c.red : c.asphalt}>{children}</T></View>;

/** Scrolling page with an optional button bar that stays at the bottom. */
export function Screen({ children, footer, onRefresh, top }: { children: ReactNode; footer?: ReactNode; onRefresh?: () => Promise<unknown>; top?: boolean }) {
  const edge = useSafeAreaInsets();
  const header = useContext(HeaderHeightContext) ?? 0;
  const [pulled, setPulled] = useState(false); // only for a pull by hand, not for background updates
  const refresh = () => { setPulled(true); void onRefresh!().finally(() => setPulled(false)); };
  return <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={header} style={{ flex: 1, backgroundColor: c.concrete, paddingTop: top ? edge.top : 0 }}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: footer ? 16 : edge.bottom + 24, width: '100%', maxWidth: 640, alignSelf: 'center' }} refreshControl={onRefresh && <RefreshControl refreshing={pulled} onRefresh={refresh} tintColor={c.green} />}>{children}</ScrollView>
    {footer ? <View style={[s.footer, { paddingBottom: edge.bottom + 12 }]}>{footer}</View> : null}
  </KeyboardAvoidingView>;
}
/** Loading, error and data, the same everywhere. */
export function Loaded<D>({ q, children }: { q: UseQueryResult<D, Error>; children: (data: D) => ReactNode }) {
  if (q.data !== undefined) return <>{children(q.data)}</>;
  if (q.isError) return <Panel><T>{q.error.message}</T><Button kind="quiet" label="Try again" onPress={() => q.refetch()} /></Panel>;
  return <ActivityIndicator accessibilityLabel="Loading" size="large" color={c.green} style={{ margin: 40 }} />;
}

/** 24 bars, one per hour; the present hour stands out. */
export function Hours({ percent }: { percent: number[] }) {
  const now = new Date().getHours(); const top = Math.max(10, ...percent);
  const quiet = percent.map((p, h) => ({ p, h })).filter((x) => x.h >= 6 && x.h < 23).sort((a, b) => a.p - b.p)[0]!.h;
  const name = (h: number) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
  return <View accessible accessibilityLabel={`Busiest at ${name(percent.indexOf(Math.max(...percent)))}, quietest in the daytime at ${name(quiet)}`} style={{ gap: 6 }}>
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: 72, gap: 2 }}>{percent.map((p, h) => <View key={h} style={{ flex: 1, height: `${Math.max(4, (p / top) * 100)}%`, backgroundColor: h === now ? c.green : '#B9C4CA', borderTopLeftRadius: 2, borderTopRightRadius: 2 }} />)}</View>
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>{['12 am', '6 am', '12 pm', '6 pm', '12 am'].map((x, i) => <T key={i} size="small" color={c.soft}>{x}</T>)}</View>
    <T size="small">{`Usually ${percent[now]! < top / 3 ? 'quiet' : percent[now]! < (top * 2) / 3 ? 'fairly busy' : 'busy'} at this hour. Quietest in the daytime around ${name(quiet)}.`}</T>
  </View>;
}

/** The kilometre stone: a yellow cap and a white body, as on Indian highways. */
export function Stone({ width, cap, children, fill = 0 }: { width: number; cap: ReactNode; children: ReactNode; fill?: number }) {
  return <View style={{ width, borderTopLeftRadius: width / 2, borderTopRightRadius: width / 2, overflow: 'hidden', backgroundColor: c.white, borderBottomWidth: Math.max(3, width / 60), borderColor: c.asphalt }}>
    <View style={{ height: width * 0.42, backgroundColor: c.yellow, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: width * 0.05 }}>{cap}</View>
    <View style={{ alignItems: 'center', justifyContent: 'center', paddingVertical: width * 0.09, minHeight: width * 0.5 }}>
      {fill > 0 && <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: `${Math.min(100, fill * 100)}%`, backgroundColor: '#CBE7DF' }} />}
      {children}
    </View>
  </View>;
}
const s = StyleSheet.create({
  button: { minHeight: 52, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20, paddingVertical: 10 },
  input: { minHeight: 52, borderWidth: 1.5, borderColor: '#8A979F', borderRadius: 8, backgroundColor: c.white, paddingHorizontal: 14, paddingVertical: 12, fontFamily: font.regular, fontSize: 17, color: c.asphalt },
  chip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 8, borderWidth: 1.5, borderColor: '#8A979F', backgroundColor: c.white },
  panel: { backgroundColor: c.white, borderRadius: 8, padding: 16, gap: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 16 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 12, paddingHorizontal: 16, backgroundColor: c.white, borderBottomWidth: 1, borderColor: c.line },
  notice: { backgroundColor: '#FFF3CC', borderRadius: 8, padding: 14 },
  footer: { backgroundColor: c.white, borderTopWidth: 1, borderColor: c.line, paddingTop: 12, paddingHorizontal: 16, gap: 10 },
});
