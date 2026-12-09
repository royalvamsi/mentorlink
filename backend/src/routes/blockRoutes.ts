import { Router, Request, Response, NextFunction } from 'express'
import { verifyToken } from '../middleware/verifyToken'
import {
  blockUser,
  unblockUser,
  listBlockedUsers,
  BlockServiceError,
} from '../services/block.service'

const router = Router()
router.use(verifyToken)

function handleBlockErr(err: unknown, res: Response, next: NextFunction): void {
  if (err instanceof BlockServiceError) {
    res.status(err.statusCode).json({ status: 'error', message: err.message })
    return
  }
  next(err)
}

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const blocks = await listBlockedUsers(req.user!.userId)
    res.status(200).json({ status: 'success', data: blocks })
  } catch (err) {
    handleBlockErr(err, res, next)
  }
})

router.post('/:targetUserId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { reason } = req.body as { reason?: string }
    const block = await blockUser(
      req.user!.userId,
      req.user!.role,
      req.params['targetUserId'] as string,
      reason,
      req.id
    )
    res.status(201).json({ status: 'success', data: block })
  } catch (err) {
    handleBlockErr(err, res, next)
  }
})

router.delete('/:targetUserId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await unblockUser(
      req.user!.userId,
      req.user!.role,
      req.params['targetUserId'] as string,
      req.id
    )
    res.status(200).json({ status: 'success', data })
  } catch (err) {
    handleBlockErr(err, res, next)
  }
})

export default router
