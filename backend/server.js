const path = require('path');

const nodeEnv = process.env.NODE_ENV;

if (nodeEnv === 'production') {
  require('dotenv').config();
} else if (nodeEnv === 'development') {
  const devEnvPath = path.resolve(__dirname, '.env.development.local');
  const result = require('dotenv').config({ path: devEnvPath });
  if (result.error) {
    throw new Error(
      'backend/.env.development.local was not found. Create it before starting the server in development - ' +
        "production's backend/.env is never used as a fallback."
    );
  }
} else {
  throw new Error(
    `NODE_ENV must be exactly "development" or "production" to start the server (got: ${JSON.stringify(nodeEnv)}). ` +
      'Refusing to start with an unknown or missing NODE_ENV instead of silently falling back to production configuration.'
  );
}

const connectDB = require('./config/db');
const app = require('./app');

const PORT = process.env.PORT || 5000;

async function start() {
  try {
    await connectDB();
    app.listen(PORT, () => {
      console.log(`HR Warehouse ERP API listening on port ${PORT}`);
    });
  } catch (err) {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  }
}

start();
