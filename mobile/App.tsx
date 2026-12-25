import { Overpass_400Regular, Overpass_600SemiBold, Overpass_700Bold, useFonts } from '@expo-google-fonts/overpass';
import { Ionicons } from '@expo/vector-icons';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { DefaultTheme, LinkingOptions, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { focusManager, QueryClientProvider } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, AppState, Platform, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { queryClient, restore, useLogin } from './src/api';
import { SCHEME } from './src/config';
import { useLiveUpdates } from './src/live';
import { useVehicles } from './src/queries';
import type { Routes } from './src/routes';
import { Account, AddMoney, Insights, Invoices, NewTicket, Notifications, Profile, Refund, Support, Ticket, Vehicles, Wallet } from './src/screens/account';
import { Activity, SessionScreen } from './src/screens/charging';
import { Book, Code, ConnectorScreen, Find, Scan, StationScreen } from './src/screens/find';
import { AddVehicle, Login, VehicleForm } from './src/screens/start';
import { c, font } from './src/theme';
import { Loaded, Screen } from './src/ui';

const Stack = createNativeStackNavigator<Routes>();
const Tab = createBottomTabNavigator();
const theme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, primary: c.green, background: c.concrete, card: c.white, text: c.asphalt, border: c.line } };
const linking: LinkingOptions<Routes> = { prefixes: [`${SCHEME}://`], config: { initialRouteName: 'Tabs', screens: { Code: 'connector/:code/:number' } } };
const ICONS = { Find: 'location-outline', Activity: 'flash-outline', Wallet: 'wallet-outline', Account: 'person-outline' } as const;

function Tabs() {
  const { bottom } = useSafeAreaInsets();
  return <Tab.Navigator screenOptions={({ route }) => ({ headerShown: false, tabBarStyle: { height: 62 + bottom, paddingTop: 4 }, tabBarActiveTintColor: c.green, tabBarInactiveTintColor: c.soft, tabBarLabelStyle: { fontFamily: font.semibold, fontSize: 12, lineHeight: 16 }, tabBarIcon: ({ color, size }) => <Ionicons name={ICONS[route.name as keyof typeof ICONS]} color={color} size={size} /> })}>
  <Tab.Screen name="Find" component={Find} /><Tab.Screen name="Activity" component={Activity} /><Tab.Screen name="Wallet" component={Wallet} /><Tab.Screen name="Account" component={Account} />
</Tab.Navigator>;
}

function Inside() {
  useLiveUpdates();
  const vehicles = useVehicles();
  if (!vehicles.data) return <Screen top><Loaded q={vehicles}>{() => null}</Loaded></Screen>;
  if (vehicles.data.length === 0) return <VehicleForm first />;
  return <NavigationContainer theme={theme} linking={linking} documentTitle={{ enabled: false }}>
    <Stack.Navigator screenOptions={{ headerTintColor: c.green, headerTitleStyle: { fontFamily: font.semibold, color: c.asphalt }, headerBackButtonDisplayMode: 'minimal' }}>
      <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} />
      <Stack.Screen name="Station" component={StationScreen} />
      <Stack.Screen name="Connector" component={ConnectorScreen} />
      <Stack.Screen name="Book" component={Book} options={{ title: 'Book a slot' }} />
      <Stack.Screen name="Scan" component={Scan} options={{ title: 'Scan QR code' }} />
      <Stack.Screen name="Code" component={Code} options={{ title: 'Charger' }} />
      <Stack.Screen name="Session" component={SessionScreen} options={{ title: 'Charging' }} />
      <Stack.Screen name="AddMoney" component={AddMoney} options={{ title: 'Add money' }} />
      <Stack.Screen name="Vehicles" component={Vehicles} />
      <Stack.Screen name="AddVehicle" component={AddVehicle} options={{ title: 'Add vehicle' }} />
      <Stack.Screen name="Profile" component={Profile} />
      <Stack.Screen name="Notifications" component={Notifications} />
      <Stack.Screen name="Invoices" component={Invoices} />
      <Stack.Screen name="Insights" component={Insights} options={{ title: 'Energy and costs' }} />
      <Stack.Screen name="Support" component={Support} options={{ title: 'Help and support' }} />
      <Stack.Screen name="NewTicket" component={NewTicket} options={{ title: 'Contact support' }} />
      <Stack.Screen name="Ticket" component={Ticket} options={({ route }) => ({ title: route.params.subject })} />
      <Stack.Screen name="Refund" component={Refund} options={{ title: 'Ask for a refund' }} />
    </Stack.Navigator>
  </NavigationContainer>;
}
function Root() {
  const [fonts, fontError] = useFonts({ Overpass_400Regular, Overpass_600SemiBold, Overpass_700Bold });
  const state = useLogin((s) => s.state);
  useEffect(() => { void restore(); }, []);
  useEffect(() => { if (Platform.OS === 'web') return; const s = AppState.addEventListener('change', (a) => focusManager.setFocused(a === 'active')); return () => s.remove(); }, []);
  if (state === 'loading' || !(fonts || fontError)) return <View style={{ flex: 1, justifyContent: 'center', backgroundColor: c.concrete }}><ActivityIndicator size="large" color={c.green} /></View>;
  return state === 'in' ? <Inside /> : <Login />;
}
export default function App() {
  return <SafeAreaProvider><QueryClientProvider client={queryClient}><StatusBar style="dark" /><Root /></QueryClientProvider></SafeAreaProvider>;
}
