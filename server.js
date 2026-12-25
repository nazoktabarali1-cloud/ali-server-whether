const express = require("express");
const cors = require("cors");
const { Pool } = require("pg");

const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = (process.env.API_KEY || "").trim();

app.use(cors());
app.use(express.json({ limit: "10mb" }));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

// Create table automatically on startup
async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_sync_data (
      app_name VARCHAR(64) NOT NULL,
      user_id VARCHAR(128) NOT NULL,
      updated_at BIGINT NOT NULL DEFAULT 0,
      payload JSONB NOT NULL DEFAULT '[]'::jsonb,
      PRIMARY KEY (app_name, user_id)
    );
  `);
  console.log("Database ready.");
}

// Optional Bearer token authentication
function authMiddleware(req, res, next) {
  if (!API_KEY) return next();
  const header = req.headers.authorization || "";
  const expected = `Bearer ${API_KEY}`;
  if (header !== expected) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}

// Health check
app.get("/", (req, res) => {
  res.json({ status: "ok", service: "ali-cloud-sync" });
});

// GET /api/v1/:app?userId=ali
app.get("/api/v1/:app", authMiddleware, async (req, res) => {
  try {
    const appName = String(req.params.app || "").trim().toLowerCase();
    const userId = String(req.query.userId || req.headers["x-user-id"] || "ali").trim();

    if (!appName) {
      return res.status(400).json({ error: "Missing app name" });
    }

    const result = await pool.query(
      "SELECT updated_at, payload FROM app_sync_data WHERE app_name = $1 AND user_id = $2",
      [appName, userId]
    );

    if (result.rows.length === 0) {
      return res.json({
        app: appName,
        userId,
        updatedAt: 0,
        data: [],
        [appName]: [],
      });
    }

    const row = result.rows[0];
    return res.json({
      app: appName,
      userId,
      updatedAt: Number(row.updated_at),
      data: row.payload,
      [appName]: row.payload,
    });
  } catch (err) {
    console.error("GET error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// POST /api/v1/:app?userId=ali
app.post("/api/v1/:app", authMiddleware, async (req, res) => {
  try {
    const appName = String(req.params.app || req.body?.app || "").trim().toLowerCase();
    const userId = String(
      req.query.userId || req.body?.userId || req.headers["x-user-id"] || "ali"
    ).trim();
    const updatedAt = Number(req.body?.updatedAt || Date.now());
    const data = req.body?.data ?? req.body?.[appName] ?? [];

    if (!appName) {
      return res.status(400).json({ error: "Missing app name" });
    }

    await pool.query(
      `
      INSERT INTO app_sync_data (app_name, user_id, updated_at, payload)
      VALUES ($1, $2, $3, $4::jsonb)
      ON CONFLICT (app_name, user_id)
      DO UPDATE SET
        updated_at = EXCLUDED.updated_at,
        payload = EXCLUDED.payload
      WHERE EXCLUDED.updated_at >= app_sync_data.updated_at;
      `,
      [appName, userId, updatedAt, JSON.stringify(data)]
    );

    return res.json({
      ok: true,
      app: appName,
      userId,
      updatedAt,
    });
  } catch (err) {
    console.error("POST error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Server listening on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error("Failed to initialize DB:", err);
    process.exit(1);
  });
