import { createContext, useContext } from 'react';
export interface Me { id: string; role: string; email: string; fullName: string | null; permissions: string[] }
export const MeContext = createContext<Me>(null!);
export const useCan = () => { const me = useContext(MeContext); return (permission: string) => me.permissions.includes(permission); };
