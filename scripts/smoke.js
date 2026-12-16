// End-to-end smoke test against a running server (node index.js first).
import 'dotenv/config';
import { MongoClient } from 'mongodb';
const ORIGIN = { Origin: 'http://localhost:3000', 'Content-Type': 'application/json' };
const BASE = 'http://localhost:8000';
async function auth(email, password, role, name) {
  let r = await fetch(`${BASE}/api/auth/sign-up/email`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ name, email, password, role }) });
  let cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  if (!cookie) { r = await fetch(`${BASE}/api/auth/sign-in/email`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ email, password }) }); cookie = (r.headers.get('set-cookie') || '').split(';')[0]; }
  return cookie;
}
const adminCookie = await auth('admin@pizzahub.local', 'Admin1234', 'customer', 'PizzaHub Admin');
const customerCookie = await auth('demo-customer@pizzahub.local', 'Demo1234', 'customer', 'Demo Customer');
const client = new MongoClient(process.env.MONGODB_URI); await client.connect();
const db = client.db('pizzahubDB');
console.log('promote admin:', (await db.collection('user').updateOne({ email: 'admin@pizzahub.local' }, { $set: { role: 'admin' } })).modifiedCount);
console.log('approve seed items:', (await db.collection('menuItems').updateMany({ status: 'pending' }, { $set: { status: 'approved' } })).modifiedCount);
await client.close();
const pub = await (await fetch(`${BASE}/api/menu/public`)).json();
console.log('public approved items:', pub.data?.length);
const itemId = pub.data[0]._id;
const ordR = await fetch(`${BASE}/api/orders`, { method: 'POST', headers: { ...ORIGIN, Cookie: customerCookie }, body: JSON.stringify({ itemId, deliveryDate: '2026-12-20', deliveryAddress: 'House 1, Road 2, Dhanmondi', message: 'Extra cheese', quantity: 2 }) });
const ord = await ordR.json();
console.log('customer order:', ordR.status, ord.data?.status, 'total=', ord.data?.totalAmount);
const dupR = await fetch(`${BASE}/api/orders`, { method: 'POST', headers: { ...ORIGIN, Cookie: customerCookie }, body: JSON.stringify({ itemId, deliveryDate: '2026-12-20', deliveryAddress: 'House 1', quantity: 1 }) });
console.log('duplicate order blocked:', dupR.status, (await dupR.json()).message);
const stats = await (await fetch(`${BASE}/api/admin/stats`, { headers: { Cookie: adminCookie } })).json();
console.log('admin stats ok:', stats.success, JSON.stringify(stats.data).slice(0, 220));
console.log('unauth admin blocked:', (await fetch(`${BASE}/api/admin/users`)).status);
console.log('customer-as-admin blocked:', (await fetch(`${BASE}/api/admin/users`, { headers: { Cookie: customerCookie } })).status);
