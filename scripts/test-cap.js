// Verifies the free-plan creation cap: a fresh free vendor can create 3 items, the 4th is rejected (403).
const BASE = 'http://localhost:8000';
const H = { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' };
const email = `cap-${Date.now()}@test.local`;
let r = await fetch(`${BASE}/api/auth/sign-up/email`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'Cap Tester', email, password: 'Demo1234', role: 'vendor', businessName: 'Cap Co' }) });
let cookie = (r.headers.get('set-cookie') || '').split(';')[0];
if (!cookie) { r = await fetch(`${BASE}/api/auth/sign-in/email`, { method: 'POST', headers: H, body: JSON.stringify({ email, password: 'Demo1234' }) }); cookie = (r.headers.get('set-cookie') || '').split(';')[0]; }
console.log('vendor signed in:', !!cookie, email);
for (let i = 1; i <= 4; i++) {
  const res = await fetch(`${BASE}/api/vendor/menu`, {
    method: 'POST', headers: { ...H, Cookie: cookie },
    body: JSON.stringify({ itemName: `Cap Pizza ${i}`, category: 'Classic Pizzas', description: 'Cap test item', price: 9.99, location: 'Dhaka', image: 'https://images.unsplash.com/photo-1513104890138-7c749659a591?w=900&q=80' }),
  });
  const j = await res.json().catch(() => ({}));
  console.log(`create #${i}:`, res.status, j.success ? 'ok (pending)' : j.message);
}
