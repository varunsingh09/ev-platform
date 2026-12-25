import type { NativeStackScreenProps } from '@react-navigation/native-stack';
export type Routes = {
  Tabs: undefined; Station: { id: string }; Connector: { stationId: string; connectorId: string }; Book: { stationId: string; connectorId: string };
  Scan: undefined; Code: { code: string; number: string }; Session: { id: string }; AddMoney: { needed?: number } | undefined;
  Vehicles: undefined; AddVehicle: undefined; Profile: undefined; Notifications: undefined; Support: undefined; NewTicket: { sessionId?: string; stationId?: string; station?: string } | undefined; Ticket: { id: string; subject: string }; Refund: { sessionId: string; paidPaise: number }; Invoices: undefined; Insights: undefined;
};
export type Props<K extends keyof Routes> = NativeStackScreenProps<Routes, K>;
export interface Connector { id: string; charger: string; number: number; type: string; current: string; maxPowerW: number; status: string; ratePaisePerKwh: number | null; sessionFeePaise: number | null; gstBps: number | null }
export interface Station { id: string; name: string; address: string; city: string; pincode: string; latitude: number; longitude: number; openingHours: string; amenities: string[]; distanceKm: number | null; rating: number | null; available: number; total: number; connectors: Connector[]; reviews?: { rating: number; comment: string | null; createdAt: string }[]; operator?: string; timePrices?: { current: string | null; fromMinute: number; toMinute: number; ratePaisePerKwh: number; gstBps: number }[] }
export interface Vehicle { id: string; registrationNumber: string; isDefault: boolean; modelId: string; model: string; brand: string; batteryWh: number | null; connectorTypes: string[] }
export interface Session { id: string; state: 'STARTING' | 'ACTIVE' | 'STOPPING' | 'COMPLETED' | 'FAILED' | 'REVIEW'; energyWh: number; powerW: number | null; socPercent: number | null; energyLimitWh: number | null; amountLimitPaise: number; totalPaise: number | null; estimatedPaise: number; stopReason: string | null; failureReason: string | null; requestedAt: string; startedAt: string | null; endedAt: string | null; station: string; stationId: string; charger: string; connector: number; invoiceId: string | null; ratePaisePerKwh: number; gstBps: number }
export const RUNNING = ['STARTING', 'ACTIVE', 'STOPPING'];
