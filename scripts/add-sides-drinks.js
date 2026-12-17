// Adds more Sides & Appetizers and Beverages & Desserts to the demo vendor's menu (approved, public).
import 'dotenv/config';
import { MongoClient } from 'mongodb';
const NEW_ITEMS = [
  ['Garlic Toast Bites', 'Sides & Appetizers', 'Crisp toasted bites with garlic butter and herbs.', 5.99, 'Dhaka — Dhanmondi', 'https://images.unsplash.com/photo-1572695157366-5e585ab2b69f?w=900&q=80'],
  ['Crispy Chicken Wings', 'Sides & Appetizers', 'Golden crispy wings tossed in your favourite sauce.', 9.99, 'Dhaka — Mirpur', 'https://images.unsplash.com/photo-1608039755401-742074f0548d?w=900&q=80'],
  ['Loaded Cheese Fries', 'Sides & Appetizers', 'Fries loaded with cheese sauce and seasoning.', 7.49, 'Dhaka — Uttara', 'https://images.unsplash.com/photo-1541592106381-b31e9677c0e5?w=900&q=80'],
  ['Mozzarella Sticks', 'Sides & Appetizers', 'Breaded mozzarella sticks with marinara dip.', 6.49, 'Dhaka — Gulshan', 'https://images.unsplash.com/photo-1626082927389-6cd097cdc6ec?w=900&q=80'],
  ['Chilled Soft Drink', 'Beverages & Desserts', 'Ice-cold fizzy soft drink (350ml).', 1.99, 'Dhaka — Dhanmondi', 'https://images.unsplash.com/photo-1554866585-cd94860890b7?w=900&q=80'],
  ['Fresh Lemonade', 'Beverages & Desserts', 'Fresh-squeezed lemonade, lightly sweetened.', 3.49, 'Dhaka — Mirpur', 'https://images.unsplash.com/photo-1621506289937-a8e4df240d0b?w=900&q=80'],
  ['Iced Tea', 'Beverages & Desserts', 'Chilled brewed iced tea with lemon.', 2.99, 'Dhaka — Uttara', 'https://images.unsplash.com/photo-1556679343-c7306c1976bc?w=900&q=80'],
  ['Fudge Brownie', 'Beverages & Desserts', 'Warm chocolate fudge brownie.', 4.99, 'Dhaka — Gulshan', 'https://images.unsplash.com/photo-1606313564200-e75d5e30476c?w=900&q=80'],
];
const client = new MongoClient(process.env.MONGODB_URI);
await client.connect();
const db = client.db('pizzahubDB');
const demo = await db.collection('menuItems').findOne({ itemName: 'Margherita Blast' });
if (!demo) { console.error('Demo vendor item not found — run seed first.'); await client.close(); process.exit(1); }
for (const [itemName, category, description, price, location, image] of NEW_ITEMS) {
  const exists = await db.collection('menuItems').findOne({ itemName });
  if (exists) { console.log('skip (exists):', itemName); continue; }
  await db.collection('menuItems').insertOne({
    vendorId: String(demo.vendorId), itemName, category, description, price, location,
    images: [image], image, status: 'approved', isActive: true, createdAt: new Date(), updatedAt: new Date(),
  });
  console.log('added:', itemName);
}
for (const cat of ['Sides & Appetizers', 'Beverages & Desserts']) {
  const n = await db.collection('menuItems').countDocuments({ category: cat, status: 'approved', isActive: { $ne: false } });
  console.log(cat, 'approved public items:', n);
}
await client.close();
