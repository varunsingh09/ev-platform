/** Settings from .env in the project root (only names starting with PUBLIC_) and limits from the server. */
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export const BRAND: string = import.meta.env.PUBLIC_BRAND_NAME || 'EV Platform';
export const APP_SCHEME: string = import.meta.env.PUBLIC_APP_SCHEME || 'evplatform';
export const useDefaults = () => useQuery({ queryKey: ['config'], staleTime: Infinity, queryFn: () => api<{ defaultGstBps: number; defaultCommissionBps: number }>('GET', '/config') });
