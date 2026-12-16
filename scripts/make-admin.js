// Usage: node scripts/make-admin.js admin@pizzahub.local
// Promotes an EXISTING Better Auth user (collection: `user`) to admin directly in MongoDB.
// This is the ONLY way admin accounts are created — public sign-up can never create one.
import 'dotenv/config';
import { MongoClient } from 'mongodb';
const email = process.argv[2];
if (!email) { console.error('Usage: node scripts/make-admin.js <email>'); process.exit(1); }
const client = new MongoClient(process.env.MONGODB_URI);
await client.connect();
const db = client.db(process.env.MONGODB_DB || 'pizzahubDB');
const r = await db.collection('user').updateOne({ email }, { $set: { role: 'admin', updatedAt: new Date() } });
console.log(r.matchedCount ? `${email} is now admin (modified=${r.modifiedCount})` : `No user found with email ${email} — sign up first, then re-run.`);
await client.close();
