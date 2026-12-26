export interface Session {
  id: string;
  user: string;
}

export function createSession(user: string): Session {
  const sessionId = Math.random().toString(36).slice(2);
  return { id: sessionId, user };
}
