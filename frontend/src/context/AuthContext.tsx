import {
  useEffect,
  useReducer,
  useCallback,
  useRef,
  type ReactNode,
} from 'react'
import { authService } from '../services/authService'
import { AuthContext, type LogoutOptions } from './authContextObject'
import type { AuthState, LoginData, RegisterData, User } from '../types/auth'

// ─── State & Actions ──────────────────────────────────────────────────────────

type Action =
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_USER'; payload: { user: User; token: string } }
  | { type: 'CLEAR_USER' }

function reducer(state: AuthState, action: Action): AuthState {
  switch (action.type) {
    case 'SET_LOADING':
      return { ...state, isLoading: action.payload }
    case 'SET_USER':
      return {
        ...state,
        user: action.payload.user,
        token: action.payload.token,
        isAuthenticated: true,
        isLoading: false,
      }
    case 'CLEAR_USER':
      return { user: null, token: null, isAuthenticated: false, isLoading: false }
    default:
      return state
  }
}

const initialState: AuthState = {
  user: null,
  token: localStorage.getItem('ml_token'),
  isLoading: true,
  isAuthenticated: false,
}

// ─── Provider ─────────────────────────────────────────────────────────────────

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState)
  const isLoggingOutRef = useRef(false)

  // Listen for 401 unauthorized events from API interceptor without full-page reload
  useEffect(() => {
    const handleUnauthorized = () => {
      localStorage.removeItem('ml_token')
      dispatch({ type: 'CLEAR_USER' })
    }
    window.addEventListener('ml:unauthorized', handleUnauthorized)
    return () => window.removeEventListener('ml:unauthorized', handleUnauthorized)
  }, [])

  // Hydrate auth state from stored token on mount
  useEffect(() => {
    const token = localStorage.getItem('ml_token')
    if (!token) {
      dispatch({ type: 'CLEAR_USER' })
      return
    }
    authService
      .getMe()
      .then((user) => {
        const activeToken = user.token || token
        if (user.token && user.token !== token) {
          localStorage.setItem('ml_token', user.token)
        }
        dispatch({ type: 'SET_USER', payload: { user, token: activeToken } })
      })
      .catch(() => {
        localStorage.removeItem('ml_token')
        dispatch({ type: 'CLEAR_USER' })
      })
  }, [])


  const login = useCallback(async (data: LoginData) => {
    isLoggingOutRef.current = false
    const result = await authService.login(data)
    localStorage.setItem('ml_token', result.token)
    dispatch({ type: 'SET_USER', payload: { user: result.user, token: result.token } })
  }, [])

  const register = useCallback(async (data: RegisterData) => {
    isLoggingOutRef.current = false
    const result = await authService.register(data)
    localStorage.setItem('ml_token', result.token)
    dispatch({ type: 'SET_USER', payload: { user: result.user, token: result.token } })
  }, [])

  const logout = useCallback(async (options?: LogoutOptions | unknown) => {
    if (isLoggingOutRef.current) return
    isLoggingOutRef.current = true
    const skipServerCall =
      Boolean(options && typeof options === 'object' && 'skipServerCall' in options && (options as LogoutOptions).skipServerCall === true)
    try {
      if (!skipServerCall) {
        try {
          await authService.logout()
        } catch {
          // Ignore network errors on logout
        }
      }
      localStorage.removeItem('ml_token')
      dispatch({ type: 'CLEAR_USER' })
    } finally {
      isLoggingOutRef.current = false
    }
  }, [])

  return (
    <AuthContext.Provider value={{ ...state, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  )
}
