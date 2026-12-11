import { Schema, model, Document } from 'mongoose'
import { hashPassword, comparePassword } from '../utils/passwordHash'
import { UserRole, USER_ROLES } from '../types/auth.types'

// ─── Document Interface ───────────────────────────────────────────────────────

export interface IUser extends Document {
  name: string
  email: string
  password: string
  role: UserRole
  /** When false the account is suspended — all authenticated requests will be rejected. */
  isActive: boolean
  /**
   * Monotonically increasing counter embedded in every JWT.
   * Incrementing this field instantly invalidates all previously issued tokens
   * (role changes, account suspension) without needing a server-side blocklist.
   */
  tokenVersion: number
  passwordResetToken?: string
  passwordResetExpires?: Date
  createdAt: Date
  updatedAt: Date
  /** Instance method: compares a plain-text password against the stored hash. */
  comparePassword(candidate: string): Promise<boolean>
}

// ─── Schema ───────────────────────────────────────────────────────────────────

const userSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters'],
      maxlength: [80, 'Name must be at most 80 characters'],
    },

    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      trim: true,
      lowercase: true, // normalises on save
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Invalid email format'],
    },

    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: [8, 'Password must be at least 8 characters'],
      select: false, // never returned in queries unless explicitly requested
    },

    passwordResetToken: {
      type: String,
      select: false,
    },

    passwordResetExpires: {
      type: Date,
      select: false,
    },

    role: {
      type: String,
      enum: {
        values: USER_ROLES,
        message: `Role must be one of: ${USER_ROLES.join(', ')}`,
      },
      required: [true, 'Role is required'],
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    tokenVersion: {
      type: Number,
      default: 0,
      select: false, // never returned in API responses
    },
  },
  {
    timestamps: true, // adds createdAt and updatedAt automatically
  }
)

// ─── Pre-save Hook: Hash Password ─────────────────────────────────────────────

userSchema.pre<IUser>('save', async function () {
  // Only hash when the password field is new or modified
  if (!this.isModified('password')) return

  this.password = await hashPassword(this.password)
})

// ─── Instance Method: Compare Password ───────────────────────────────────────

userSchema.methods.comparePassword = function (
  candidate: string
): Promise<boolean> {
  return comparePassword(candidate, this.password)
}

// ─── Indexes ─────────────────────────────────────────────────────────────────

// email is already indexed by `unique: true`
// Compound index for role-based queries, discovery, and matching
userSchema.index({ role: 1, isActive: 1 })

// ─── Model ───────────────────────────────────────────────────────────────────

const User = model<IUser>('User', userSchema)

export default User
