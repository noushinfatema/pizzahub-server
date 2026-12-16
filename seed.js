// Demo seed: run `npm run seed` while the server is running (PORT env / .env).
// Creates demo vendor + approved menu items via the real APIs. Admin is NOT seeded — promote manually (see README).
import 'dotenv/config';
const BASE = `http://localhost:${process.env.PORT || 8000}`;
async function signup(path, body) {
  const r = await fetch(`${BASE}/api/auth${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { r, j, cookie: r.headers.get('set-cookie') || '' };
}
const vendorEmail = 'demo-vendor@pizzahub.local';
const vendorPw = 'Demo1234';
let { cookie, j } = await signup('/sign-up/email', { name: 'Demo Slice House', email: vendorEmail, password: vendorPw, role: 'vendor', businessName: 'Demo Slice House' });
if (!cookie) {
  const s = await signup('/sign-in/email', { email: vendorEmail, password: vendorPw });
  cookie = s.cookie; j = s.j;
  if (!cookie) { console.error('Could not sign in demo vendor', s.j); process.exit(1); }
}
const cookieHeader = cookie.split(';')[0];
const me = await (await fetch(`${BASE}/api/me`, { headers: { Cookie: cookieHeader } })).json().catch(() => ({}));
console.log('vendor:', me?.data?.email || j?.user?.email);
// Each item gets a photo that matches its name/category.
const items = [
  ['Margherita Blast', 'Classic Pizzas', 'San Marzano tomato, fior di latte mozzarella, basil.', 12.99, 'Dhaka — Dhanmondi', 'https://images.unsplash.com/photo-1574071318508-1cdbab80d002?w=900&q=80'],
  ['Garden Veggie Supreme', 'Vegetarian Pizzas', 'Capsicum, mushroom, onion, sweet corn & olives.', 13.99, 'Dhaka — Uttara', 'https://images.unsplash.com/photo-1585238342024-78d387f4a707?w=900&q=80'],
  ['Pepperoni Feast', 'Meat Lovers', 'Double pepperoni, mozzarella, oregano.', 16.99, 'Dhaka — Mirpur', 'https://images.unsplash.com/photo-1628840042765-356cda07504e?w=900&q=80'],
  ['Truffle Gourmet Melt', 'Specialty / Gourmet Pizzas', 'Truffle oil, wild mushrooms, parmesan.', 19.99, 'Dhaka — Gulshan', 'https://images.unsplash.com/photo-1593560708920-61dd98c46a4e?w=900&q=80'],
  ['Cheesy Garlic Bites', 'Sides & Appetizers', 'Golden bites with garlic butter dip.', 6.99, 'Dhaka — Dhanmondi', 'https://images.unsplash.com/photo-1571091718767-18b5b1457add?w=900&q=80'],
  ['Choco Lava Cake', 'Beverages & Desserts', 'Warm chocolate lava cake + coke combo.', 8.99, 'Dhaka — Mirpur', 'https://images.unsplash.com/photo-1578985545062-69928b1d9587?w=900&q=80'],
];
for (const [itemName, category, description, price, location, image] of items) {
  const r = await fetch(`${BASE}/api/vendor/menu`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
    body: JSON.stringify({ itemName, category, description, price, location, image }),
  });
  console.log(itemName, r.status);
}
console.log('Done. Approve these items as admin in Admin Dashboard > Manage Menu Items.');
