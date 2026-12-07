import { createContext } from 'react'
import type { AuthState, LoginData, RegisterData } from '../types/auth'

export interface AuthContextValue extends AuthState {
  login: (data: LoginData) => Promise<void>
  register: (data: RegisterData) => Promise<void>
  logout: () => Promise<void> | void
}

export const AuthContext = createContext<AuthContextValue | null>(null)
