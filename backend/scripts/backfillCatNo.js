/**
 * Safe one-time backfill script for Category.catNo and linked collections
 * (Expense, CategoryBudget, Patch).
 *
 * Usage:
 *   node backend/scripts/backfillCatNo.js --dry-run   (preview only — zero writes!)
 *   node backend/scripts/backfillCatNo.js --apply     (actually write catNo safely)
 *
 * Safety guarantees:
 * - Never deletes or modifies _id, userId, userNo, category (name), amount, or date.
 * - Assigns sequential catNo to global system defaults first, then custom user categories.
 * - Reports unmatched category strings safely without crashing or deleting anything.
 * - Syncs Counter(_id: 'catNo') to the highest assigned catNo so future inserts never collide.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const mongoose = require('mongoose');

const Counter = require('../src/models/counter.model');
const Category = require('../src/models/category.model');
const Expense = require('../src/models/expense.model');
const CategoryBudget = require('../src/models/categoryBudget.model');
const Patch = require('../src/models/patch.model');

const APPLY = process.argv.includes('--apply');

const CHILD_MODELS = [
  { name: 'Expense', model: Expense },
  { name: 'CategoryBudget', model: CategoryBudget },
  { name: 'Patch', model: Patch }
];

async function run() {
  if (!process.env.MONGO_URI) {
    throw new Error('MONGO_URI is missing in backend/.env');
  }

  console.log(`\n🏷️  catNo Backfill Mode: ${APPLY ? 'APPLY (WRITING TO DB)' : 'DRY-RUN (READ ONLY)'}\n`);
  await mongoose.connect(process.env.MONGO_URI);

  // 1. Load all categories (system defaults first, then custom by createdAt)
  const categories = await Category.find({})
    .sort({ isSystem: -1, createdAt: 1, _id: 1 })
    .select('_id name userId isSystem catNo createdAt')
    .lean();

  let maxSeq = 0;
  for (const c of categories) {
    if (Number.isInteger(c.catNo) && c.catNo > maxSeq) maxSeq = c.catNo;
  }

  const existingCounter = await Counter.findById('catNo').lean();
  if (existingCounter && existingCounter.seq > maxSeq) maxSeq = existingCounter.seq;

  const systemMap = new Map(); // nameLower -> catNo
  const userCatMap = new Map(); // `${userId}::${nameLower}` -> catNo
  const idCatMap = new Map(); // categoryId -> catNo
  let catsToUpdate = 0;

  for (const c of categories) {
    let assignedNo = c.catNo;
    if (!Number.isInteger(assignedNo) || assignedNo <= 0) {
      maxSeq += 1;
      assignedNo = maxSeq;
      catsToUpdate += 1;
      const scope = c.isSystem ? 'SYSTEM' : `USER:${c.userId}`;
      console.log(`  [Category] (${scope}) ${c.name} -> catNo: ${assignedNo}`);
      if (APPLY) {
        await Category.updateOne(
          { _id: c._id, $or: [{ catNo: { $exists: false } }, { catNo: null }] },
          { $set: { catNo: assignedNo } }
        );
      }
    }

    const nameKey = String(c.name || '').trim().toLowerCase();
    idCatMap.set(String(c._id), assignedNo);
    if (c.isSystem) {
      systemMap.set(nameKey, assignedNo);
    } else if (c.userId) {
      userCatMap.set(`${String(c.userId)}::${nameKey}`, assignedNo);
    }
  }

  if (APPLY && maxSeq > 0) {
    await Counter.findOneAndUpdate(
      { _id: 'catNo' },
      { $max: { seq: maxSeq } },
      { upsert: true, new: true }
    );
  }

  console.log(`\nCategories total: ${categories.length} | Assigned new catNo: ${catsToUpdate} | Counter seq: ${maxSeq}\n`);

  // 2. Backfill Expense, CategoryBudget, and Patch
  for (const { name, model } of CHILD_MODELS) {
    const docs = await model.find({
      $or: [{ catNo: { $exists: false } }, { catNo: null }]
    }).select('_id userId category categoryId').lean();

    let updated = 0;
    let unmatched = 0;
    const unmatchedNames = new Set();
    const bulkOps = [];

    for (const doc of docs) {
      const nameKey = String(doc.category || '').trim().toLowerCase();
      let targetCatNo = null;

      if (doc.categoryId && idCatMap.has(String(doc.categoryId))) {
        targetCatNo = idCatMap.get(String(doc.categoryId));
      } else if (doc.userId && userCatMap.has(`${String(doc.userId)}::${nameKey}`)) {
        targetCatNo = userCatMap.get(`${String(doc.userId)}::${nameKey}`);
      } else if (systemMap.has(nameKey)) {
        targetCatNo = systemMap.get(nameKey);
      }

      if (!targetCatNo) {
        unmatched += 1;
        if (doc.category) unmatchedNames.add(doc.category);
        continue;
      }

      updated += 1;
      if (APPLY) {
        bulkOps.push({
          updateOne: {
            filter: { _id: doc._id },
            update: { $set: { catNo: targetCatNo } }
          }
        });
      }
    }

    if (APPLY && bulkOps.length > 0) {
      await model.bulkWrite(bulkOps, { ordered: false });
    }

    console.log(`  [${name.padEnd(14)}] missing catNo: ${String(docs.length).padStart(4)} | ${APPLY ? 'updated' : 'would update'}: ${String(updated).padStart(4)} | unmatched: ${unmatched}`);
    if (unmatchedNames.size > 0) {
      console.log(`    Unmatched category names: ${[...unmatchedNames].join(', ')}`);
    }
  }

  console.log(`\n✅ Done! ${APPLY ? 'All changes written safely.' : 'Run with --apply to write these changes.'}\n`);
  await mongoose.disconnect();
}

run().catch(err => {
  console.error('❌ Backfill error:', err.message);
  process.exit(1);
});
