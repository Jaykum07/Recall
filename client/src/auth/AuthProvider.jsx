import { useMemo, useState } from 'react'
import { AuthContext } from './auth-context'

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)

  const auth = useMemo(() => ({
    user: session?.user ?? null,
    accessToken: session?.accessToken ?? null,
    isAuthenticated: Boolean(session?.user && session?.accessToken),
    signIn: ({ user, accessToken }) => setSession({ user, accessToken }),
    signOut: () => setSession(null),
  }), [session])

  return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>
}
