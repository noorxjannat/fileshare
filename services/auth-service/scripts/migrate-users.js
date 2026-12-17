import 'dotenv/config';
import mongoose from 'mongoose';

const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
if (!mongoUri) throw new Error('MONGO_URI (or MONGODB_URI) is required.');

async function migrateUsers() {
  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 10000 });
  const users = mongoose.connection.collection('users');

  const indexes = await users.indexes();
  for (const index of indexes) {
    if (index.name !== '_id_' && Object.hasOwn(index.key || {}, 'username')) {
      await users.dropIndex(index.name);
      console.log(`[Migration] Dropped legacy index: ${index.name}`);
    }
  }

  const renamed = await users.updateMany(
    { name: { $exists: false }, username: { $type: 'string' } },
    [{ $set: { name: '$username' } }, { $unset: 'username' }]
  );
  await users.updateMany({ username: { $exists: true } }, [{ $unset: 'username' }]);
  await users.updateMany({ role: { $exists: false } }, { $set: { role: 'user' } });

  await users.createIndex({ email: 1 }, { unique: true, name: 'email_1' });

  const legacyPasswordHashes = await users.countDocuments({ password: /^[a-f0-9]{64}$/i });
  console.log('[Migration] User schema migration completed.');
  console.log(`[Migration] Documents updated with name: ${renamed.modifiedCount}`);
  console.log(`[Migration] Legacy SHA-256 password hashes awaiting lazy upgrade: ${legacyPasswordHashes}`);
  console.log('[Migration] Legacy password hashes are upgraded to bcrypt after the account next logs in successfully.');
}

migrateUsers()
  .catch((error) => {
    console.error('[Migration] Failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
