import axios from 'axios'
import type {
  AuthResponse,
  LoginData,
  MeResponse,
  RegisterData,
  SessionResponse,
  User,
  ForgotPasswordData,
  ForgotPasswordResponse,
  ResetPasswordData,
  ResetPasswordResponse,
} from '../types/auth'

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:5000'

let clientSessionActive = false

export function setClientSessionActive(active: boolean): void {
  clientSessionActive = active
}

export function getCookieValue(name: string): string | undefined {
  if (typeof document === 'undefined' || !document.cookie) return undefined
  for (const part of document.cookie.split(';')) {
    const [k, ...rest] = part.trim().split('=')
    if (k === name) {
      const value = rest.join('=').trim()
      return value ? decodeURIComponent(value) : undefined
    }
  }
  return undefined
}

const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
  headers: {
    'X-Requested-With': 'XMLHttpRequest',
  },
})

// Attach double-submit CSRF token and AJAX marker on every request (never read/store JWT in localStorage)
api.interceptors.request.use((config) => {
  config.withCredentials = true
  config.headers['X-Requested-With'] = 'XMLHttpRequest'
  const csrfToken = getCookieValue('ml_csrf')
  if (csrfToken) {
    config.headers['X-CSRF-Token'] = csrfToken
  }
  return config
})

// Auto-logout on 401 — clears in-memory session state and returns user to login
api.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      const url = error.config?.url ?? ''
      const isAuthAction =
        url.includes('/api/auth/login') ||
        url.includes('/api/auth/register') ||
        url.includes('/api/auth/session') ||
        url.includes('/api/auth/forgot-password') ||
        url.includes('/api/auth/reset-password')

      if (!isAuthAction && clientSessionActive) {
        clientSessionActive = false
        window.dispatchEvent(new Event('ml:unauthorized'))
      }
    }
    return Promise.reject(error)
  }
)

export const authService = {
  async register(data: RegisterData): Promise<AuthResponse['data']> {
    const res = await api.post<AuthResponse>('/api/auth/register', data)
    clientSessionActive = true
    return res.data.data
  },

  async login(data: LoginData): Promise<AuthResponse['data']> {
    const res = await api.post<AuthResponse>('/api/auth/login', data)
    clientSessionActive = true
    return res.data.data
  },

  async getSession(): Promise<{ authenticated: boolean; user: User | null }> {
    const res = await api.get<SessionResponse>('/api/auth/session')
    clientSessionActive = Boolean(res.data.data.authenticated && res.data.data.user)
    return res.data.data
  },

  async getMe(): Promise<User & { token?: string }> {
    const res = await api.get<MeResponse>('/api/auth/me')
    clientSessionActive = true
    return res.data.data
  },


  async forgotPassword(data: ForgotPasswordData): Promise<ForgotPasswordResponse> {
    const res = await api.post<ForgotPasswordResponse>('/api/auth/forgot-password', data)
    return res.data
  },

  async resetPassword(data: ResetPasswordData): Promise<ResetPasswordResponse> {
    const res = await api.post<ResetPasswordResponse>('/api/auth/reset-password', data)
    return res.data
  },

  async logout(): Promise<void> {
    try {
      await api.post('/api/auth/logout')
    } catch {
      // Best-effort server notification
    }
  },

  async getDeletionStatus(): Promise<{ _id: string; status: string; reason?: string; requestedAt: string } | null> {
    const res = await api.get<{
      status: string
      data: { _id: string; status: string; reason?: string; requestedAt: string } | null
    }>('/api/auth/deletion-request')
    return res.data.data
  },

  async requestDeletion(reason?: string): Promise<{ _id: string; status: string; requestedAt: string }> {
    const res = await api.post<{
      status: string
      data: { _id: string; status: string; requestedAt: string }
    }>('/api/auth/deletion-request', { reason })
    return res.data.data
  },

  async cancelDeletion(): Promise<void> {
    await api.delete('/api/auth/deletion-request')
  },
}

export { api }

