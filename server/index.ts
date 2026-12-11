import 'dotenv/config';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { initializeDatabase, db } from './db/database';
import { authRouter } from './routes/authRoutes';
import { dashboardRouter } from './routes/dashboardRoutes';
import { customerRouter } from './routes/customerRoutes';
import { fixedChitRouter } from './routes/fixedChitRoutes';
import { bidChitRouter } from './routes/bidChitRoutes';
import { paymentRouter } from './routes/paymentRoutes';
import { reportRouter } from './routes/reportRoutes';
import { adminRouter } from './routes/adminRoutes';
import { kycRouter } from './routes/kycRoutes';
import { requireAuth } from './security/auth';

initializeDatabase();

export const app = express();
app.set('trust proxy', 1);
const PORT = Number(process.env.PORT || 4000);

app.use(
  cors({
    origin: true,
    credentials: true,
  }),
);
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'chitflow-pro-api' });
});

app.use('/api/auth', authRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/customers', customerRouter);
app.use('/api/fixed-chit', fixedChitRouter);
app.use('/api/bid-chit', bidChitRouter);
app.use('/api/payments', paymentRouter);
app.use('/api/reports', reportRouter);
app.use('/api/admin', adminRouter);
app.use('/api/kyc', kycRouter);

// Global search across customers, fixed groups, bid groups, and receipts
app.get('/api/search', requireAuth, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (!q || q.length < 2) {
    res.json({ customers: [], groups: [], receipts: [] });
    return;
  }
  const pat = `%${q}%`;

  const customers = db
    .prepare(
      `SELECT id, customer_code, full_name, mobile, status
       FROM customers
       WHERE LOWER(full_name) LIKE ? OR LOWER(customer_code) LIKE ? OR LOWER(mobile) LIKE ?
       LIMIT 6`,
    )
    .all(pat, pat, pat);

  const fixedGroups = db
    .prepare(
      `SELECT id, group_code, group_name, series_code, 'FIXED' as category
       FROM fixed_groups
       WHERE LOWER(group_name) LIKE ? OR LOWER(group_code) LIKE ?
       LIMIT 4`,
    )
    .all(pat, pat);

  const bidGroups = db
    .prepare(
      `SELECT id, group_code, group_name, 'BID' as category
       FROM bid_group
       WHERE LOWER(group_name) LIKE ? OR LOWER(group_code) LIKE ?
       LIMIT 4`,
    )
    .all(pat, pat);

  const receipts = db
    .prepare(
      `SELECT r.id, r.receipt_number, r.amount_paise, r.issued_date, c.full_name as customer_name
       FROM receipts r
       JOIN customers c ON c.id = r.customer_id
       WHERE LOWER(r.receipt_number) LIKE ? OR LOWER(c.full_name) LIKE ?
       LIMIT 5`,
    )
    .all(pat, pat);

  res.json({
    customers,
    groups: [...fixedGroups, ...bidGroups],
    receipts,
  });
});

// Serve built frontend in non-serverless production
const distPath = path.resolve(process.cwd(), 'dist');
if (!process.env.VERCEL && fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled API Error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

if (process.env.NODE_ENV !== 'test' && !process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`ChitFlow Pro API listening on http://localhost:${PORT}`);
  });
}

export default app;
