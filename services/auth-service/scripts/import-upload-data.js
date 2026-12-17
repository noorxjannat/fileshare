import 'dotenv/config';
import mongoose from 'mongoose';

const sourceUri = process.env.SOURCE_UPLOAD_MONGO_URI;
const targetUri = process.env.TARGET_AUTH_MONGO_URI || process.env.MONGO_URI;

if (!sourceUri || !targetUri) {
  throw new Error('SOURCE_UPLOAD_MONGO_URI and TARGET_AUTH_MONGO_URI (or MONGO_URI) are required.');
}

function normalizeUser(sourceUser) {
  const email = String(sourceUser.email || '').trim().toLowerCase();
  const name = String(sourceUser.name || sourceUser.username || '').trim();
  if (!email || !name || !sourceUser.password) {
    throw new Error(`Source user ${sourceUser._id} is missing name, email, or password; refusing partial migration.`);
  }

  return {
    _id: sourceUser._id,
    name,
    email,
    password: sourceUser.password,
    role: sourceUser.role || 'user',
    createdAt: sourceUser.createdAt || new Date(),
  };
}

async function copyUsers(source, target) {
  let inserted = 0;
  let existing = 0;
  for await (const sourceUser of source.find({})) {
    const user = normalizeUser(sourceUser);
    const sameId = await target.findOne({ _id: user._id });
    const sameEmail = await target.findOne({ email: user.email });

    if (sameEmail && String(sameEmail._id) !== String(user._id)) {
      throw new Error(`Email conflict for ${user.email}: source _id ${user._id} differs from target _id ${sameEmail._id}. Resolve the mapping before retrying.`);
    }

    if (sameId) {
      if (String(sameId.email).toLowerCase() !== user.email) {
        throw new Error(`User _id conflict for ${user._id}: source and target emails differ.`);
      }
      // The target auth database is authoritative for an already-present account.
      // Fill only missing profile metadata; never overwrite its password or role.
      await target.updateOne(
        { _id: user._id },
        { $set: { name: sameId.name || user.name, role: sameId.role || user.role } }
      );
      existing++;
    } else {
      await target.insertOne(user);
      inserted++;
    }
  }
  return { inserted, existing };
}

async function copyOwnedCollection(source, target, collectionName) {
  let inserted = 0;
  let existing = 0;
  for await (const document of source.find({})) {
    const alreadyThere = await target.findOne({ _id: document._id });
    if (alreadyThere) {
      if (String(alreadyThere.user) !== String(document.user) ||
          (collectionName === 'importedrecords' && String(alreadyThere.importJob) !== String(document.importJob))) {
        throw new Error(`Existing ${collectionName} document ${document._id} has a conflicting user/import-job reference.`);
      }
      existing++;
      continue;
    }
    await target.insertOne(document);
    inserted++;
  }
  return { inserted, existing };
}

async function migrateUploadData() {
  const sourceConnection = await mongoose.createConnection(sourceUri, {
    serverSelectionTimeoutMS: 10000,
  }).asPromise();
  const targetConnection = await mongoose.createConnection(targetUri, {
    serverSelectionTimeoutMS: 10000,
  }).asPromise();

  try {
    const sourceDb = sourceConnection.db;
    const targetDb = targetConnection.db;

    const users = await copyUsers(sourceDb.collection('users'), targetDb.collection('users'));
    const jobs = await copyOwnedCollection(sourceDb.collection('importjobs'), targetDb.collection('importjobs'), 'importjobs');
    const records = await copyOwnedCollection(sourceDb.collection('importedrecords'), targetDb.collection('importedrecords'), 'importedrecords');

    console.log('[Migration] Upload-owned data copied.');
    console.log(`[Migration] users: ${users.inserted} inserted, ${users.existing} already present`);
    console.log(`[Migration] importjobs: ${jobs.inserted} inserted, ${jobs.existing} already present`);
    console.log(`[Migration] importedrecords: ${records.inserted} inserted, ${records.existing} already present`);
    console.log('[Migration] User and import document _id values were preserved.');
  } finally {
    await Promise.allSettled([sourceConnection.close(), targetConnection.close()]);
  }
}

migrateUploadData().catch((error) => {
  console.error('[Migration] Upload data migration failed:', error.message);
  process.exitCode = 1;
});
