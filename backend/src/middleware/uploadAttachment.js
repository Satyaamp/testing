const multer = require('multer');
const { CloudinaryStorage } = require('multer-storage-cloudinary');
const cloudinary = require('../config/cloudinary');

const storage = new CloudinaryStorage({
  cloudinary,
  params: {
    folder: 'expense-attachments',
    allowed_formats: ['jpg', 'jpeg', 'png']
  }
});

const uploadAttachment = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 } // 5 MB limit (client compresses to ~150-250 KB JPEG first)
});

module.exports = uploadAttachment;
