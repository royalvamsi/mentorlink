import { Request, Response, NextFunction } from 'express'
import { getMentors, getMentorById } from '../services/mentor.service'

export async function listMentors(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { search, skills, department, role, page, limit } = req.query
    const result = await getMentors({
      search: typeof search === 'string' ? search : undefined,
      skills:
        typeof skills === 'string' && skills.trim()
          ? skills.split(',').map((s) => s.trim()).filter(Boolean)
          : undefined,
      department: typeof department === 'string' ? department : undefined,
      role: typeof role === 'string' ? role : undefined,
      page: page ? parseInt(String(page), 10) : undefined,
      limit: limit ? parseInt(String(limit), 10) : undefined,
      viewerId: req.user?.userId,
    })
    res.status(200).json({ status: 'success', data: result })
  } catch (err) {
    next(err)
  }
}

export async function getMentor(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getMentorById(req.params['id'] as string, req.user?.userId)
    res.status(200).json({ status: 'success', data })
  } catch (err) {
    next(err)
  }
}
