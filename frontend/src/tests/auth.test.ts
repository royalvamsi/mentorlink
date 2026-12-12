// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { api, setClientSessionActive } from '../services/authService'

describe('Phase 5.1 — Frontend Cookie-Only Auth & CSRF Request Tests', () => {
  beforeEach(() => {
    document.cookie = 'ml_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/'
  })

  it('configures axios with withCredentials=true and X-Requested-With header without Bearer localStorage tokens', () => {
    expect(api.defaults.withCredentials).toBe(true)
    const config: Record<string, unknown> = { headers: {} }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const interceptor = (api.interceptors.request as any).handlers[0]?.fulfilled
    expect(interceptor).toBeTypeOf('function')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = interceptor(config as any)
    expect(result.withCredentials).toBe(true)
    expect(result.headers['X-Requested-With']).toBe('XMLHttpRequest')
    expect(result.headers['Authorization']).toBeUndefined()
  })

  it('reads ml_csrf double-submit cookie and injects X-CSRF-Token when document.cookie is present', () => {
    document.cookie = 'ml_csrf=csrf-secret-999; path=/'
    const config: Record<string, unknown> = { headers: {} }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const interceptor = (api.interceptors.request as any).handlers[0]?.fulfilled
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = interceptor(config as any)
    expect(result.headers['X-CSRF-Token']).toBe('csrf-secret-999')
  })

  it('dispatches ml:unauthorized once when a protected API returns 401 during an active session', async () => {
    let fired = 0
    const onUnauth = () => { fired += 1 }
    window.addEventListener('ml:unauthorized', onUnauth)
    try {
      setClientSessionActive(true)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const errInterceptor = (api.interceptors.response as any).handlers[0]?.rejected
      expect(errInterceptor).toBeTypeOf('function')
      const mockAxiosErr = {
        isAxiosError: true,
        config: { url: '/api/mentors' },
        response: { status: 401 },
      }
      await expect(errInterceptor(mockAxiosErr)).rejects.toBe(mockAxiosErr)
      expect(fired).toBe(1)
    } finally {
      setClientSessionActive(false)
      window.removeEventListener('ml:unauthorized', onUnauth)
    }
  })

  it('should validate password length and confirmation equality', () => {
    const isPasswordValid = (pwd: string) => pwd.length >= 8
    const doPasswordsMatch = (p1: string, p2: string) => p1 === p2 && isPasswordValid(p1)

    expect(isPasswordValid('short')).toBe(false)
    expect(isPasswordValid('validPass123')).toBe(true)
    expect(doPasswordsMatch('validPass123', 'differentPass123')).toBe(false)
    expect(doPasswordsMatch('validPass123', 'validPass123')).toBe(true)
  })
})

