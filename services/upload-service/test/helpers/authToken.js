import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

export function createTestPrincipal(suffix = 'test') {
  const userId = new mongoose.Types.ObjectId().toString();
  const sessionId = new mongoose.Types.ObjectId().toString();
  const token = jwt.sign(
    { sub: userId, sessionId, tokenUse: 'access' },
    process.env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '1h', jwtid: `${suffix}-${userId}` }
  );
  return { userId, sessionId, token };
}
