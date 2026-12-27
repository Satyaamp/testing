/**
 * Safe one-time backfill script for User.userNo and all 7 user-linked collections.
 *
 * Usage:
 *   node backend/scripts/backfillUserNo.js --dry-run   (preview only — zero writes!)
 *   node backend/scripts/backfillUserNo.js --apply     (actually write userNo safely)
 *
 * Safety guarantees:
 * - Never deletes or modifies _id, userId, category, amount, date, or snapshot rows.
 * - Leaves global system categories (isSystem: true, userId: null) untouched (userNo: null).
 * - Reports orphan documents (if any userId no longer exists) without crashing.
 * - Syncs Counter(_id: 'userNo') to the highest assigned userNo so future signups never collide.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const mongoose = require('mongoose');

const Counter = require('../src/models/counter.model');
const User = require('../src/models/user.model');
const Expense = require('../src/models/expense.model');
const Income = require('../src/models/income.model');
const Category = require('../src/models/category.model');
const CategoryBudget = require('../src/models/categoryBudget.model');
const Patch = require('../src/models/patch.model');
const SharedLink = require('../src/models/sharedLink.model');
const RefreshToken = require('../src/models/refreshToken.model');

const APPLY = process.argv.includes('--apply');

const CHILD_MODELS = [
  { name: 'Expense', model: Expense, skipSystem: false },
  { name: 'Income', model: Income, skipSystem: false },
  { name: 'Category', model: Category, skipSystem: true },
  { name: 'CategoryBudget', model: CategoryBudget, skipSystem: false },
  { name: 'Patch', model: Patch, skipSystem: false },
  { name: 'SharedLink', model: SharedLink, skipSystem: false },
  { name: 'RefreshToken', model: RefreshToken, skipSystem: false }
];

async function run() {
  if (!process.env.MONGO_URI) {
    throw new Error('MONGO_URI is missing in backend/.env');
  }

  console.log(`\n🔧 userNo Backfill Mode: ${APPLY ? 'APPLY (WRITING TO DB)' : 'DRY-RUN (READ ONLY)'}\n`);
  await mongoose.connect(process.env.MONGO_URI);

  // 1. Assign userNo sequentially to existing users sorted by createdAt
  const users = await User.find({}).sort({ createdAt: 1, _id: 1 }).select('_id email userNo createdAt').lean();
  let maxSeq = 0;
  for (const u of users) {
    if (Number.isInteger(u.userNo) && u.userNo > maxSeq) maxSeq = u.userNo;
  }

  const existingCounter = await Counter.findById('userNo').lean();
  if (existingCounter && existingCounter.seq > maxSeq) maxSeq = existingCounter.seq;

  const userNoMap = new Map();
  let usersToUpdate = 0;

  for (const u of users) {
    if (Number.isInteger(u.userNo) && u.userNo > 0) {
      userNoMap.set(String(u._id), u.userNo);
      continue;
    }
    maxSeq += 1;
    usersToUpdate += 1;
    userNoMap.set(String(u._id), maxSeq);
    console.log(`  [User] ${u.email} -> userNo: ${maxSeq}`);
    if (APPLY) {
      await User.updateOne(
        { _id: u._id, $or: [{ userNo: { $exists: false } }, { userNo: null }] },
        { $set: { userNo: maxSeq } }
      );
    }
  }

  if (APPLY && maxSeq > 0) {
    await Counter.findOneAndUpdate(
      { _id: 'userNo' },
      { $max: { seq: maxSeq } },
      { upsert: true, new: true }
    );
  }

  console.log(`\nUsers total: ${users.length} | Users assigned new userNo: ${usersToUpdate} | Counter seq: ${maxSeq}\n`);

  // 2. Backfill all 7 linked collections
  for (const { name, model, skipSystem } of CHILD_MODELS) {
    const query = {
      userId: { $ne: null },
      $or: [{ userNo: { $exists: false } }, { userNo: null }]
    };
    if (skipSystem) query.isSystem = { $ne: true };

    const docs = await model.find(query).select('_id userId').lean();
    let updated = 0;
    let orphans = 0;
    const bulkOps = [];

    for (const doc of docs) {
      const targetUserNo = userNoMap.get(String(doc.userId));
      if (!targetUserNo) {
        orphans += 1;
        continue;
      }
      updated += 1;
      if (APPLY) {
        bulkOps.push({
          updateOne: {
            filter: { _id: doc._id },
            update: { $set: { userNo: targetUserNo } }
          }
        });
      }
    }

    if (APPLY && bulkOps.length > 0) {
      await model.bulkWrite(bulkOps, { ordered: false });
    }

    console.log(`  [${name.padEnd(14)}] missing userNo: ${String(docs.length).padStart(4)} | ${APPLY ? 'updated' : 'would update'}: ${String(updated).padStart(4)} | orphans skipped: ${orphans}`);
  }

  console.log(`\n✅ Done! ${APPLY ? 'All changes written safely.' : 'Run with --apply to write these changes.'}\n`);
  await mongoose.disconnect();
}

run().catch(err => {
  console.error('❌ Backfill error:', err.message);
  process.exit(1);
});
