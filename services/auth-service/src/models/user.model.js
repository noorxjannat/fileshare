import bcrypt from 'bcrypt';
import crypto from 'node:crypto';
import mongoose from 'mongoose';

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const MIN_PASSWORD_LENGTH = 8;
const SALT_ROUNDS = Number.parseInt(process.env.BCRYPT_SALT_ROUNDS, 10) || 10;
const BCRYPT_HASH_RE = /^\$2[aby]\$\d{2}\$/;

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required.'],
      trim: true,
      minlength: [1, 'Name cannot be empty.'],
      maxlength: [100, 'Name must be at most 100 characters.'],
    },
    // Kept hidden temporarily so legacy username-based records can authenticate
    // until the migration script copies username into name and removes username.
    username: {
      type: String,
      select: false,
    },
    email: {
      type: String,
      required: [true, 'Email is required.'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [EMAIL_REGEX, 'Please provide a valid email address.'],
    },
    password: {
      type: String,
      required: [true, 'Password is required.'],
      minlength: [MIN_PASSWORD_LENGTH, `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`],
      select: false,
    },
    role: {
      type: String,
      enum: ['user', 'admin'],
      default: 'user',
      required: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'users',
    toJSON: {
      transform(_doc, ret) {
        ret.id = ret._id.toString();
        delete ret._id;
        delete ret.__v;
        delete ret.password;
        delete ret.username;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret) {
        delete ret.password;
        delete ret.username;
        delete ret.__v;
        return ret;
      },
    },
  }
);

userSchema.pre('validate', function setLegacyName() {
  if (!this.name && this.username) this.name = this.username;
});

userSchema.pre('save', async function hashModifiedPassword() {
  if (!this.isModified('password')) return;
  this.password = await bcrypt.hash(this.password, SALT_ROUNDS);
});

userSchema.methods.comparePassword = async function comparePassword(candidatePassword) {
  if (typeof candidatePassword !== 'string' || typeof this.password !== 'string') return false;

  if (BCRYPT_HASH_RE.test(this.password)) {
    return bcrypt.compare(candidatePassword, this.password);
  }

  // Backward compatibility for users created by the original auth service,
  // which stored an unsalted SHA-256 digest. Successful login upgrades the hash.
  if (/^[a-f0-9]{64}$/i.test(this.password)) {
    const candidateDigest = crypto.createHash('sha256').update(candidatePassword).digest();
    const storedDigest = Buffer.from(this.password, 'hex');
    return storedDigest.length === candidateDigest.length && crypto.timingSafeEqual(storedDigest, candidateDigest);
  }

  return false;
};

userSchema.methods.passwordNeedsUpgrade = function passwordNeedsUpgrade() {
  return !BCRYPT_HASH_RE.test(this.password || '');
};

const User = mongoose.models.User || mongoose.model('User', userSchema, 'users');

export default User;
