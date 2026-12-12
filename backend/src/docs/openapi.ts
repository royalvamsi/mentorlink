import { Router, Request, Response } from 'express'

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'MentorLink API',
    version: '1.0.0',
    description: 'Production REST API for MentorLink — Academic and Career Mentorship Platform connecting Juniors, Seniors, Alumni, and Campus Administrators.',
    contact: {
      name: 'MentorLink Platform Team',
      email: 'support@mentorlink.edu',
    },
  },
  servers: [
    {
      url: 'http://localhost:5000',
      description: 'Local Development Server',
    },
  ],
  components: {
    securitySchemes: {
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Standard JSON Web Token passed in Authorization header: Bearer <token>',
      },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        properties: {
          status: { type: 'string', example: 'error' },
          code: { type: 'string', example: 'BAD_REQUEST' },
          message: { type: 'string', example: 'Detailed error message' },
          requestId: { type: 'string', example: 'a1b2c3d4-...' },
        },
      },
      User: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          email: { type: 'string' },
          role: { type: 'string', enum: ['JUNIOR', 'SENIOR', 'ALUMNI', 'ADMIN'] },
          department: { type: 'string' },
          bio: { type: 'string' },
          skills: { type: 'array', items: { type: 'string' } },
          interests: { type: 'array', items: { type: 'string' } },
          isActive: { type: 'boolean' },
        },
      },
      Booking: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          mentorId: { type: 'string' },
          menteeId: { type: 'string' },
          startTime: { type: 'string', format: 'date-time' },
          endTime: { type: 'string', format: 'date-time' },
          status: { type: 'string', enum: ['PENDING', 'CONFIRMED', 'CANCELLED', 'COMPLETED', 'NO_SHOW'] },
          notes: { type: 'string' },
        },
      },
      Conversation: {
        type: 'object',
        properties: {
          _id: { type: 'string' },
          participants: { type: 'array', items: { $ref: '#/components/schemas/User' } },
          lastMessage: { type: 'string' },
          lastMessageAt: { type: 'string', format: 'date-time' },
        },
      },
      Message: {
        type: 'object',
        properties: {
          _id: { type: 'string' },
          conversationId: { type: 'string' },
          senderId: { type: 'string' },
          content: { type: 'string' },
          readBy: { type: 'array', items: { type: 'string' } },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      SharedFile: {
        type: 'object',
        properties: {
          _id: { type: 'string' },
          uploaderId: { type: 'string' },
          originalName: { type: 'string' },
          storedName: { type: 'string' },
          category: { type: 'string', enum: ['RESUME', 'PROJECT', 'STUDY_MATERIAL', 'ASSIGNMENT', 'OTHER'] },
          size: { type: 'integer' },
          downloadCount: { type: 'integer' },
        },
      },
    },
  },
  paths: {
    '/api/health': {
      get: {
        summary: 'System health probe',
        tags: ['System'],
        responses: {
          200: {
            description: 'Backend server is healthy and operational',
          },
        },
      },
    },
    '/api/auth/register': {
      post: {
        summary: 'Register a new user',
        tags: ['Authentication'],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'email', 'password', 'role'],
                properties: {
                  name: { type: 'string' },
                  email: { type: 'string' },
                  password: { type: 'string', minLength: 8 },
                  role: { type: 'string', enum: ['JUNIOR', 'SENIOR', 'ALUMNI'] },
                  department: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'User successfully registered' },
          400: { description: 'Validation error or email already taken' },
        },
      },
    },
    '/api/auth/login': {
      post: {
        summary: 'Log in with email and password',
        tags: ['Authentication'],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  email: { type: 'string' },
                  password: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Successfully authenticated, returns JWT and safe user' },
          401: { description: 'Invalid credentials or account suspended' },
        },
      },
    },
    '/api/auth/logout': {
      post: {
        summary: 'Server-side logout and session invalidation',
        tags: ['Authentication'],
        security: [{ BearerAuth: [] }],
        responses: {
          200: { description: 'Logged out successfully, tokenVersion bumped and WebSockets terminated' },
        },
      },
    },
    '/api/auth/forgot-password': {
      post: {
        summary: 'Request password reset instructions via email',
        tags: ['Authentication'],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email'],
                properties: {
                  email: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Password reset email dispatched' },
        },
      },
    },
    '/api/auth/reset-password': {
      post: {
        summary: 'Reset password with secure token',
        tags: ['Authentication'],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['token', 'password'],
                properties: {
                  token: { type: 'string' },
                  password: { type: 'string', minLength: 8 },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Password reset successful, old sessions invalidated' },
          400: { description: 'Invalid or expired reset token' },
        },
      },
    },
    '/api/mentors': {
      get: {
        summary: 'List and filter active mentors (SENIOR/ALUMNI) with real ratings & open slot counts',
        tags: ['Mentorship'],
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'role', in: 'query', required: false, schema: { type: 'string', enum: ['SENIOR', 'ALUMNI'] } },
          { name: 'search', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'skills', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'department', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'page', in: 'query', required: false, schema: { type: 'integer', default: 1 } },
        ],
        responses: {
          200: { description: 'Paginated list of active mentors' },
        },
      },
    },
    '/api/mentorships/{id}/end': {
      patch: {
        summary: 'End an active mentorship relationship cleanly while preserving history',
        tags: ['Mentorship'],
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Mentorship ended and counterparty notified' },
          400: { description: 'Already ended or invalid ID' },
          403: { description: 'Not a participant or ADMIN' },
        },
      },
    },
    '/api/chat/conversations': {
      get: {
        summary: 'List direct message conversations for current user',
        tags: ['Chat'],
        security: [{ BearerAuth: [] }],
        responses: {
          200: { description: 'User conversations' },
        },
      },
    },
    '/api/chat/conversations/{id}/messages': {
      get: {
        summary: 'Get paginated message history (or delta after timestamp) for a conversation',
        tags: ['Chat'],
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'page', in: 'query', required: false, schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', required: false, schema: { type: 'integer', default: 30, maximum: 100 } },
          { name: 'after', in: 'query', required: false, schema: { type: 'string', format: 'date-time' } },
          { name: 'afterId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Message history' },
          403: { description: 'Access denied: caller is not a conversation participant' },
        },
      },
    },
    '/api/chat/unread': {
      get: {
        summary: 'Get unread message counts across all conversations via MongoDB aggregation',
        tags: ['Chat'],
        security: [{ BearerAuth: [] }],
        responses: {
          200: { description: 'Unread counts dictionary keyed by conversation ID' },
        },
      },
    },
    '/api/scheduling/slots': {
      post: {
        summary: 'Create an availability slot (Mentor only)',
        tags: ['Scheduling'],
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['startTime', 'endTime'],
                properties: {
                  startTime: { type: 'string', format: 'date-time' },
                  endTime: { type: 'string', format: 'date-time' },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Slot created' },
          409: { description: 'Overlapping slot' },
        },
      },
    },
    '/api/scheduling/bookings': {
      post: {
        summary: 'Book an open availability slot',
        tags: ['Scheduling'],
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['availabilityId'],
                properties: {
                  availabilityId: { type: 'string' },
                  notes: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Session booked and confirmed, emails dispatched' },
          409: { description: 'Slot already booked' },
        },
      },
    },
    '/api/files/upload': {
      post: {
        summary: 'Upload file to persistent S3-compatible or local storage',
        tags: ['Files'],
        security: [{ BearerAuth: [] }],
        responses: {
          201: { description: 'File uploaded and persisted' },
          400: { description: 'Invalid file type or metadata' },
          413: { description: 'File exceeds 10 MB limit' },
        },
      },
    },
    '/api/files/{id}/ticket': {
      post: {
        summary: 'Generate single-use 60-second download ticket',
        tags: ['Files'],
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Short-lived download ticket generated' },
          403: { description: 'Access denied to private file' },
        },
      },
    },
    '/api/files/download/{id}': {
      get: {
        summary: 'Download file via single-use ticket or Bearer header',
        tags: ['Files'],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ticket', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'File binary stream' },
          401: { description: 'Invalid, expired, or consumed ticket' },
        },
      },
    },
    '/api/admin/users': {
      get: {
        summary: 'List all users with roles and status (Admin only)',
        tags: ['Admin'],
        security: [{ BearerAuth: [] }],
        responses: {
          200: { description: 'All users' },
          403: { description: 'Admin role required' },
        },
      },
    },
    '/api/admin/users/{id}/status': {
      patch: {
        summary: 'Suspend or reactivate user account (Admin only, audited)',
        tags: ['Admin'],
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['isActive'],
                properties: { isActive: { type: 'boolean' } },
              },
            },
          },
        },
        responses: {
          200: { description: 'Account status updated, sessions invalidated, AuditLog recorded' },
          400: { description: 'Self-suspension or last active admin blocked' },
        },
      },
    },
    '/api/admin/users/{id}/role': {
      patch: {
        summary: 'Update user role (Admin only, concurrency-safe & audited)',
        tags: ['Admin'],
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Role updated, sessions revoked, AuditLog recorded' },
          400: { description: 'Self-demotion or last active admin demotion blocked' },
        },
      },
    },
    '/api/admin/audit-logs': {
      get: {
        summary: 'Retrieve paginated immutable administrative audit logs (Admin only)',
        tags: ['Admin'],
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'action', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'page', in: 'query', required: false, schema: { type: 'integer', default: 1 } },
          { name: 'pageSize', in: 'query', required: false, schema: { type: 'integer', default: 25 } },
        ],
        responses: {
          200: { description: 'Paginated audit log entries' },
          403: { description: 'Admin role required' },
        },
      },
    },
  },
}

export const docsRouter = Router()

// OpenAPI JSON Schema Endpoint
docsRouter.get('/openapi.json', (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'application/json')
  res.json(openApiSpec)
})

// Externalized Swagger UI init script (avoids 'unsafe-inline' under Helmet CSP)
docsRouter.get('/swagger-init.js', (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8')
  res.send(`window.addEventListener('DOMContentLoaded', function () {
  window.ui = SwaggerUIBundle({
    url: '/api/docs/openapi.json',
    dom_id: '#swagger-ui',
    deepLinking: true,
    presets: [
      SwaggerUIBundle.presets.apis,
      SwaggerUIBundle.SwaggerUIStandalonePreset
    ],
    layout: 'BaseLayout'
  });
});`)
})

// Interactive Swagger UI using CDN bundle with explicit route-scoped CSP
docsRouter.get('/', (_req: Request, res: Response) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' https://unpkg.com; style-src 'self' 'unsafe-inline' https://unpkg.com; img-src 'self' data: https://unpkg.com; connect-src 'self';"
  )
  res.setHeader('Content-Type', 'text/html')
  res.send(`
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>MentorLink API Documentation</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui.css" />
  <link rel="icon" type="image/png" href="https://unpkg.com/swagger-ui-dist@5.11.0/favicon-32x32.png" />
  <style>
    body { margin: 0; background: #fafafa; font-family: sans-serif; }
    .topbar { display: none !important; }
    .swagger-ui .info { margin: 25px 0 !important; }
  </style>
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui-bundle.js"></script>
  <script src="/api/docs/swagger-init.js"></script>
</body>
</html>
`)
})
