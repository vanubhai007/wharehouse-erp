const mongoose = require('mongoose');

async function connectDB() {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    throw new Error('MONGO_URI is not set. Copy backend/.env.example to backend/.env and configure it.');
  }
  mongoose.set('strictQuery', true);
  const dbName =
    process.env.NODE_ENV === 'development'
      ? (process.env.MONGO_DB_NAME || 'hrwarehouse_dev')
      : 'hrwarehouse';

  await mongoose.connect(uri, { dbName });
  console.log(`MongoDB connected: ${mongoose.connection.host}/${mongoose.connection.name}`);
}

module.exports = connectDB;
