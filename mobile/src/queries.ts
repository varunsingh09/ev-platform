import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { RUNNING, Session, Station, Vehicle } from './routes';
export const useVehicles = () => useQuery({ queryKey: ['vehicles'], queryFn: () => api<Vehicle[]>('GET', '/vehicles') });
export const useWallet = () => useQuery({ queryKey: ['wallet'], queryFn: () => api<{ balancePaise: number; heldPaise: number; availablePaise: number }>('GET', '/wallet') });
export const useStation = (id: string) => useQuery({ queryKey: ['station', id], queryFn: () => api<Station>('GET', `/stations/${id}`), refetchInterval: 20_000 });
export const useSessions = () => useQuery({ queryKey: ['sessions'], queryFn: () => api<Session[]>('GET', '/sessions?limit=50'), refetchInterval: (q) => (q.state.data?.some((s) => RUNNING.includes(s.state)) ? 10_000 : false) });
export const useSession = (id: string) => useQuery({ queryKey: ['session', id], queryFn: () => api<Session>('GET', `/sessions/${id}`), refetchInterval: (q) => (q.state.data && !RUNNING.includes(q.state.data.state) ? false : 4000) });
export const useBookings = () => useQuery({ queryKey: ['bookings'], queryFn: () => api<any[]>('GET', '/bookings') });

type Limits = { chargingPaused?: boolean; topupsPaused?: boolean; notice?: string | null; bookingDaysAhead: number; bookingGraceMinutes: number; topupMinPaise: number; topupMaxPaise: number; startTimeoutSeconds: number };
/** Until the server has answered, the usual values; the server checks every limit itself. */
export const useLimits = (): Limits => useQuery({ queryKey: ['config'], staleTime: 60_000, refetchInterval: 300_000, queryFn: () => api<Limits>('GET', '/config') }).data
  ?? { bookingDaysAhead: 7, bookingGraceMinutes: 15, topupMinPaise: 10_000, topupMaxPaise: 2_000_000, startTimeoutSeconds: 90 };
