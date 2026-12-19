import { betterAuth } from 'better-auth';
import { mongodbAdapter } from '@better-auth/mongo-adapter';
import { client, dbSync } from './db.js';

const trusted = (process.env.CLIENT_URL || '')
  .split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);

// Vercel always serves over HTTPS even if BETTER_AUTH_URL env is stale/localhost.
const isHttpsBase = (process.env.BETTER_AUTH_URL || '').startsWith('https://') || !!process.env.VERCEL;

export const auth = betterAuth({
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL?.replace(/\/+$/, ''),
  trustedOrigins: trusted,
  // Frontend and backend live on different vercel.app subdomains = cross-site.
  // Default SameSite=Lax cookies are not stored/sent on cross-site fetch, so the
  // session never sticks in production (login succeeds, then every session check
  // reads as logged-out). SameSite=None + Secure is required for cross-site cookies.
  advanced: isHttpsBase
    ? { defaultCookieAttributes: { sameSite: 'none', secure: true } }
    : {},
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
    maxPasswordLength: 128,
  },
  database: mongodbAdapter(dbSync, { client }),
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID || '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    },
  },
  user: {
    additionalFields: {
      role: {
        type: ['customer', 'vendor', 'admin'],
        required: false,
        defaultValue: 'customer',
        input: true,
      },
      premium: { type: 'boolean', required: false, defaultValue: false, input: false },
      subscriptionPlan: { type: ['free', 'premium'], required: false, defaultValue: 'free', input: false },
      isBlocked: { type: 'boolean', required: false, defaultValue: false, input: false },
      businessName: { type: 'string', required: false, input: true },
      subscriptionExpiresAt: { type: 'date', required: false, input: false },
    },
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          // Admin can NEVER be created via public registration. Premium/blocked are server-only.
          const role = user.role === 'vendor' ? 'vendor' : 'customer';
          return {
            data: {
              ...user,
              role,
              premium: false,
              subscriptionPlan: 'free',
              isBlocked: false,
            },
          };
        },
      },
    },
  },
});
