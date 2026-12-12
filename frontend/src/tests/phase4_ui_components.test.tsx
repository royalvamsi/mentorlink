import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { ErrorAlert, EmptyState } from '../components/ui/StatusStates'
import { ErrorBoundary } from '../components/ui/ErrorBoundary'
import { ChatInput } from '../components/chat/ChatInput'
import { getApiErrorMessage } from '../utils/errors'

describe('Phase 4 — UI Primitives, Error Handling, and Accessibility', () => {
  it('renders accessible ConfirmDialog with role="dialog" and aria-modal="true"', () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog
        open={true}
        title="Delete Goal"
        message="This cannot be undone."
        confirmLabel="Delete Goal"
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    )
    expect(html).toContain('role="dialog"')
    expect(html).toContain('aria-modal="true"')
    expect(html).toContain('Delete Goal')
    expect(html).toContain('This cannot be undone.')
  })

  it('renders ErrorAlert with role="alert" and optional retry button', () => {
    const html = renderToStaticMarkup(
      <ErrorAlert message="Unable to connect" onRetry={() => {}} />
    )
    expect(html).toContain('role="alert"')
    expect(html).toContain('Unable to connect')
    expect(html).toContain('Retry')
  })

  it('renders EmptyState and ErrorBoundary children safely', () => {
    const html = renderToStaticMarkup(
      <ErrorBoundary>
        <EmptyState
          icon={<span>*</span>}
          title="No open slots"
          description="Check back later."
        />
      </ErrorBoundary>
    )
    expect(html).toContain('No open slots')
    expect(html).toContain('Check back later.')
  })

  it('renders optional file attachment control inside ChatInput when enabled', () => {
    const html = renderToStaticMarkup(
      <ChatInput
        input=""
        onChange={() => {}}
        onSubmit={() => {}}
        isConnected={true}
        sendingMsg={false}
        onAttachFile={() => {}}
      />
    )
    expect(html).toContain('aria-label="Attach and share file"')
    expect(html).toContain('type="file"')
  })

  it('extracts readable fallback and Error messages from getApiErrorMessage', () => {
    expect(getApiErrorMessage(new Error('Request timed out'))).toBe('Request timed out')
    expect(getApiErrorMessage(null, 'Custom fallback')).toBe('Custom fallback')
  })
})
