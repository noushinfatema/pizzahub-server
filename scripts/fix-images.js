// One-off: give each seeded menu item the photo that matches its name (they previously shared one image).
import 'dotenv/config';
import { MongoClient } from 'mongodb';
const IMAGES = {
  'Margherita Blast': 'https://images.unsplash.com/photo-1574071318508-1cdbab80d002?w=900&q=80',
  'Garden Veggie Supreme': 'https://images.unsplash.com/photo-1585238342024-78d387f4a707?w=900&q=80',
  'Pepperoni Feast': 'https://images.unsplash.com/photo-1628840042765-356cda07504e?w=900&q=80',
  'Truffle Gourmet Melt': 'https://images.unsplash.com/photo-1593560708920-61dd98c46a4e?w=900&q=80',
  'Cheesy Garlic Bites': 'https://images.unsplash.com/photo-1571091718767-18b5b1457add?w=900&q=80',
  'Choco Lava Cake': 'https://images.unsplash.com/photo-1578985545062-69928b1d9587?w=900&q=80',
};
const client = new MongoClient(process.env.MONGODB_URI);
await client.connect();
const db = client.db('pizzahubDB');
for (const [itemName, url] of Object.entries(IMAGES)) {
  const r = await db.collection('menuItems').updateOne({ itemName }, { $set: { image: url, images: [url], updatedAt: new Date() } });
  console.log(itemName, 'matched=', r.matchedCount);
}
await client.close();
