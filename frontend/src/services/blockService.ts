import { api } from './authService'

export interface BlockedUserEntry {
  _id: string
  blockedId: {
    _id: string
    name: string
    role: string
  } | null
  reason?: string
  createdAt: string
}

export const blockService = {
  async list(): Promise<BlockedUserEntry[]> {
    const res = await api.get<{ status: string; data: BlockedUserEntry[] }>('/api/blocks')
    return res.data.data
  },
  async block(targetUserId: string, reason?: string): Promise<void> {
    await api.post(`/api/blocks/${targetUserId}`, reason ? { reason } : {})
  },
  async unblock(targetUserId: string): Promise<void> {
    await api.delete(`/api/blocks/${targetUserId}`)
  },
}
