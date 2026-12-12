import { createContext } from 'react'
import type { AuthState, LoginData, RegisterData } from '../types/auth'

export interface LogoutOptions {
  skipServerCall?: boolean
}

export interface AuthContextValue extends AuthState {
  login: (data: LoginData) => Promise<void>
  register: (data: RegisterData) => Promise<void>
  logout: (options?: LogoutOptions | unknown) => Promise<void> | void
}

export const AuthContext = createContext<AuthContextValue | null>(null)
