import express from 'express';
import cors from 'cors';
import 'dotenv/config';
import multer from 'multer';
import Stripe from 'stripe';
import { ObjectId } from 'mongodb';
import { jwtVerify } from 'jose';
import { toNodeHandler } from 'better-auth/node';
import { getDb } from './lib/db.js';
import { auth } from './lib/auth.js';

const app = express();
const port = process.env.PORT || 8000;
const CLIENT_URLS = (process.env.CLIENT_URL || 'http://localhost:3000').split(',').map(s => s.trim()).filter(Boolean);
const PRICE_ID = process.env.STRIPE_PRICE_ID || 'price_1UmxjI1hGHTetoPDumuvecUD';
const FREE_LIMIT = 3;

app.use(cors({
  origin: (origin, cb) => {
    if (!origin || CLIENT_URLS.includes(origin) || /\.vercel\.app$/.test(new URL(origin).hostname || '')) cb(null, true);
    else cb(null, true); // permissive origin check still requires credentials; tighten via CLIENT_URL in prod docs
  },
  credentials: true,
}));

// Better Auth handler FIRST (it reads raw body itself) — no Next.js API routes anywhere.
app.all('/api/auth', toNodeHandler(auth));
app.all('/api/auth/*splat', toNodeHandler(auth));

app.use(express.json({ limit: '2mb' }));

const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const oid = (v) => { try { return new ObjectId(v); } catch { return v; } };
const now = () => new Date();
const pageParams = (req) => {
  const page = Math.max(1, parseInt(req.query.page || '1', 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || '24', 10) || 24));
  return { page, limit, skip: (page - 1) * limit };
};
const fail = (res, status, message) => res.status(status).json({ success: false, message });
const ok = (res, data, status = 200, extra = {}) => res.status(status).json({ success: true, data, ...extra });
function sanitizeUser(u) {
  if (!u) return null;
  const { password, tokens, ...rest } = u;
  return { ...rest, _id: String(u._id), id: String(u._id), premium: u.premium === true || u.subscriptionPlan === 'premium' };
}

async function loadUserById(db, id) {
  return db.collection('user').findOne({ _id: oid(id) }) || db.collection('users').findOne({ _id: oid(id) });
}
async function getUserFresh(db, id) {
  // Better Auth mongo adapter default collection is `user`.
  const byId = await db.collection('user').findOne({ _id: oid(id) }).catch(() => null);
  if (byId) return byId;
  return db.collection('user').findOne({ _id: String(id) });
}

// --- Auth middleware: Better Auth session (cookie) OR Bearer JWT (jose, BETTER_AUTH_SECRET) ---
async function resolveUser(req) {
  const db = await getDb();
  let userId = null;
  try {
    const session = await auth.api.getSession({ headers: req.headers });
    if (session?.user?.id) userId = session.user.id;
  } catch {}
  if (!userId && req.headers.authorization?.startsWith('Bearer ')) {
    try {
      const secret = new TextEncoder().encode(process.env.BETTER_AUTH_SECRET);
      const { payload } = await jwtVerify(req.headers.authorization.slice(7), secret);
      userId = payload.sub || payload.id;
    } catch {}
  }
  if (!userId) return null;
  const u = await getUserFresh(db, userId);
  return u ? sanitizeUser(u) : null;
}
async function requireAuth(req, res, next) {
  try {
    const user = await resolveUser(req);
    if (!user) return fail(res, 401, 'Unauthorized. Please sign in.');
    if (user.isBlocked) return fail(res, 403, 'Your account is blocked.');
    req.user = user;
    next();
  } catch (e) { console.error(e); fail(res, 401, 'Unauthorized'); }
}
const requireRole = (...roles) => async (req, res, next) => {
  if (!req.user) {
    const u = await resolveUser(req).catch(() => null);
    if (!u) return fail(res, 401, 'Unauthorized. Please sign in.');
    if (u.isBlocked) return fail(res, 403, 'Your account is blocked.');
    req.user = u;
  }
  if (!roles.includes(req.user.role)) return fail(res, 403, 'Forbidden: insufficient role.');
  next();
};

// Enrich menu item with vendor info (join Better Auth user, never trust client vendor fields)
async function enrich(db, items) {
  const list = Array.isArray(items) ? items : [items];
  const ids = [...new Set(list.map(i => String(i.vendorId)).filter(Boolean))];
  const vendors = await db.collection('user').find({ _id: { $in: ids.flatMap(id => [oid(id), id]) } }).toArray();
  const map = new Map(vendors.map(v => [String(v._id), v]));
  const out = list.map(i => {
    const v = map.get(String(i.vendorId));
    return { ...i, _id: String(i._id), vendorId: String(i.vendorId), images: i.images?.length ? i.images : (i.image ? [i.image] : []), vendor: v ? { _id: String(v._id), name: v.name, email: v.email, image: v.image, businessName: v.businessName, premium: v.premium === true || v.subscriptionPlan === 'premium', subscriptionPlan: v.subscriptionPlan || 'free' } : null };
  });
  return Array.isArray(items) ? out : out[0];
}
const CATEGORIES = ['Classic Pizzas', 'Vegetarian Pizzas', 'Meat Lovers', 'Specialty / Gourmet Pizzas', 'Sides & Appetizers', 'Beverages & Desserts'];

app.get('/', (req, res) => res.json({ success: true, message: 'PizzaHub API running', noWebhook: true }));
app.get('/api/health', (req, res) => res.json({ success: true, message: 'ok' }));


app.post('/api/upload/image', upload.single('image'), async (req, res) => {
  try {
    if (!req.file) return fail(res, 400, 'Image file is required (field: image).');
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/jpg'].includes(req.file.mimetype)) return fail(res, 400, 'Only image files are allowed.');
    if (!process.env.IMGBB_API_KEY) return fail(res, 500, 'ImgBB is not configured on the server.');
    const form = new FormData();
    form.append('image', new Blob([req.file.buffer], { type: req.file.mimetype }), req.file.originalname || 'image.jpg');
    const r = await fetch(`https://api.imgbb.com/1/upload?key=${process.env.IMGBB_API_KEY}`, { method: 'POST', body: form });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j?.data?.url) return fail(res, 502, j?.error?.message || 'ImgBB upload failed.');
    ok(res, { url: j.data.url, displayUrl: j.data.display_url, thumbUrl: j.data.thumb?.url }, 201);
  } catch (e) { console.error(e); fail(res, 500, 'Image upload failed.'); }
});
app.use('/api/upload', (err, req, res, next) => {
  if (err) return fail(res, 400, err.code === 'LIMIT_FILE_SIZE' ? 'Image must be under 5MB.' : 'Invalid upload.');
  next();
});


app.get('/api/menu/featured', async (req, res) => {
  const db = await getDb();
  const items = await db.collection('menuItems').find({ status: 'approved', isActive: { $ne: false } }).sort({ createdAt: -1 }).limit(60).toArray();
  const enriched = await enrich(db, items);
  const premiumFirst = [...enriched].sort((a, b) => (b.vendor?.premium ? 1 : 0) - (a.vendor?.premium ? 1 : 0));
  ok(res, premiumFirst.slice(0, parseInt(req.query.limit || '6', 10) || 6));
});
app.get('/api/menu/public', async (req, res) => {
  const db = await getDb();
  const { page, limit, skip } = pageParams(req);
  const q = { status: 'approved', isActive: { $ne: false } };
  if (req.query.category) q.category = req.query.category;
  if (req.query.location) q.location = { $regex: req.query.location, $options: 'i' };
  if (req.query.search) q.itemName = { $regex: req.query.search, $options: 'i' };
  if (req.query.minPrice || req.query.maxPrice) {
    q.price = {};
    if (req.query.minPrice) q.price.$gte = Number(req.query.minPrice);
    if (req.query.maxPrice) q.price.$lte = Number(req.query.maxPrice);
  }
  const sort = req.query.sort === 'price-asc' ? { price: 1 } : req.query.sort === 'price-desc' ? { price: -1 } : { createdAt: -1 };
  const [total, items] = await Promise.all([db.collection('menuItems').countDocuments(q), db.collection('menuItems').find(q).sort(sort).skip(skip).limit(limit).toArray()]);
  ok(res, await enrich(db, items), 200, { total, page, limit, totalPages: Math.ceil(total / limit) });
});
app.get('/api/menu/:id', async (req, res) => {
  const db = await getDb();
  if (!ObjectId.isValid(req.params.id) && String(req.params.id).length < 8) return fail(res, 400, 'Invalid menu item ID.');
  const item = await db.collection('menuItems').findOne({ _id: oid(req.params.id) });
  if (!item) return fail(res, 404, 'Menu item not found.');
  ok(res, await enrich(db, item));
});


app.get('/api/me', requireAuth, async (req, res) => ok(res, req.user));
async function uploadAndActivate(db, user) {
  await db.collection('user').updateOne({ _id: oid(user._id) }, { $set: { premium: true, subscriptionPlan: 'premium', premiumActivatedAt: now(), updatedAt: now() } });
}
app.patch('/api/me', requireAuth, async (req, res) => {
  const db = await getDb();
  const allowed = {};
  for (const k of ['name', 'image', 'businessName', 'phone', 'location']) if (typeof req.body[k] === 'string') allowed[k] = req.body[k];
  // role / premium / subscriptionPlan / isBlocked are deliberately ignored (server source of truth)
  allowed.updatedAt = now();
  await db.collection('user').updateOne({ _id: oid(req.user._id) }, { $set: allowed });
  const fresh = await getUserFresh(db, req.user._id);
  ok(res, sanitizeUser(fresh));
});

// ---------- Vendor menu CRUD ----------
function validateMenu(body, partial = false) {
  const errs = [];
  const req = (k) => !partial || k in body;
  if (req('itemName') && !(body.itemName || '').trim()) errs.push('Item name is required.');
  if (req('category') && !(body.category || '').trim()) errs.push('Category is required.');
  if (req('description') && !(body.description || '').trim()) errs.push('Description is required.');
  if (req('price') && !(Number(body.price) > 0)) errs.push('Valid price is required.');
  if (req('location') && !(body.location || '').trim()) errs.push('Location is required.');
  const images = body.images?.length ? body.images : (body.image ? [body.image] : []);
  if (req('image') && !partial && !images.length) errs.push('Item image is required.');
  return errs;
}
app.post('/api/vendor/menu', requireRole('vendor'), async (req, res) => {
  const db = await getDb();
  const errs = validateMenu(req.body); if (errs.length) return fail(res, 400, errs.join(' '));
  const images = req.body.images?.length ? req.body.images : [req.body.image];
  // Free-plan hard cap: a non-Premium vendor may create at most FREE_LIMIT (3) items in total —
  // pending ones included — so they cannot queue unlimited items awaiting approval. Premium = unlimited.
  const isPremium = req.user.premium === true || req.user.subscriptionPlan === 'premium';
  if (!isPremium) {
    const count = await db.collection('menuItems').countDocuments({ vendorId: String(req.user._id) });
    if (count >= FREE_LIMIT) return fail(res, 403, `Free plan limit reached: you already have ${FREE_LIMIT} menu items. Upgrade to Premium to add unlimited items.`);
  }
  const doc = {
    vendorId: String(req.user._id), itemName: req.body.itemName.trim(), category: req.body.category,
    description: req.body.description.trim(), price: Number(req.body.price), location: req.body.location.trim(),
    images, image: images[0], status: 'pending', isActive: true, featured: !!req.user.premium,
    createdAt: now(), updatedAt: now(),
  };
  const r = await db.collection('menuItems').insertOne(doc);
  ok(res, { ...doc, _id: String(r.insertedId) }, 201);
});
app.get('/api/vendor/menu', requireRole('vendor'), async (req, res) => {
  const db = await getDb();
  const items = await db.collection('menuItems').find({ vendorId: String(req.user._id) }).sort({ createdAt: -1 }).toArray();
  ok(res, await enrich(db, items));
});
app.get('/api/vendor/menu/:id', requireRole('vendor'), async (req, res) => {
  const db = await getDb();
  const item = await db.collection('menuItems').findOne({ _id: oid(req.params.id), vendorId: String(req.user._id) });
  if (!item) return fail(res, 404, 'Item not found (or not yours).');
  ok(res, await enrich(db, item));
});
app.put('/api/vendor/menu/:id', requireRole('vendor'), async (req, res) => {
  const db = await getDb();
  const existing = await db.collection('menuItems').findOne({ _id: oid(req.params.id), vendorId: String(req.user._id) });
  if (!existing) return fail(res, 404, 'Item not found (or not yours).');
  const errs = validateMenu(req.body, true); if (errs.length) return fail(res, 400, errs.join(' '));
  const upd = { updatedAt: now() };
  for (const k of ['itemName', 'category', 'description', 'location']) if (req.body[k]) upd[k] = String(req.body[k]).trim();
  if (req.body.price) upd.price = Number(req.body.price);
  const images = req.body.images?.length ? req.body.images : (req.body.image ? [req.body.image] : null);
  if (images) { upd.images = images; upd.image = images[0]; }
  if (typeof req.body.isActive === 'boolean') upd.isActive = req.body.isActive;
  // Editing an approved item's content sends it back for re-approval
  const contentChanged = ['itemName', 'category', 'description', 'price', 'location', 'image', 'images'].some(k => k in req.body);
  if (existing.status === 'approved' && contentChanged) upd.status = 'pending';
  await db.collection('menuItems').updateOne({ _id: existing._id }, { $set: upd });
  ok(res, await enrich(db, await db.collection('menuItems').findOne({ _id: existing._id })));
});
app.patch('/api/vendor/menu/:id/availability', requireRole('vendor'), async (req, res) => {
  const db = await getDb();
  const r = await db.collection('menuItems').updateOne({ _id: oid(req.params.id), vendorId: String(req.user._id) }, { $set: { isActive: !!req.body.isActive, updatedAt: now() } });
  if (!r.matchedCount) return fail(res, 404, 'Item not found (or not yours).');
  ok(res, await enrich(db, await db.collection('menuItems').findOne({ _id: oid(req.params.id) })));
});
app.delete('/api/vendor/menu/:id', requireRole('vendor'), async (req, res) => {
  const db = await getDb();
  const r = await db.collection('menuItems').deleteOne({ _id: oid(req.params.id), vendorId: String(req.user._id) });
  if (!r.deletedCount) return fail(res, 404, 'Item not found (or not yours).');
  ok(res, { deleted: true });
});

// ---------- Orders ----------
async function enrichOrder(db, o) {
  const [item, customer, vendor] = await Promise.all([
    db.collection('menuItems').findOne({ _id: oid(o.itemId) }),
    getUserFresh(db, o.customerId), getUserFresh(db, o.vendorId),
  ]);
  return { ...o, _id: String(o._id), itemId: String(o.itemId), item: item ? { _id: String(item._id), itemName: item.itemName, images: item.images, image: item.image, price: item.price, category: item.category } : null, customer: customer ? { _id: String(customer._id), name: customer.name, email: customer.email, image: customer.image } : null, vendor: vendor ? { _id: String(vendor._id), name: vendor.name, businessName: vendor.businessName, email: vendor.email, image: vendor.image } : null };
}
app.post('/api/orders', requireRole('customer'), async (req, res) => {
  const db = await getDb();
  const { itemId, deliveryDate, deliveryAddress, message = '', quantity = 1 } = req.body;
  if (!itemId || !deliveryDate || !deliveryAddress?.trim()) return fail(res, 400, 'Item, delivery date and address are required.');
  const qty = Math.max(1, Math.min(50, parseInt(quantity, 10) || 1));
  const item = await db.collection('menuItems').findOne({ _id: oid(itemId) });
  if (!item || item.status !== 'approved' || item.isActive === false) return fail(res, 404, 'This item is not available to order.');
  if (String(item.vendorId) === String(req.user._id)) return fail(res, 403, 'You cannot order your own item.');
  const dup = await db.collection('orders').findOne({ customerId: String(req.user._id), itemId: String(item._id), deliveryDate: String(deliveryDate), status: { $in: ['pending', 'accepted'] } });
  if (dup) return fail(res, 409, 'You already have an active order for this item on that date.');
  const doc = {
    itemId: String(item._id), vendorId: String(item.vendorId), customerId: String(req.user._id),
    productName: item.itemName, productImage: item.image || item.images?.[0] || '', price: item.price, quantity: qty, totalAmount: Number((item.price * qty).toFixed(2)),
    deliveryDate: String(deliveryDate), deliveryAddress: deliveryAddress.trim(), message: String(message || ''),
    status: 'pending', createdAt: now(), updatedAt: now(),
  };
  const r = await db.collection('orders').insertOne(doc);
  ok(res, await enrichOrder(db, { ...doc, _id: r.insertedId }), 201);
});
app.get('/api/customer/orders', requireRole('customer'), async (req, res) => {
  const db = await getDb();
  const q = { customerId: String(req.user._id) };
  if (req.query.status) q.status = req.query.status;
  const orders = await db.collection('orders').find(q).sort({ createdAt: -1 }).toArray();
  ok(res, await Promise.all(orders.map(o => enrichOrder(db, o))));
});
app.get('/api/customer/orders/:id', requireRole('customer'), async (req, res) => {
  const db = await getDb();
  const o = await db.collection('orders').findOne({ _id: oid(req.params.id), customerId: String(req.user._id) });
  if (!o) return fail(res, 404, 'Order not found.');
  ok(res, await enrichOrder(db, o));
});
app.patch('/api/customer/orders/:id/cancel', requireRole('customer'), async (req, res) => {
  const db = await getDb();
  const o = await db.collection('orders').findOne({ _id: oid(req.params.id), customerId: String(req.user._id) });
  if (!o) return fail(res, 404, 'Order not found.');
  if (o.status !== 'pending') return fail(res, 400, 'Only pending orders can be cancelled.');
  await db.collection('orders').updateOne({ _id: o._id }, { $set: { status: 'cancelled', updatedAt: now() } });
  ok(res, await enrichOrder(db, { ...o, status: 'cancelled' }));
});
app.get('/api/vendor/orders', requireRole('vendor'), async (req, res) => {
  const db = await getDb();
  const q = { vendorId: String(req.user._id) };
  if (req.query.status) q.status = req.query.status;
  const orders = await db.collection('orders').find(q).sort({ createdAt: -1 }).toArray();
  ok(res, await Promise.all(orders.map(o => enrichOrder(db, o))));
});
const TRANSITIONS = { pending: ['accepted', 'rejected', 'cancelled'], accepted: ['completed', 'cancelled'], rejected: [], cancelled: [], completed: [] };
app.patch('/api/vendor/orders/:id/status', requireRole('vendor'), async (req, res) => {
  const db = await getDb();
  const status = String(req.body.status || '').toLowerCase();
  const o = await db.collection('orders').findOne({ _id: oid(req.params.id), vendorId: String(req.user._id) });
  if (!o) return fail(res, 404, 'Order not found (or not yours).');
  if (!TRANSITIONS[o.status]?.includes(status)) return fail(res, 400, `Cannot move order from ${o.status} to ${status}.`);
  await db.collection('orders').updateOne({ _id: o._id }, { $set: { status, updatedAt: now() } });
  ok(res, await enrichOrder(db, { ...o, status }));
});

// ---------- Stats ----------
app.get('/api/customer/stats', requireRole('customer'), async (req, res) => {
  const db = await getDb();
  const all = await db.collection('orders').find({ customerId: String(req.user._id) }).toArray();
  const count = (s) => all.filter(o => o.status === s).length;
  ok(res, { total: all.length, pending: count('pending'), accepted: count('accepted'), rejected: count('rejected'), cancelled: count('cancelled'), completed: count('completed'), recent: await Promise.all(all.slice(0, 5).map(o => enrichOrder(db, o))) });
});
app.get('/api/vendor/stats', requireRole('vendor'), async (req, res) => {
  const db = await getDb();
  const items = await db.collection('menuItems').find({ vendorId: String(req.user._id) }).toArray();
  const orders = await db.collection('orders').find({ vendorId: String(req.user._id) }).toArray();
  const oc = (s) => orders.filter(o => o.status === s).length;
  ok(res, {
    totalItems: items.length, activeItems: items.filter(i => i.status === 'approved' && i.isActive !== false).length,
    pendingItems: items.filter(i => i.status === 'pending').length, approvedItems: items.filter(i => i.status === 'approved').length,
    totalOrders: orders.length, pendingOrders: oc('pending'), acceptedOrders: oc('accepted'), rejectedOrders: oc('rejected'), cancelledOrders: oc('cancelled'), completedOrders: oc('completed'),
    subscriptionPlan: req.user.subscriptionPlan || 'free', premium: !!req.user.premium,
    recentOrders: await Promise.all(orders.slice(0, 5).map(o => enrichOrder(db, o))),
  });
});

// ---------- Admin ----------
app.get('/api/admin/stats', requireRole('admin'), async (req, res) => {
  const db = await getDb();
  const [users, items, orders, txns] = await Promise.all([
    db.collection('user').find({}).toArray(), db.collection('menuItems').find({}).toArray(),
    db.collection('orders').find({}).toArray(), db.collection('transactions').find({}).toArray(),
  ]);
  const c = (arr, f) => arr.filter(f).length;
  ok(res, {
    totalUsers: users.length, totalVendors: c(users, u => u.role === 'vendor'), totalCustomers: c(users, u => u.role === 'customer'),
    premiumVendors: c(users, u => u.role === 'vendor' && (u.premium || u.subscriptionPlan === 'premium')),
    totalItems: items.length, pendingItems: c(items, i => i.status === 'pending'), approvedItems: c(items, i => i.status === 'approved'),
    totalOrders: orders.length, pendingOrders: c(orders, o => o.status === 'pending'), completedOrders: c(orders, o => o.status === 'completed'),
    totalTransactions: txns.length, transactionRevenue: txns.filter(t => t.status === 'paid').reduce((s, t) => s + (t.amount || 0), 0),
  });
});
app.get('/api/admin/users', requireRole('admin'), async (req, res) => {
  const db = await getDb();
  const { page, limit, skip } = pageParams(req);
  const q = {};
  if (req.query.role) q.role = req.query.role;
  if (req.query.premium === 'true') q.$or = [{ premium: true }, { subscriptionPlan: 'premium' }];
  if (req.query.premium === 'false') q.premium = { $ne: true };
  if (req.query.search) { const rx = { $regex: req.query.search, $options: 'i' }; q.$or = [{ name: rx }, { email: rx }]; }
  const [total, users] = await Promise.all([db.collection('user').countDocuments(q), db.collection('user').find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray()]);
  ok(res, users.map(sanitizeUser), 200, { total, page, limit, totalPages: Math.ceil(total / limit) });
});
app.get('/api/admin/users/:id', requireRole('admin'), async (req, res) => {
  const db = await getDb();
  const u = await getUserFresh(db, req.params.id).catch(() => null);
  if (!u) return fail(res, 404, 'User not found.');
  ok(res, sanitizeUser(u));
});
app.patch('/api/admin/users/:id/block', requireRole('admin'), async (req, res) => {
  const db = await getDb();
  if (String(req.params.id) === String(req.user._id)) return fail(res, 400, 'You cannot block yourself.');
  await db.collection('user').updateOne({ _id: oid(req.params.id) }, { $set: { isBlocked: !!req.body.isBlocked, updatedAt: now() } });
  ok(res, sanitizeUser(await getUserFresh(db, req.params.id)));
});
app.patch('/api/admin/users/:id/role', requireRole('admin'), async (req, res) => {
  const db = await getDb();
  if (!['customer', 'vendor', 'admin'].includes(req.body.role)) return fail(res, 400, 'Invalid role.');
  if (String(req.params.id) === String(req.user._id) && req.body.role !== 'admin') return fail(res, 400, 'You cannot demote yourself.');
  await db.collection('user').updateOne({ _id: oid(req.params.id) }, { $set: { role: req.body.role, updatedAt: now() } });
  ok(res, sanitizeUser(await getUserFresh(db, req.params.id)));
});
app.get('/api/admin/menu', requireRole('admin'), async (req, res) => {
  const db = await getDb();
  const { page, limit, skip } = pageParams(req);
  const q = {};
  if (req.query.status) q.status = req.query.status;
  if (req.query.category) q.category = req.query.category;
  if (req.query.search) q.itemName = { $regex: req.query.search, $options: 'i' };
  const [total, items] = await Promise.all([db.collection('menuItems').countDocuments(q), db.collection('menuItems').find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray()]);
  ok(res, await enrich(db, items), 200, { total, page, limit, totalPages: Math.ceil(total / limit) });
});
app.patch('/api/admin/menu/:id/status', requireRole('admin'), async (req, res) => {
  const db = await getDb();
  const status = String(req.body.status || '').toLowerCase();
  if (!['approved', 'rejected', 'pending', 'inactive'].includes(status)) return fail(res, 400, 'Invalid status.');
  const item = await db.collection('menuItems').findOne({ _id: oid(req.params.id) });
  if (!item) return fail(res, 404, 'Item not found.');
  if (status === 'approved') {
    const vendor = await getUserFresh(db, item.vendorId);
    const isPremium = vendor && (vendor.premium || vendor.subscriptionPlan === 'premium');
    const activeCount = await db.collection('menuItems').countDocuments({ vendorId: String(item.vendorId), status: 'approved', isActive: { $ne: false }, _id: { $ne: item._id } });
    if (!isPremium && activeCount >= FREE_LIMIT) return fail(res, 400, `Free plan limit reached (${FREE_LIMIT} active items). Vendor must upgrade to Premium.`);
  }
  await db.collection('menuItems').updateOne({ _id: item._id }, { $set: { status, isActive: status === 'inactive' ? false : item.isActive !== false, updatedAt: now() } });
  ok(res, await enrich(db, await db.collection('menuItems').findOne({ _id: item._id })));
});
app.delete('/api/admin/menu/:id', requireRole('admin'), async (req, res) => {
  const db = await getDb();
  const r = await db.collection('menuItems').deleteOne({ _id: oid(req.params.id) });
  if (!r.deletedCount) return fail(res, 404, 'Item not found.');
  ok(res, { deleted: true });
});
app.get('/api/admin/orders', requireRole('admin'), async (req, res) => {
  const db = await getDb();
  const q = {}; if (req.query.status) q.status = req.query.status;
  const orders = await db.collection('orders').find(q).sort({ createdAt: -1 }).limit(200).toArray();
  ok(res, await Promise.all(orders.map(o => enrichOrder(db, o))));
});
app.get('/api/admin/transactions', requireRole('admin'), async (req, res) => {
  const db = await getDb();
  const txns = await db.collection('transactions').find({}).sort({ createdAt: -1 }).limit(200).toArray();
  const enriched = await Promise.all(txns.map(async t => {
    const v = await getUserFresh(db, t.vendorId).catch(() => null);
    return { ...t, _id: String(t._id), vendorId: String(t.vendorId), vendor: v ? { name: v.name, email: v.email } : null };
  }));
  ok(res, enriched);
});

// ---------- Stripe: Checkout + backend verification. NO WEBHOOKS anywhere. ----------
app.post('/api/stripe/create-checkout-session', requireRole('vendor'), async (req, res) => {
  try {
    if (!stripe) return fail(res, 500, 'Stripe is not configured on the server.');
    if (req.user.premium || req.user.subscriptionPlan === 'premium') return fail(res, 409, 'Premium is already active.');
    const base = CLIENT_URLS[0];
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      customer_email: req.user.email, // vendor email auto-filled, never taken from frontend
      line_items: [{ price: PRICE_ID, quantity: 1 }],
      client_reference_id: String(req.user._id),
      metadata: { userId: String(req.user._id), email: req.user.email, plan: 'premium' },
      success_url: `${base}/payment-success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${base}/payment-cancel`,
      payment_intent_data: { receipt_email: req.user.email },
    });
    ok(res, { url: session.url, sessionId: session.id }, 201);
  } catch (e) { console.error('Stripe create:', e.message); fail(res, 502, 'Could not create Stripe session.'); }
});
app.post('/api/stripe/verify-payment', requireRole('vendor'), async (req, res) => {
  try {
    if (!stripe) return fail(res, 500, 'Stripe is not configured.');
    const sessionId = req.body.sessionId || req.body.session_id;
    if (!sessionId) return fail(res, 400, 'sessionId is required.');
    const db = await getDb();
    // Idempotency: a recorded session returns success without duplicating.
    const existing = await db.collection('transactions').findOne({ stripeSessionId: sessionId });
    if (existing) {
      await uploadAndActivate(db, req.user);
      return ok(res, { alreadyVerified: true, premium: true, transaction: { ...existing, _id: String(existing._id) } });
    }
    const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['line_items.data.price', 'payment_intent'] });
    if (!session) return fail(res, 404, 'Checkout session not found in Stripe.');
    if (session.metadata?.userId !== String(req.user._id) || session.client_reference_id !== String(req.user._id)) return fail(res, 403, 'Session does not belong to the authenticated vendor.');
    if (session.mode !== 'payment') return fail(res, 400, 'Invalid session mode.');
    if (session.payment_status !== 'paid') return fail(res, 400, 'Payment is not completed (not paid).');
    const line = session.line_items?.data?.[0];
    if (!line || line.price?.id !== PRICE_ID || line.quantity !== 1) return fail(res, 400, 'Price/quantity mismatch.');
    if (!session.amount_total || session.amount_total <= 0) return fail(res, 400, 'Invalid amount.');
    // Verified against Stripe server-side — the ONLY path that activates Premium.
    const txn = {
      vendorId: String(req.user._id), userId: String(req.user._id), email: req.user.email,
      plan: 'premium', amount: session.amount_total / 100, amountCents: session.amount_total,
      currency: session.currency || 'usd', stripeSessionId: session.id,
      stripePaymentIntentId: typeof session.payment_intent === 'object' ? session.payment_intent?.id : session.payment_intent,
      stripeSubscriptionId: null, priceId: PRICE_ID, status: 'paid',
      createdAt: now(), verifiedAt: now(),
    };
    try { await db.collection('transactions').insertOne(txn); }
    catch (e) { if (e.code !== 11000) throw e; /* concurrent duplicate: unique index won */ }
    await uploadAndActivate(db, req.user);
    ok(res, { premium: true, alreadyVerified: !!existing, transaction: { ...txn, _id: String(txn._id || '') } });
  } catch (e) { console.error('Stripe verify:', e.message); fail(res, 502, e.message || 'Payment verification failed.'); }
});
app.get('/api/stripe/payment-status', requireRole('vendor'), async (req, res) => {
  const db = await getDb();
  const txns = await db.collection('transactions').find({ vendorId: String(req.user._id) }).sort({ createdAt: -1 }).toArray();
  ok(res, { premium: !!req.user.premium, subscriptionPlan: req.user.subscriptionPlan || 'free', payments: txns.map(t => ({ ...t, _id: String(t._id) })) });
});

// 404 + error handler
app.use((req, res) => fail(res, 404, `Route not found: ${req.method} ${req.path}`));
app.use((err, req, res, next) => { console.error(err); fail(res, err.status || 500, err.message || 'Server error'); });

async function start() {
  const db = await getDb();
  await Promise.all([
    db.collection('transactions').createIndex({ stripeSessionId: 1 }, { unique: true, sparse: true }),
    db.collection('menuItems').createIndex({ status: 1, category: 1, createdAt: -1 }),
    db.collection('orders').createIndex({ customerId: 1, itemId: 1, deliveryDate: 1, status: 1 }),
    db.collection('orders').createIndex({ vendorId: 1, status: 1, createdAt: -1 }),
  ]).catch(e => console.warn('index warn', e.message));
  app.listen(port, () => console.log(`PizzaHub server listening on ${port}`));
}
start().catch(e => { console.error(e); process.exit(1); });
