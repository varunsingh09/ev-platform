/** Live updates. Screens also poll slowly, so a broken socket only makes them slower, never wrong. */
import { useEffect } from 'react';
import { io, Socket } from 'socket.io-client';
import { queryClient, token, useLogin } from './api';
import { SERVER } from './config';

let socket: Socket | null = null;
export function useLiveUpdates() {
  const state = useLogin((s) => s.state);
  useEffect(() => {
    if (state !== 'in') return;
    const s = io(SERVER, { transports: ['websocket'], auth: (send) => { token().then((t) => send({ token: t }), () => send({})); } });
    socket = s;
    s.on('connect_error', () => { if (!s.active) setTimeout(() => s.connect(), 5000); }); // refused logins are not retried by the library
    s.on('session', (x: { id: string; state: string }) => {
      queryClient.setQueryData(['session', x.id], x);
      if (['COMPLETED', 'FAILED', 'REVIEW'].includes(x.state)) for (const key of ['sessions', 'wallet', 'bookings', 'notifications', 'stations', 'station']) queryClient.invalidateQueries({ queryKey: [key] });
    });
    s.on('config', () => queryClient.invalidateQueries({ queryKey: ['config'] }));
    s.on('notification', () => { for (const key of ['notifications', 'alerts', 'station', 'stations']) queryClient.invalidateQueries({ queryKey: [key] }); });
    s.on('connector', () => { queryClient.invalidateQueries({ queryKey: ['station'] }); queryClient.invalidateQueries({ queryKey: ['stations'] }); });
    return () => { s.disconnect(); socket = null; };
  }, [state]);
}
export function useWatchStation(id: string) {
  useEffect(() => {
    const watch = () => socket?.emit('watch-station', id);
    watch(); socket?.on('connect', watch);
    return () => { socket?.off('connect', watch); socket?.emit('unwatch-station', id); };
  }, [id]);
}
