import { Router } from 'express'
import { createRequest, cancel, accept, reject, end, incoming, sent, active } from '../controllers/mentorship.controller'
import { verifyToken } from '../middleware/verifyToken'
import { authorizeRoles } from '../middleware/authorizeRoles'

const router = Router()

router.use(verifyToken)

// Requests creation & cancellation — only non-admin users can be mentees/mentors
router.post('/request', authorizeRoles('JUNIOR', 'SENIOR', 'ALUMNI'), createRequest)
router.delete('/request/:id', authorizeRoles('JUNIOR', 'SENIOR', 'ALUMNI'), cancel)

// Mentor-only actions (accept, reject, incoming request inbox — ADMIN excluded)
router.put('/request/:id/accept', authorizeRoles('SENIOR', 'ALUMNI'), accept)
router.put('/request/:id/reject', authorizeRoles('SENIOR', 'ALUMNI'), reject)
router.get('/requests', authorizeRoles('SENIOR', 'ALUMNI'), incoming)

// Mentee requests and active relationships
router.get('/sent', sent)
router.get('/active', active)
router.patch('/:id/end', end)

export default router

