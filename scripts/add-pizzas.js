// Adds more pizzas to the demo vendor's menu (approved, public), each with its own photo.
import 'dotenv/config';
import { MongoClient } from 'mongodb';
const NEW_ITEMS = [
  ['Spicy Salami Supreme', 'Meat Lovers', 'Spicy salami, mozzarella, chilli flakes and oregano.', 17.99, 'Dhaka — Mirpur', 'https://images.unsplash.com/photo-1571407970349-bc81e7e96d47?w=900&q=80'],
  ['BBQ Chicken Supreme', 'Meat Lovers', 'Smoky BBQ chicken, red onion and mozzarella.', 18.49, 'Dhaka — Uttara', 'https://images.unsplash.com/photo-1595854341625-f33ee10dbf94?w=900&q=80'],
  ['Mushroom Swiss Melt', 'Vegetarian Pizzas', 'Wild mushrooms, Swiss cheese and garlic oil.', 14.49, 'Dhaka — Gulshan', 'https://images.unsplash.com/photo-1511689660979-10d2b1aada49?w=900&q=80'],
  ['Four Cheese Melt', 'Classic Pizzas', 'Mozzarella, cheddar, parmesan and gorgonzola.', 15.99, 'Dhaka — Dhanmondi', 'https://images.unsplash.com/photo-1600028068383-ea11a7a101f3?w=900&q=80'],
  ['Wood-Fired Special', 'Specialty / Gourmet Pizzas', 'Chef special, wood-fired with premium toppings.', 20.99, 'Dhaka — Gulshan', 'https://images.unsplash.com/photo-1574126154517-d1e0d89ef734?w=900&q=80'],
  ['Hawaiian Tropical', 'Classic Pizzas', 'Pineapple, chicken and mozzarella on a classic base.', 14.99, 'Dhaka — Uttara', 'https://images.unsplash.com/photo-1595295333158-4742f28fbd85?w=900&q=80'],
];
const client = new MongoClient(process.env.MONGODB_URI);
await client.connect();
const db = client.db('pizzahubDB');
const demo = await db.collection('menuItems').findOne({ itemName: 'Margherita Blast' });
if (!demo) { console.error('Demo vendor item not found — run seed first.'); await client.close(); process.exit(1); }
for (const [itemName, category, description, price, location, image] of NEW_ITEMS) {
  if (await db.collection('menuItems').findOne({ itemName })) { console.log('skip (exists):', itemName); continue; }
  await db.collection('menuItems').insertOne({
    vendorId: String(demo.vendorId), itemName, category, description, price, location,
    images: [image], image, status: 'approved', isActive: true, createdAt: new Date(), updatedAt: new Date(),
  });
  console.log('added:', itemName);
}
const pizzaCats = ['Classic Pizzas', 'Vegetarian Pizzas', 'Meat Lovers', 'Specialty / Gourmet Pizzas'];
for (const cat of pizzaCats) {
  console.log(cat, 'approved public items:', await db.collection('menuItems').countDocuments({ category: cat, status: 'approved', isActive: { $ne: false } }));
}
await client.close();
