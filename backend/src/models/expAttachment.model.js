const mongoose = require('mongoose');

const expAttachmentSchema = new mongoose.Schema({
  attNo: {
    type: Number,
    required: true,
    unique: true,
    index: true
  },
  userNo: {
    type: Number,
    default: null,
    index: true
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  day: {
    type: Number,
    min: 1,
    max: 31,
    required: true
  },
  month: {
    type: Number,
    min: 1,
    max: 12,
    required: true
  },
  year: {
    type: Number,
    required: true
  },
  url: {
    type: String,
    required: true,
    trim: true
  },
  publicId: {
    type: String,
    default: null
  }
}, { timestamps: true });

module.exports = mongoose.model('ExpAttachment', expAttachmentSchema);
