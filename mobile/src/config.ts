/** Settings from .env in the project root, passed on by app.config.ts; limits come from the server, see useLimits in queries.ts. */
import Constants from 'expo-constants';

const extra = (Constants.expoConfig?.extra ?? {}) as { brand: string; scheme: string; apiUrl: string };
export const BRAND = extra.brand;
export const SCHEME = extra.scheme;
export const SERVER = extra.apiUrl;
