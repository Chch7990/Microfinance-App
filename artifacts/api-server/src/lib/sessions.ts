// Shared in-memory session store. Resets on server restart.
export const adminSessions = new Map<
  string,
  { uid: string; name: string; email: string; branch: string; createdAt: number }
>();
