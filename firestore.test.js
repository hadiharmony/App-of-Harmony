const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} = require("@firebase/rules-unit-testing");

const PROJECT_ID = "gen-lang-client-0078074431";
const DATABASE_ID = "ai-studio-android-howitwor-69b50236-2373-4d94-b065-69fc1e19dbf8";
const WS_ID = "harmony-interior-hq";

let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: "127.0.0.1",
      port: 8085,
      rules: fs.readFileSync("firestore.rules", "utf8"),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

after(async () => {
  if (testEnv) await testEnv.cleanup();
});

function dbFor(uid) {
  if (!uid) return testEnv.unauthenticatedContext().firestore(DATABASE_ID);
  return testEnv.authenticatedContext(uid, { email: `${uid}@harmony.id` }).firestore(DATABASE_ID);
}

async function seedOwnerAndTeam() {
  const now = new Date(Date.now() - 2000);
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore(DATABASE_ID);
    await db.doc(`workspaces/${WS_ID}`).set({
      name: "Harmony Interior",
      ownerUid: "owner_1",
      createdAt: now,
      updatedAt: now,
    });
    await db.doc(`workspaces/${WS_ID}/members/owner_1`).set({
      uid: "owner_1",
      email: "owner@harmony.id",
      displayName: "Pemilik Harmony",
      role: "owner",
      active: true,
      createdAt: now,
      updatedAt: now,
    });
    await db.doc(`workspaces/${WS_ID}/members/installer_1`).set({
      uid: "installer_1",
      email: "teknisi@harmony.id",
      displayName: "Teknisi Pasang",
      role: "installer",
      active: true,
      createdAt: now,
      updatedAt: now,
    });
    await db.doc(`workspaces/${WS_ID}/members/finance_1`).set({
      uid: "finance_1",
      email: "finance@harmony.id",
      displayName: "Staf Keuangan",
      role: "finance",
      active: true,
      createdAt: now,
      updatedAt: now,
    });
  });
}

test("1. Denies all unauthenticated reads and writes", async () => {
  await seedOwnerAndTeam();
  const anon = dbFor(null);
  await assertFails(anon.doc(`workspaces/${WS_ID}`).get());
  await assertFails(anon.doc(`workspaces/${WS_ID}/settings/business`).get());
  await assertFails(anon.collection(`workspaces/${WS_ID}/orders`).get());
});

test("2. Denies non-member authenticated user from reading or writing business data", async () => {
  await seedOwnerAndTeam();
  const outsider = dbFor("outsider_99");
  await assertFails(outsider.doc(`workspaces/${WS_ID}/settings/business`).get());
  await assertFails(outsider.collection(`workspaces/${WS_ID}/orders`).get());
  await assertFails(outsider.collection(`workspaces/${WS_ID}/customers`).get());
});

test("3. Owner can bootstrap workspace, update settings, invite team member, and append activity log", async () => {
  const owner = dbFor("owner_1");
  const now = new Date(Date.now() - 1000);
  await assertSucceeds(
    owner.doc(`workspaces/${WS_ID}`).set({
      name: "Harmony Interior",
      ownerUid: "owner_1",
      createdAt: now,
      updatedAt: now,
    })
  );
  await assertSucceeds(
    owner.doc(`workspaces/${WS_ID}/members/owner_1`).set({
      uid: "owner_1",
      email: "owner@harmony.id",
      displayName: "Pemilik Harmony",
      role: "owner",
      active: true,
      createdAt: now,
      updatedAt: now,
    })
  );
  await assertSucceeds(
    owner.doc(`workspaces/${WS_ID}/settings/business`).set({
      businessName: "Harmony Interior",
      defaultDpPercent: 50,
      quotationValidityDays: 14,
      updatedAt: now,
      updatedBy: "owner_1",
    })
  );
  await assertSucceeds(
    owner.doc(`workspaces/${WS_ID}/activityLogs/log_1`).set({
      action: "SETTINGS_UPDATED",
      module: "settings",
      summary: "Pengaturan bisnis Harmony Interior disimpan",
      actorUid: "owner_1",
      actorName: "Pemilik Harmony",
      createdAt: now,
    })
  );
  // Activity logs must be immutable (append-only)
  await assertFails(owner.doc(`workspaces/${WS_ID}/activityLogs/log_1`).delete());
});

test("4. Enforces strict Role-Based Access Control across roles (Installer vs Finance vs Owner)", async () => {
  await seedOwnerAndTeam();
  const now = new Date(Date.now() - 1000);
  const installer = dbFor("installer_1");
  const finance = dbFor("finance_1");
  const owner = dbFor("owner_1");

  // Installer cannot modify settings or create payments
  await assertFails(
    installer.doc(`workspaces/${WS_ID}/settings/business`).set({
      businessName: "Hacked",
      defaultDpPercent: 0,
      quotationValidityDays: 7,
      updatedAt: now,
    })
  );
  await assertFails(
    installer.doc(`workspaces/${WS_ID}/payments/pay_1`).set({
      orderId: "ord_1",
      amount: 2500000,
      paymentType: "dp",
      method: "bank_transfer",
      createdAt: now,
      updatedAt: now,
      createdBy: "installer_1",
    })
  );

  // Finance CAN record customer payments, CANNOT delete payments (Owner only)
  await assertSucceeds(
    finance.doc(`workspaces/${WS_ID}/payments/pay_1`).set({
      orderId: "ord_1",
      amount: 2500000,
      paymentType: "dp",
      method: "bank_transfer",
      createdAt: now,
      updatedAt: now,
      createdBy: "finance_1",
    })
  );
  await assertFails(finance.doc(`workspaces/${WS_ID}/payments/pay_1`).delete());
  await assertSucceeds(owner.doc(`workspaces/${WS_ID}/payments/pay_1`).delete());
});

test("5. Validates Made-to-Order status enum and rejects invalid statuses", async () => {
  await seedOwnerAndTeam();
  const now = new Date(Date.now() - 1000);
  const owner = dbFor("owner_1");

  await assertSucceeds(
    owner.doc(`workspaces/${WS_ID}/orders/ord_001`).set({
      orderNumber: "HI-2026-001",
      customerId: "cust_001",
      customerName: "Ibu Anita",
      projectName: "Rumah Surabaya",
      status: "procurement_needed",
      totalAmount: 14500000,
      createdAt: now,
      updatedAt: now,
      createdBy: "owner_1",
    })
  );

  await assertFails(
    owner.doc(`workspaces/${WS_ID}/orders/ord_bad`).set({
      orderNumber: "HI-2026-002",
      customerId: "cust_001",
      status: "invalid_warehouse_stock",
      createdAt: now,
      updatedAt: now,
      createdBy: "owner_1",
    })
  );
});
