import { Router } from 'express'
import { verifyToken } from '../middleware/verifyToken'
import { authorizeRoles } from '../middleware/authorizeRoles'
import {
  addAvailability,
  listAvailability,
  editAvailability,
  removeAvailability,
  bookSlot,
  listBookings,
  getBooking,
  patchBooking,
} from '../controllers/scheduling.controller'

const router = Router()
router.use(verifyToken)

// Availability (mentors only: SENIOR/ALUMNI)
router.post('/availability', authorizeRoles('SENIOR', 'ALUMNI'), addAvailability)
router.get('/availability/:mentorId', listAvailability)
router.put('/availability/:id', authorizeRoles('SENIOR', 'ALUMNI'), editAvailability)
router.delete('/availability/:id', authorizeRoles('SENIOR', 'ALUMNI'), removeAvailability)

// Bookings
router.post('/bookings', authorizeRoles('JUNIOR', 'SENIOR', 'ALUMNI'), bookSlot)
router.get('/bookings', listBookings)
router.get('/bookings/:id', getBooking)
router.patch('/bookings/:id', patchBooking)

export default router
