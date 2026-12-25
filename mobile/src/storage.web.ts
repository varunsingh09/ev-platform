/** The browser version is for development only. */
export const storage = { get: async (k: string) => sessionStorage.getItem(k), set: async (k: string, v: string) => sessionStorage.setItem(k, v), remove: async (k: string) => sessionStorage.removeItem(k) };
