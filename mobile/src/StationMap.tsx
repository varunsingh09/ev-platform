import MapView, { Marker } from 'react-native-maps';
import { View } from 'react-native';
import type { Station } from './routes';
import { c } from './theme';
import { T } from './ui';

export type Place = { latitude: number; longitude: number };
/** Each pin shows how many connectors are free; grey means none. */
export function StationMap({ center, me, stations, onPress, onMove }: { center: Place; me: boolean; stations: Station[]; onPress: (id: string) => void; onMove: (p: Place) => void }) {
  return <MapView style={{ height: 300 }} initialRegion={{ ...center, latitudeDelta: 0.12, longitudeDelta: 0.12 }} key={`${center.latitude},${center.longitude}`} showsUserLocation={me} onRegionChangeComplete={(r, d) => { if (d?.isGesture) onMove({ latitude: r.latitude, longitude: r.longitude }); }}>
    {stations.map((s) => <Marker key={`${s.id}${s.available}`} coordinate={{ latitude: s.latitude, longitude: s.longitude }} title={s.name} description={`${s.available} of ${s.total} free`} onCalloutPress={() => onPress(s.id)}>
      <View style={{ minWidth: 34, height: 40, borderTopLeftRadius: 17, borderTopRightRadius: 17, backgroundColor: s.available ? c.yellow : '#B8C1C6', borderWidth: 2, borderColor: c.asphalt, alignItems: 'center', justifyContent: 'center' }}><T bold>{s.available}</T></View></Marker>)}
  </MapView>;
}
