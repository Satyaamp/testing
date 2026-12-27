const Counter = require('../models/counter.model');

async function getNextAttNo() {
  const counter = await Counter.findOneAndUpdate(
    { _id: 'attNo' },
    { $inc: { seq: 1 } },
    { upsert: true, new: true }
  ).lean();
  return counter.seq;
}

module.exports = { getNextAttNo };
