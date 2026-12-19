import { MongoClient } from 'mongodb';

// Single reusable MongoClient singleton, connected at module load.
// Why eager connect: on serverless cold starts the Better Auth adapter fires
// index creation on its first operation. If that races the lazy connect and
// server selection times out (30s default), the driver leaves the topology
// closed and every later auth operation on that warm instance fails with
// MongoTopologyClosedError. Connecting (with retries, recreating the client
// after a failed connect) before any consumer imports us avoids the race.
// The client is cached on globalThis and never closed per-request.
const g = globalThis;

async function connectWithRetry(attemptsLeft = 3) {
  try {
    if (!g.__pizzaClient) {
      g.__pizzaClient = new MongoClient(process.env.MONGODB_URI, {
        maxPoolSize: 10,
        serverSelectionTimeoutMS: 5000,
        connectTimeoutMS: 5000,
      });
      g.__pizzaDb = g.__pizzaClient.db(process.env.MONGODB_DB || 'pizzahubDB');
    }
    await g.__pizzaClient.connect();
    return g.__pizzaDb;
  } catch (err) {
    console.error(`MongoDB connect failed (${attemptsLeft} left): ${err.message}`);
    try { await g.__pizzaClient?.close(true); } catch {}
    g.__pizzaClient = undefined;
    g.__pizzaDb = undefined;
    g.__pizzaConnectPromise = undefined;
    if (attemptsLeft <= 1) throw err;
    await new Promise((r) => setTimeout(r, 500));
    return connectWithRetry(attemptsLeft - 1);
  }
}

if (!g.__pizzaConnectPromise) {
  g.__pizzaConnectPromise = connectWithRetry();
}

// Awaited so importers (Better Auth adapter, route handlers) only ever
// capture a connected client/db.
await g.__pizzaConnectPromise;

export function getDb() {
  return g.__pizzaConnectPromise;
}
export const client = g.__pizzaClient;
export const dbSync = g.__pizzaDb;
