import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import config from '../config/config.js';
import User, { EMAIL_REGEX, MIN_PASSWORD_LENGTH } from '../models/user.model.js';
import Session from '../models/session.model.js';
import { redis } from '../config/redis.js';
import {
  blacklistToken,
  hashToken,
  isTokenBlacklisted,
  revokeSession,
} from '../utils/token-security.js';
import { refreshCookieOptions, refreshCookieClearOptions } from '../utils/cookie-options.js';
import { sendEmail } from '../services/email.service.js';

function createRefreshToken(userId) {
  return jwt.sign(
    { sub: String(userId), tokenUse: 'refresh' },
    config.JWT_SECRET,
    { expiresIn: config.JWT_REFRESH_TTL, algorithm: 'HS256', jwtid: crypto.randomUUID() }
  );
}

function createAccessToken(userId, sessionId) {
  return jwt.sign(
    { sub: String(userId), sessionId: String(sessionId), tokenUse: 'access' },
    config.JWT_SECRET,
    { expiresIn: config.JWT_ACCESS_TTL, algorithm: 'HS256', jwtid: crypto.randomUUID() }
  );
}

function createPasswordResetToken(userId) {
  return jwt.sign(
    { sub: String(userId), tokenUse: 'password-reset' },
    config.JWT_SECRET,
    { expiresIn: config.JWT_RESET_TTL, algorithm: 'HS256', jwtid: crypto.randomUUID() }
  );
}

function readBearerToken(req) {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1]?.trim() || null;
}

function verifyJwt(token, expectedUse) {
  const decoded = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] });
  if (decoded.tokenUse !== expectedUse || typeof decoded.sub !== 'string' || !decoded.sub) {
    const error = new Error('Invalid token');
    error.name = 'JsonWebTokenError';
    throw error;
  }
  return decoded;
}

function sendJwtError(res, error) {
  if (['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error?.name)) {
    return res.status(401).json({ message: 'Invalid or expired token' });
  }
  throw error;
}

function formatUser(user) {
  return {
    id: user._id?.toString() || user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
  };
}

async function issueSession(user, req, res, statusCode, message) {
  const refreshToken = createRefreshToken(user._id);
  const session = await Session.create({
    user: user._id,
    refreshTokenHash: hashToken(refreshToken),
    ip: req.ip || req.socket?.remoteAddress || 'unknown',
    userAgent: req.headers['user-agent'] || 'unknown',
  });
  const accessToken = createAccessToken(user._id, session._id);
  res.cookie('refreshToken', refreshToken, refreshCookieOptions);
  return res.status(statusCode).json({ message, user: formatUser(user), accessToken });
}

export async function register(req, res) {
  const body = req.body || {};
  const name = String(body.name ?? body.username ?? '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const password = body.password;

  if (!name) return res.status(400).json({ message: 'Name is required' });
  if (name.length > 100) return res.status(400).json({ message: 'Name must be at most 100 characters' });
  if (!EMAIL_REGEX.test(email)) return res.status(400).json({ message: 'Please provide a valid email address' });
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return res.status(400).json({ message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long` });
  }

  try {
    const user = await User.create({ name, email, password, role: 'user' });
    return issueSession(user, req, res, 201, 'User registered successfully');
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'Email is already registered' });
    if (error.name === 'ValidationError') {
      const firstMessage = Object.values(error.errors)[0]?.message || 'Invalid registration data';
      return res.status(400).json({ message: firstMessage });
    }
    throw error;
  }
}

export async function login(req, res) {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = req.body?.password;
  if (!EMAIL_REGEX.test(email) || typeof password !== 'string' || !password) {
    return res.status(400).json({ message: 'Email and password are required' });
  }

  const user = await User.findOne({ email }).select('+password +username');
  if (!user || !(await user.comparePassword(password))) {
    return res.status(401).json({ message: 'Invalid email or password' });
  }

  // Existing auth-service records used username + SHA-256. Preserve those accounts
  // and upgrade their display name and password hash on the first successful login.
  let changed = false;
  if (!user.name && user.username) {
    user.name = user.username;
    changed = true;
  }
  if (user.passwordNeedsUpgrade()) {
    user.password = password;
    changed = true;
  }
  if (changed) await user.save();

  return issueSession(user, req, res, 200, 'Logged in successfully');
}

export async function getMe(req, res) {
  return res.status(200).json({
    message: 'User fetched successfully',
    user: req.user,
    cache: req.cacheStatus,
  });
}

export async function refreshToken(req, res) {
  const oldRefreshToken = req.cookies?.refreshToken;
  if (!oldRefreshToken) return res.status(401).json({ message: 'Refresh token not found' });

  try {
    const decoded = verifyJwt(oldRefreshToken, 'refresh');
    if (await isTokenBlacklisted(oldRefreshToken)) {
      return res.status(401).json({ message: 'Refresh token has been revoked' });
    }

    const newRefreshToken = createRefreshToken(decoded.sub);
    const session = await Session.findOneAndUpdate(
      {
        user: decoded.sub,
        refreshTokenHash: hashToken(oldRefreshToken),
        revoked: false,
      },
      { $set: { refreshTokenHash: hashToken(newRefreshToken) } },
      { new: true }
    );

    if (!session) return res.status(401).json({ message: 'Invalid refresh token or session' });

    await blacklistToken(oldRefreshToken);
    const accessToken = createAccessToken(decoded.sub, session._id);
    res.cookie('refreshToken', newRefreshToken, refreshCookieOptions);
    return res.status(200).json({ message: 'Access token refreshed successfully', accessToken });
  } catch (error) {
    return sendJwtError(res, error);
  }
}

export async function logout(req, res) {
  const refreshToken = req.cookies?.refreshToken;
  if (!refreshToken) return res.status(400).json({ message: 'Refresh token not found' });

  try {
    const decoded = verifyJwt(refreshToken, 'refresh');
    const session = await Session.findOne({
      user: decoded.sub,
      refreshTokenHash: hashToken(refreshToken),
      revoked: false,
    });

    if (!session) {
      res.clearCookie('refreshToken', refreshCookieClearOptions);
      return res.status(401).json({ message: 'Invalid refresh token or session' });
    }

    session.revoked = true;
    await session.save();
    await Promise.all([
      revokeSession(session._id),
      blacklistToken(refreshToken),
      readBearerToken(req) ? blacklistToken(readBearerToken(req)) : Promise.resolve(),
    ]);

    res.clearCookie('refreshToken', refreshCookieClearOptions);
    return res.status(200).json({ message: 'Logged out successfully' });
  } catch (error) {
    return sendJwtError(res, error);
  }
}

export async function logoutAll(req, res) {
  const refreshToken = req.cookies?.refreshToken;
  if (!refreshToken) return res.status(401).json({ message: 'Refresh token not found' });

  try {
    const decoded = verifyJwt(refreshToken, 'refresh');
    const currentSession = await Session.findOne({
      user: decoded.sub,
      refreshTokenHash: hashToken(refreshToken),
      revoked: false,
    });
    if (!currentSession) {
      res.clearCookie('refreshToken', refreshCookieClearOptions);
      return res.status(401).json({ message: 'Invalid refresh token or session' });
    }

    const activeSessions = await Session.find({ user: decoded.sub, revoked: false }).select('_id').lean();
    const result = await Session.updateMany({ user: decoded.sub, revoked: false }, { $set: { revoked: true } });
    await Promise.all([
      ...activeSessions.map((session) => revokeSession(session._id)),
      blacklistToken(refreshToken),
      readBearerToken(req) ? blacklistToken(readBearerToken(req)) : Promise.resolve(),
    ]);

    res.clearCookie('refreshToken', refreshCookieClearOptions);
    return res.status(200).json({
      message: 'Logged out from all devices successfully',
      sessionsRevoked: result.modifiedCount,
    });
  } catch (error) {
    return sendJwtError(res, error);
  }
}

export async function forgotPassword(req, res) {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!EMAIL_REGEX.test(email)) return res.status(400).json({ message: 'A valid email is required' });

  const user = await User.findOne({ email }).select('_id email');
  // Do not disclose whether an email address has an account.
  if (!user) {
    return res.status(200).json({ message: 'If the account exists, a password reset code has been sent.' });
  }

  const otp = crypto.randomInt(100000, 1000000).toString();
  const otpKey = `password-reset:${email}`;
  const otpHash = crypto.createHash('sha256').update(otp).digest('hex');
  await redis.set(otpKey, otpHash, 'EX', 300);

  try {
    await sendEmail({
      to: email,
      subject: 'Password reset code',
      text: `Your password reset code is: ${otp}. It expires in five minutes.`,
      html: `<p>Your password reset code is <strong>${otp}</strong>. It expires in five minutes.</p>`,
    });
  } catch (error) {
    await redis.del(otpKey).catch(() => {});
    console.error('[Auth] Password reset email failed:', error.message);
    return res.status(503).json({ message: 'Password reset email could not be sent. Please try again later.' });
  }

  return res.status(200).json({ message: 'If the account exists, a password reset code has been sent.' });
}

export async function verifyOtp(req, res) {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const otp = req.body?.otp;
  if (!EMAIL_REGEX.test(email) || typeof otp !== 'string' || !/^\d{6}$/.test(otp)) {
    return res.status(400).json({ message: 'A valid email and six-digit OTP are required' });
  }

  const otpKey = `password-reset:${email}`;
  const storedHash = await redis.get(otpKey);
  if (!storedHash) return res.status(400).json({ message: 'OTP expired or invalid' });

  const candidateHash = crypto.createHash('sha256').update(otp).digest();
  const expectedHash = Buffer.from(storedHash, 'hex');
  if (candidateHash.length !== expectedHash.length || !crypto.timingSafeEqual(candidateHash, expectedHash)) {
    return res.status(400).json({ message: 'Invalid OTP' });
  }

  const user = await User.findOne({ email }).select('_id');
  await redis.del(otpKey);
  if (!user) return res.status(400).json({ message: 'OTP expired or invalid' });

  return res.status(200).json({
    message: 'OTP verified successfully',
    resetToken: createPasswordResetToken(user._id),
  });
}

export async function resetPassword(req, res) {
  const token = readBearerToken(req);
  const newPassword = req.body?.newPassword;
  if (!token) return res.status(401).json({ message: 'Password reset token required' });
  if (typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD_LENGTH) {
    return res.status(400).json({ message: `New password must be at least ${MIN_PASSWORD_LENGTH} characters long` });
  }

  try {
    const decoded = verifyJwt(token, 'password-reset');
    if (await isTokenBlacklisted(token)) return res.status(401).json({ message: 'Password reset token has already been used' });
    const user = await User.findById(decoded.sub);
    if (!user) return res.status(404).json({ message: 'User not found' });

    user.password = newPassword;
    await user.save();
    await blacklistToken(token);

    const activeSessions = await Session.find({ user: user._id, revoked: false }).select('_id').lean();
    await Session.updateMany({ user: user._id, revoked: false }, { $set: { revoked: true } });
    await Promise.all(activeSessions.map((session) => revokeSession(session._id)));

    res.clearCookie('refreshToken', refreshCookieClearOptions);
    return res.status(200).json({ message: 'Password reset successfully. Please log in again.' });
  } catch (error) {
    return sendJwtError(res, error);
  }
}
