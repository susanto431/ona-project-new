// Fungsi serverless Vercel: meneruskan semua /api/* ke aplikasi NestJS yang sudah dibangun (apps/api/dist).
module.exports = require('../apps/api/dist/serverless.js').default;
