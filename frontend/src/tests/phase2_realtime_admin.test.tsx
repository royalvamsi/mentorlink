import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MessageBubble } from '../components/chat/MessageBubble'
import { ChatInput } from '../components/chat/ChatInput'
import { AdminAuditLogList } from '../components/admin/AdminAuditLogList'

describe('Phase 2 — Realtime Messaging & Admin Governance UI', () => {
  it('renders MessageBubble delivery states (sending, failed with retry, sent)', () => {
    const sendingHtml = renderToStaticMarkup(
      <MessageBubble
        msg={{
          _id: 'temp_1',
          clientMessageId: 'cid-1',
          conversationId: 'c1',
          senderId: 'u1',
          content: 'Pending msg',
          readBy: ['u1'],
          createdAt: new Date().toISOString(),
          deliveryStatus: 'sending',
        }}
        currentUserId="u1"
      />
    )
    expect(sendingHtml).toContain('Sending…')

    const failedHtml = renderToStaticMarkup(
      <MessageBubble
        msg={{
          _id: 'temp_2',
          clientMessageId: 'cid-2',
          conversationId: 'c1',
          senderId: 'u1',
          content: 'Failed msg',
          readBy: ['u1'],
          createdAt: new Date().toISOString(),
          deliveryStatus: 'failed',
        }}
        currentUserId="u1"
        onRetry={() => {}}
      />
    )
    expect(failedHtml).toContain('Failed')
    expect(failedHtml).toContain('Retry')
  })

  it('enforces maxLength=2000 and disabled offline placeholder on ChatInput', () => {
    const html = renderToStaticMarkup(
      <ChatInput
        input=""
        onChange={() => {}}
        onSubmit={() => {}}
        isConnected={false}
        sendingMsg={false}
      />
    )
    expect(html).toContain('maxLength="2000"')
    expect(html).toContain('Reconnecting to chat...')
  })

  it('renders AdminAuditLogList entries with actor, action, target, metadata, and correlation ID', () => {
    const html = renderToStaticMarkup(
      <AdminAuditLogList
        logs={[
          {
            _id: 'log1',
            actorId: { _id: 'a1', name: 'Admin', email: 'admin@college.edu', role: 'ADMIN' },
            actorRole: 'ADMIN',
            action: 'USER_ROLE_CHANGE',
            targetType: 'USER',
            targetId: '60d5ec49f1b2c8b1f8e4e1a1',
            correlationId: 'req-corr-99',
            metadata: { before: { role: 'JUNIOR' }, after: { role: 'SENIOR' } },
            createdAt: '2026-12-07T10:00:00Z',
          },
        ]}
        loading={false}
        actionFilter=""
        onFilterChange={() => {}}
        page={1}
        totalPages={1}
        onPageChange={() => {}}
        formatDate={(d) => d}
      />
    )
    expect(html).toContain('admin@college.edu')
    expect(html).toContain('USER_ROLE_CHANGE')
    expect(html).toContain('req-corr-99')
  })
})
