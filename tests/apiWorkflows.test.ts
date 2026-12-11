import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const tempDbPath = path.join(os.tmpdir(), `chitflow-test-${Date.now()}.db`);
process.env.SQLITE_DB_PATH = tempDbPath;
process.env.NODE_ENV = 'test';

let server: Server;
let baseUrl = '';
let superCookie = '';
let adminCookie = '';

async function req(
  pathname: string,
  options: RequestInit & { cookie?: string } = {},
) {
  const { cookie, ...init } = options;
  const res = await fetch(`${baseUrl}${pathname}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
      ...(init.headers || {}),
    },
  });
  const setCookie = res.headers.get('set-cookie');
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body, setCookie };
}

beforeAll(async () => {
  const mod = await import('../server/index');
  server = mod.app.listen(0);
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  const dbMod = await import('../server/db/database');
  dbMod.db.close();
  if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
});

describe('End-to-End API, Security, Financial & Workflow Verification', () => {
  it('blocks unauthenticated access to protected endpoints', async () => {
    const res = await req('/api/customers');
    expect(res.status).toBe(401);
  });

  it('completes initial setup with Super Admin and Second Admin (hashed passwords) & enforces RBAC', async () => {
    const status = await req('/api/auth/status');
    expect(status.body.needsInitialSetup).toBe(true);

    const setup = await req('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        superAdmin: {
          fullName: 'Owner SuperAdmin',
          username: 'owner_sa',
          email: 'owner@test.in',
          password: 'StrongPassword123!',
        },
        secondAdmin: {
          fullName: 'Ops Admin',
          username: 'ops_admin',
          email: 'ops@test.in',
          password: 'StrongPassword456!',
        },
      }),
    });
    expect(setup.status).toBe(201);
    expect(setup.setCookie).toBeTruthy();
    superCookie = setup.setCookie!.split(';')[0];

    // Log in as second Admin and verify RBAC restriction on /api/admin/users
    const adminLogin = await req('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'ops_admin', password: 'StrongPassword456!' }),
    });
    expect(adminLogin.status).toBe(200);
    adminCookie = adminLogin.setCookie!.split(';')[0];

    const forbiddenUsers = await req('/api/admin/users', { cookie: adminCookie });
    expect(forbiddenUsers.status).toBe(403);

    const allowedUsers = await req('/api/admin/users', { cookie: superCookie });
    expect(allowedUsers.status).toBe(200);
    expect(allowedUsers.body.users).toHaveLength(2);
  });

  it('manages customers, prevents duplicate mobile numbers, and runs complete Fixed Chit + Payment + Receipt + Payout lifecycle', async () => {
    // 1. Create two customers
    const c1 = await req('/api/customers', {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({
        fullName: 'Test Customer One',
        mobile: '9900112233',
        email: 'c1@test.in',
        address: '10 MG Road, Bengaluru',
        registrationDate: '2026-07-01',
        status: 'ACTIVE',
      }),
    });
    expect(c1.status).toBe(201);
    const cust1Id = c1.body.customer.id;

    // Duplicate mobile prevented
    const dup = await req('/api/customers', {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({
        fullName: 'Duplicate Mobile User',
        mobile: '9900112233',
        address: 'Other Address',
        registrationDate: '2026-07-01',
        status: 'ACTIVE',
      }),
    });
    expect(dup.status).toBe(409);

    const c2 = await req('/api/customers', {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({
        fullName: 'Test Customer Two',
        mobile: '9900112244',
        address: '20 Residency Road, Bengaluru',
        registrationDate: '2026-07-01',
        status: 'ACTIVE',
      }),
    });
    expect(c2.status).toBe(201);
    const cust2Id = c2.body.customer.id;

    // 2. Create Fixed Chit Series A Group (unique withdrawal month enforced)
    const grp = await req('/api/fixed-chit/groups', {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({
        groupName: 'Test Series A Batch',
        seriesCode: 'A',
        startDate: '2026-07-01',
        enforceUniqueWithdrawalMonth: true,
      }),
    });
    expect(grp.status).toBe(201);
    const groupId = grp.body.group.id;

    // 3. Register Customer 1 in Withdrawal Month 7 (total payable must be ₹1,09,120)
    const reg1 = await req('/api/fixed-chit/memberships', {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({
        customerId: cust1Id,
        groupId,
        withdrawalMonth: 7,
        registrationDate: '2026-07-01',
      }),
    });
    expect(reg1.status).toBe(201);
    expect(reg1.body.membership.total_payable_paise).toBe(109_120 * 100);
    expect(reg1.body.membership.payout_amount_paise).toBe(96_000 * 100);

    // 4. Prevent duplicate withdrawal month 7 in the same group
    const dupSlot = await req('/api/fixed-chit/memberships', {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({
        customerId: cust2Id,
        groupId,
        withdrawalMonth: 7,
        registrationDate: '2026-07-01',
      }),
    });
    expect(dupSlot.status).toBe(409);

    // 5. Inspect generated 20 dues and record a partial payment + completion payment
    const detail = await req(`/api/fixed-chit/memberships/${reg1.body.membership.id}`, {
      cookie: superCookie,
    });
    expect(detail.status).toBe(200);
    expect(detail.body.dues).toHaveLength(20);
    const month1Due = detail.body.dues[0];
    expect(month1Due.installment_paise).toBe(5_000 * 100);

    // Partial payment ₹2,000
    const payPart = await req('/api/payments', {
      method: 'POST',
      cookie: adminCookie,
      body: JSON.stringify({
        chitCategory: 'FIXED',
        dueId: month1Due.id,
        amountPaise: 2_000 * 100,
        paymentMethod: 'UPI',
        paymentStatus: 'COMPLETED',
        paymentDate: '2026-07-05',
        transactionRef: 'UTR-TEST-001',
        idempotencyKey: 'KEY-PART-1',
      }),
    });
    expect(payPart.status).toBe(201);
    expect(payPart.body.receipt.receipt_number).toMatch(/^RCP-2026-/);

    // Duplicate transaction reference prevented
    const dupRef = await req('/api/payments', {
      method: 'POST',
      cookie: adminCookie,
      body: JSON.stringify({
        chitCategory: 'FIXED',
        dueId: month1Due.id,
        amountPaise: 1_000 * 100,
        paymentMethod: 'UPI',
        paymentStatus: 'COMPLETED',
        paymentDate: '2026-07-06',
        transactionRef: 'UTR-TEST-001',
        idempotencyKey: 'KEY-PART-DUP',
      }),
    });
    expect(dupRef.status).toBe(409);

    // Remaining ₹3,000 settles Month 1
    const payRest = await req('/api/payments', {
      method: 'POST',
      cookie: adminCookie,
      body: JSON.stringify({
        chitCategory: 'FIXED',
        dueId: month1Due.id,
        amountPaise: 3_000 * 100,
        paymentMethod: 'CASH',
        paymentStatus: 'COMPLETED',
        paymentDate: '2026-07-07',
        idempotencyKey: 'KEY-REST-1',
      }),
    });
    expect(payRest.status).toBe(201);
    expect(payRest.body.receipt.remaining_outstanding_paise).toBe(104_120 * 100);

    // 6. Disburse Fixed Payout & prevent duplicate payout
    const payout1 = await req(`/api/fixed-chit/memberships/${reg1.body.membership.id}/payout`, {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({
        payoutDate: '2027-01-05',
        paymentMethod: 'BANK_TRANSFER',
        transactionRef: 'NEFT-OUT-1',
      }),
    });
    expect(payout1.status).toBe(201);

    const payoutDup = await req(`/api/fixed-chit/memberships/${reg1.body.membership.id}/payout`, {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({
        payoutDate: '2027-01-06',
        paymentMethod: 'BANK_TRANSFER',
      }),
    });
    expect(payoutDup.status).toBe(409);

    // 7. Verify Reports reflect real DB figures
    const report = await req('/api/reports?type=DAILY_COLLECTION', { cookie: superCookie });
    expect(report.status).toBe(200);
    expect(report.body.summary.completedTotalPaise).toBe(5_000 * 100);
  });

  it('runs Bid Chit ₹3L auction finalization, reserved month 2, and audit logging', async () => {
    const schemes = await req('/api/bid-chit/schemes', { cookie: superCookie });
    const scheme3L = schemes.body.schemes.find((s: { scheme_code: string }) => s.scheme_code === 'BID_3L');

    const bg = await req('/api/bid-chit/groups', {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({
        groupName: 'Test 3L Group',
        schemeId: scheme3L.id,
        memberCount: 20,
        roundingPolicy: 'FLOOR',
        startDate: '2026-09-01',
      }),
    });
    expect(bg.status).toBe(201);
    const groupId = bg.body.group.id;

    // Enroll Customer 1
    const custs = await req('/api/customers', { cookie: superCookie });
    const mem = await req(`/api/bid-chit/groups/${groupId}/members`, {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({
        customerId: custs.body.customers[0].id,
        joinedDate: '2026-09-01',
      }),
    });
    expect(mem.status).toBe(201);

    // Finalize Month 1 with ₹50,000 bid
    const m1 = await req('/api/bid-chit/auctions/finalize', {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({
        bidGroupId: groupId,
        monthNumber: 1,
        auctionDate: '2026-09-05',
        winnerMemberId: mem.body.member.id,
        bidAmountPaise: 50_000 * 100,
      }),
    });
    expect(m1.status).toBe(200);
    expect(m1.body.calculation.installmentPaise).toBe(17_950 * 100);
    expect(m1.body.calculation.payoutPaise).toBe(250_000 * 100);

    // Finalize Month 2 (Reserved -> full ₹20,000 installment)
    const m2 = await req('/api/bid-chit/auctions/finalize', {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({
        bidGroupId: groupId,
        monthNumber: 2,
        auctionDate: '2026-10-05',
      }),
    });
    expect(m2.status).toBe(200);
    expect(m2.body.calculation.isReserved).toBe(true);
    expect(m2.body.calculation.installmentPaise).toBe(20_000 * 100);

    // Verify Audit logs recorded actions
    const logs = await req('/api/admin/audit-logs', { cookie: superCookie });
    expect(logs.status).toBe(200);
    expect(logs.body.logs.length).toBeGreaterThan(5);
  });
});
