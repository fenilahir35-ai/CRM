const { Pool } = require('pg');

const connectionString = process.env.DATABASE_URL;

const pool = connectionString
  ? new Pool({
      connectionString,
      ssl: connectionString.includes('localhost') || connectionString.includes('127.0.0.1')
        ? false
        : { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    })
  : null;

if (pool) {
  pool.on('error', (err) => {
    console.error('[DB] Unexpected idle client error:', err.message);
  });
}

async function query(text, params) {
  if (!pool) {
    const err = new Error('DATABASE_URL is not configured in crm_backend/.env');
    err.status = 503;
    throw err;
  }
  return pool.query(text, params);
}

async function checkDbHealth() {
  if (!pool) {
    return { connected: false, error: 'DATABASE_URL is not set in .env' };
  }
  try {
    const result = await pool.query('SELECT NOW() AS db_time');
    return { connected: true, dbTime: result.rows[0].db_time };
  } catch (err) {
    return { connected: false, error: err.message };
  }
}

module.exports = { pool, query, checkDbHealth };
