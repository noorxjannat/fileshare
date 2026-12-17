import mongoose from 'mongoose';

const sessionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'User is required.'],
      index: true,
    },
    refreshTokenHash: {
      type: String,
      required: [true, 'Refresh token hash is required.'],
      unique: true,
    },
    ip: { type: String, required: true },
    userAgent: { type: String, required: true },
    revoked: { type: Boolean, default: false, index: true },
  },
  { timestamps: true, collection: 'sessions' }
);

sessionSchema.index({ user: 1, revoked: 1 });

const Session = mongoose.models.Session || mongoose.model('Session', sessionSchema, 'sessions');

export default Session;
