import { Post, Comment, type PostCategory } from '../models/Forum'
import { Types, type ClientSession } from 'mongoose'
import { AppError } from '../utils/AppError'
import { withOptionalTransaction } from '../utils/dbTransaction'
import {
  enqueueTransactionalNotification,
  processPendingNotificationOutbox,
} from './notification.service'
import { logger } from '../utils/logger'

export class ForumError extends AppError {
  constructor(statusCode: number, message: string, code?: string) {
    super(statusCode, message, true, code)
    this.name = 'ForumError'
  }
}

const VALID_CATEGORIES: PostCategory[] = [
  'GENERAL',
  'CAREER',
  'ACADEMICS',
  'RESOURCES',
  'EVENTS',
  'HELP',
]
const PAGE_SIZE = 20

/**
 * Collects a comment ID and all nested descendant reply IDs inside the same post
 * so deletion never leaves orphaned replies.
 */
export async function collectDescendantCommentIds(
  rootCommentId: Types.ObjectId,
  postId: Types.ObjectId,
  session?: ClientSession | null
): Promise<Types.ObjectId[]> {
  const allIds: Types.ObjectId[] = [rootCommentId]
  let frontier: Types.ObjectId[] = [rootCommentId]

  while (frontier.length > 0) {
    const query = Comment.find({
      postId,
      parentCommentId: { $in: frontier },
    })
      .select('_id')
      .lean()
    if (session) query.session(session)
    const children = await query
    if (!children.length) break
    const childIds = children.map((c) => c._id as Types.ObjectId)
    allIds.push(...childIds)
    frontier = childIds
  }

  return allIds
}

// ─── Posts ────────────────────────────────────────────────────────────────────

export async function getPosts(opts: { category?: string; search?: string; page?: number }) {
  const { category, search } = opts
  const page = Number.isFinite(opts.page) && (opts.page ?? 0) >= 1 ? Math.floor(opts.page!) : 1
  const filter: Record<string, unknown> = {}
  if (category) {
    if (!VALID_CATEGORIES.includes(category as PostCategory)) {
      throw new ForumError(400, `category must be one of: ${VALID_CATEGORIES.join(', ')}`)
    }
    filter['category'] = category
  }
  if (search && search.trim()) filter['$text'] = { $search: search.trim() }
  const skip = (page - 1) * PAGE_SIZE
  const [posts, total] = await Promise.all([
    Post.find(filter)
      .populate('authorId', 'name role')
      .sort({ pinned: -1, createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(PAGE_SIZE)
      .lean(),
    Post.countDocuments(filter),
  ])
  return { posts, total, page, totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)) }
}

export async function getPostById(id: string) {
  if (!Types.ObjectId.isValid(id)) {
    throw new ForumError(400, 'Invalid post ID', 'INVALID_ID')
  }
  const post = await Post.findByIdAndUpdate(
    id,
    { $inc: { viewCount: 1 } },
    { returnDocument: 'after' }
  )
    .populate('authorId', 'name role')
    .lean()
  if (!post) throw new ForumError(404, 'Post not found')
  return post
}

export async function createPost(
  authorId: string,
  title: string,
  body: string,
  category: string,
  tags: string[]
) {
  if (!title || !title.trim() || !body || !body.trim()) {
    throw new ForumError(400, 'Title and body are required')
  }
  const resolvedCategory = (category || 'GENERAL') as PostCategory
  if (!VALID_CATEGORIES.includes(resolvedCategory)) {
    throw new ForumError(400, `category must be one of: ${VALID_CATEGORIES.join(', ')}`)
  }
  const post = await Post.create({
    authorId: new Types.ObjectId(authorId),
    title: title.trim(),
    body: body.trim(),
    category: resolvedCategory,
    tags: Array.isArray(tags) ? tags : [],
  })
  return Post.findById((post as { _id: Types.ObjectId })._id)
    .populate('authorId', 'name role')
    .lean()
}

export async function updatePost(
  id: string,
  authorId: string,
  userRole: string,
  updates: { title?: string; body?: string; category?: string; tags?: string[] }
) {
  if (!Types.ObjectId.isValid(id)) {
    throw new ForumError(400, 'Invalid post ID', 'INVALID_ID')
  }
  const post = await Post.findById(id)
  if (!post) throw new ForumError(404, 'Post not found')
  if (post.authorId.toString() !== authorId && userRole !== 'ADMIN') {
    throw new ForumError(403, 'Forbidden')
  }
  if (post.locked && userRole !== 'ADMIN') {
    throw new ForumError(400, 'Post is locked')
  }
  if (updates.title && updates.title.trim()) post.title = updates.title.trim()
  if (updates.body && updates.body.trim()) post.body = updates.body.trim()
  if (updates.category) {
    if (!VALID_CATEGORIES.includes(updates.category as PostCategory)) {
      throw new ForumError(400, `category must be one of: ${VALID_CATEGORIES.join(', ')}`)
    }
    post.category = updates.category as PostCategory
  }
  if (updates.tags) post.tags = updates.tags
  await post.save()
  return post
}

export async function deletePost(id: string, userId: string, userRole: string) {
  if (!Types.ObjectId.isValid(id)) {
    throw new ForumError(400, 'Invalid post ID', 'INVALID_ID')
  }
  await withOptionalTransaction(async (session) => {
    const query = Post.findById(id)
    if (session) query.session(session)
    const post = await query
    if (!post) throw new ForumError(404, 'Post not found')
    if (post.authorId.toString() !== userId && userRole !== 'ADMIN') {
      throw new ForumError(403, 'Forbidden')
    }
    await post.deleteOne(session ? { session } : undefined)
    await Comment.deleteMany({ postId: post._id }, session ? { session } : undefined)
  })
}

export async function toggleUpvotePost(id: string, userId: string) {
  if (!Types.ObjectId.isValid(id)) {
    throw new ForumError(400, 'Invalid post ID', 'INVALID_ID')
  }
  if (!Types.ObjectId.isValid(userId)) {
    throw new ForumError(400, 'Invalid user ID', 'INVALID_ID')
  }
  const oid = new Types.ObjectId(userId)

  // Atomic toggle prevents concurrent double-vote / lost-update races
  const added = await Post.findOneAndUpdate(
    { _id: id, upvotes: { $ne: oid } },
    { $addToSet: { upvotes: oid } },
    { returnDocument: 'after' }
  )
  if (added) {
    return { upvotes: added.upvotes.length, upvoted: true }
  }

  const removed = await Post.findOneAndUpdate(
    { _id: id, upvotes: oid },
    { $pull: { upvotes: oid } },
    { returnDocument: 'after' }
  )
  if (!removed) {
    throw new ForumError(404, 'Post not found')
  }
  return { upvotes: removed.upvotes.length, upvoted: false }
}

export async function togglePinPost(id: string) {
  if (!Types.ObjectId.isValid(id)) {
    throw new ForumError(400, 'Invalid post ID', 'INVALID_ID')
  }
  const post = await Post.findById(id)
  if (!post) throw new ForumError(404, 'Post not found')
  post.pinned = !post.pinned
  await post.save()
  return post
}

export async function toggleLockPost(id: string) {
  if (!Types.ObjectId.isValid(id)) {
    throw new ForumError(400, 'Invalid post ID', 'INVALID_ID')
  }
  const post = await Post.findById(id)
  if (!post) throw new ForumError(404, 'Post not found')
  post.locked = !post.locked
  await post.save()
  return post
}

// ─── Comments ────────────────────────────────────────────────────────────────

export async function getComments(postId: string) {
  if (!Types.ObjectId.isValid(postId)) {
    throw new ForumError(400, 'Invalid post ID', 'INVALID_ID')
  }
  return Comment.find({ postId: new Types.ObjectId(postId) })
    .populate('authorId', 'name role')
    .sort({ createdAt: 1, _id: 1 })
    .lean()
}

export async function addComment(
  postId: string,
  authorId: string,
  body: string,
  parentCommentId?: string
) {
  if (!Types.ObjectId.isValid(postId)) {
    throw new ForumError(400, 'Invalid post ID', 'INVALID_ID')
  }
  if (!body || !body.trim()) {
    throw new ForumError(400, 'Comment body is required')
  }
  if (parentCommentId && !Types.ObjectId.isValid(parentCommentId)) {
    throw new ForumError(400, 'Invalid parentCommentId', 'INVALID_ID')
  }

  let notifyCount = 0
  const { result: createdId } = await withOptionalTransaction(async (session) => {
    const postQuery = Post.findById(postId)
    if (session) postQuery.session(session)
    const post = await postQuery
    if (!post) throw new ForumError(404, 'Post not found')
    if (post.locked) throw new ForumError(400, 'Post is locked')

    let parentAuthorId: string | undefined
    if (parentCommentId) {
      const parentQuery = Comment.findById(parentCommentId).lean()
      if (session) parentQuery.session(session)
      const parent = await parentQuery
      if (!parent) throw new ForumError(404, 'Parent comment not found')
      if (parent.postId.toString() !== postId) {
        throw new ForumError(400, 'Parent comment does not belong to this post')
      }
      parentAuthorId = parent.authorId.toString()
    }

    const docs = await Comment.create(
      [
        {
          postId: post._id,
          authorId: new Types.ObjectId(authorId),
          body: body.trim(),
          parentCommentId: parentCommentId ? new Types.ObjectId(parentCommentId) : undefined,
        },
      ],
      session ? { session } : undefined
    )
    const comment = docs[0]!

    await Post.updateOne(
      { _id: post._id },
      { $inc: { commentCount: 1 } },
      session ? { session } : undefined
    )

    const recipients = new Set<string>()
    if (post.authorId.toString() !== authorId) recipients.add(post.authorId.toString())
    if (parentAuthorId && parentAuthorId !== authorId) recipients.add(parentAuthorId)

    for (const targetId of recipients) {
      await enqueueTransactionalNotification(
        targetId,
        'FORUM_REPLY',
        'New Forum Reply',
        `Someone replied to "${post.title}".`,
        `/forum/${post.id}`,
        { postId: post.id, commentId: comment.id },
        { dedupeKey: `forum_reply:${comment.id}:${targetId}`, session }
      )
      notifyCount += 1
    }

    return comment._id as Types.ObjectId
  })

  if (notifyCount > 0) {
    await processPendingNotificationOutbox().catch((err) =>
      logger.error('[Forum] Outbox dispatch failed on addComment', { error: err })
    )
  }

  return Comment.findById(createdId).populate('authorId', 'name role').lean()
}

export async function deleteComment(id: string, userId: string, userRole: string) {
  if (!Types.ObjectId.isValid(id)) {
    throw new ForumError(400, 'Invalid comment ID', 'INVALID_ID')
  }

  await withOptionalTransaction(async (session) => {
    const query = Comment.findById(id)
    if (session) query.session(session)
    const comment = await query
    if (!comment) throw new ForumError(404, 'Comment not found')
    if (comment.authorId.toString() !== userId && userRole !== 'ADMIN') {
      throw new ForumError(403, 'Forbidden')
    }

    const idsToDelete = await collectDescendantCommentIds(
      comment._id as Types.ObjectId,
      comment.postId,
      session
    )
    const deleteRes = await Comment.deleteMany(
      { _id: { $in: idsToDelete } },
      session ? { session } : undefined
    )

    const postQuery = Post.findById(comment.postId)
    if (session) postQuery.session(session)
    const post = await postQuery
    if (post) {
      post.commentCount = Math.max(0, (post.commentCount ?? 0) - deleteRes.deletedCount)
      await post.save(session ? { session } : undefined)
    }
  })
}
