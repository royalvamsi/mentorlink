import axios from 'axios'

/**
 * Extracts a user-friendly error message from Axios or unknown errors.
 */
export function getApiErrorMessage(
  err: unknown,
  fallback = 'Something went wrong. Please try again.'
): string {
  if (axios.isAxiosError(err)) {
    const serverMsg = (err.response?.data as { message?: unknown } | undefined)?.message
    if (typeof serverMsg === 'string' && serverMsg.trim().length > 0) {
      return serverMsg
    }
    if (err.message === 'Network Error') {
      return 'Unable to connect to the server. Please check your connection and try again.'
    }
    if (err.message) return err.message
  }
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message
  }
  return fallback
}
