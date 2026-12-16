import { MongoClient } from 'mongodb';

// Single reusable MongoClient singleton (fixes MongoTopologyClosedError).
// Cached on globalThis so dev reloads / repeated imports reuse one client;
// never closed per-request.
const g = globalThis;
if (!g.__pizzaClient) {
  g.__pizzaClient = new MongoClient(process.env.MONGODB_URI, { maxPoolSize: 10 });
  g.__pizzaDb = g.__pizzaClient.db(process.env.MONGODB_DB || 'pizzahubDB');
}
let connectPromise = g.__pizzaConnectPromise;
export function getDb() {
  if (!connectPromise) {
    connectPromise = g.__pizzaClient.connect().then(() => {
      console.log('Connected to MongoDB (singleton)');
      return g.__pizzaDb;
    });
    g.__pizzaConnectPromise = connectPromise;
  }
  return connectPromise;
}
export const client = g.__pizzaClient;
export const dbSync = g.__pizzaDb;
