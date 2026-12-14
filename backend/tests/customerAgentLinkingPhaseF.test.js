const request = require('supertest');
// Sales Agent creation uses a transaction (see salesAgentController.createAgent).
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');
const Customer = require('../models/Customer');
const SalesInquiry = require('../models/SalesInquiry');
const Invoice = require('../models/Invoice');

let app;
let adminToken;
let salesToken; // Sales/Buyer Manager - needed for sale-proposal creation (existing precedent)
let managerToken; // Warehouse Manager - HAS customers.edit (per the seeded permission matrix) but must NOT be able to assign a Sales Agent
let staffToken; // Warehouse Staff - for item creation
let approverToken;
let agentAId, agentBId;
let counter = 0;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@phasef.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@phasef.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@phasef.com', password: 'SalesPass123' })).body.data.token;

  // customers.edit/create is granted to Admin, Warehouse Manager and
  // Accounts (see backend/scripts/seedRolePermissions.js) - NOT Sales/Buyer
  // Manager, so Warehouse Manager is the correct "non-Admin but otherwise
  // permitted" role to exercise the new Admin-only agent-assignment guard
  // specifically, rather than being blocked earlier by the base permission.
  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Manager', email: 'manager@phasef.com', password: 'ManagerPass123', role: 'Warehouse Manager' });
  managerToken = (await request(app).post('/api/auth/login').send({ email: 'manager@phasef.com', password: 'ManagerPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@phasef.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  staffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@phasef.com', password: 'StaffPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Approver', email: 'approver@phasef.com', password: 'ApproverPass123', role: 'Owner/Approver' });
  approverToken = (await request(app).post('/api/auth/login').send({ email: 'approver@phasef.com', password: 'ApproverPass123' })).body.data.token;

  const agentA = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Phase F Agent A', email: 'phasefagenta@phasef.com', password: 'AgentPass123', commissionPercent: 10 });
  agentAId = agentA.body.data._id;
  const agentB = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Phase F Agent B', email: 'phasefagentb@phasef.com', password: 'AgentPass123', commissionPercent: 10 });
  agentBId = agentB.body.data._id;
}, 180000);

afterAll(async () => {
  await stopTestDb();
});

function uniqueSuffix() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

async function createCustomer(overrides = {}) {
  const suffix = uniqueSuffix();
  return request(app)
    .post('/api/customers')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Phase F Customer', phone: `98${suffix}`.slice(0, 10), ...overrides });
}

// -----------------------------------------------------------------------
// 1. Customer with / without Agent + backward compatibility
// -----------------------------------------------------------------------
describe('Customer Sales Agent assignment', () => {
  test('a customer can be created without a Sales Agent (existing behavior unchanged)', async () => {
    const res = await createCustomer();
    expect(res.status).toBe(201);
    expect(res.body.data.salesAgent).toBeFalsy();
  });

  test('an Admin can create a customer with a valid Sales Agent', async () => {
    const res = await createCustomer({ salesAgent: agentAId });
    expect(res.status).toBe(201);
    expect(res.body.data.salesAgent).toBe(agentAId);
  });

  test('a non-Admin cannot set a Sales Agent at all, even on create', async () => {
    const before = await Customer.countDocuments();
    const suffix = uniqueSuffix();
    const res = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ name: 'Blocked Customer', phone: `98${suffix}`.slice(0, 10), salesAgent: agentAId });
    expect(res.status).toBe(403);
    expect(await Customer.countDocuments()).toBe(before); // nothing created
  });

  test('a well-formed but nonexistent Sales Agent id is rejected', async () => {
    const res = await createCustomer({ salesAgent: '64b000000000000000000000' });
    expect(res.status).toBe(400);
  });

  test('an existing customer document created before this field existed continues to load and update without error', async () => {
    const suffix = uniqueSuffix();
    const legacy = await Customer.create({ customerId: `CUST-LEGACY-${suffix}`, name: 'Legacy Customer', phone: `98${suffix}`.slice(0, 10) });
    const fetched = await request(app).get(`/api/customers/${legacy._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.data.salesAgent).toBeFalsy();

    const updated = await request(app).put(`/api/customers/${legacy._id}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'Legacy Customer', phone: legacy.phone, notes: 'still works' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.notes).toBe('still works');
  });

  test('Admin can reassign an already-assigned customer to a different agent', async () => {
    const created = await createCustomer({ salesAgent: agentAId });
    const id = created.body.data._id;
    const reassigned = await request(app).put(`/api/customers/${id}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'Phase F Customer', phone: created.body.data.phone, salesAgent: agentBId });
    expect(reassigned.status).toBe(200);
    expect(reassigned.body.data.salesAgent).toBe(agentBId);
  });

  test('a non-Admin cannot change an existing assignment, and the value is unchanged', async () => {
    const created = await createCustomer({ salesAgent: agentAId });
    const id = created.body.data._id;
    const res = await request(app).put(`/api/customers/${id}`).set('Authorization', `Bearer ${managerToken}`).send({ name: 'Phase F Customer', phone: created.body.data.phone, salesAgent: agentBId });
    expect(res.status).toBe(403);
    expect((await Customer.findById(id)).salesAgent.toString()).toBe(agentAId);
  });

  // Regression safety: the generic form round-trips the unchanged value on
  // every save - a non-Admin editing unrelated fields on an
  // already-assigned customer must NOT be blocked just because that
  // unchanged value is present in the body.
  test('a non-Admin CAN edit other fields on an already-assigned customer, as long as the agent value is unchanged', async () => {
    const created = await createCustomer({ salesAgent: agentAId });
    const id = created.body.data._id;
    const res = await request(app)
      .put(`/api/customers/${id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ name: 'Phase F Customer', phone: created.body.data.phone, notes: 'unrelated edit', salesAgent: agentAId });
    expect(res.status).toBe(200);
    expect(res.body.data.notes).toBe('unrelated edit');
    expect(res.body.data.salesAgent).toBe(agentAId);
  });

  test('a customer can have its agent cleared by Admin', async () => {
    const created = await createCustomer({ salesAgent: agentAId });
    const id = created.body.data._id;
    const cleared = await request(app).put(`/api/customers/${id}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'Phase F Customer', phone: created.body.data.phone, salesAgent: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.salesAgent).toBeFalsy();
  });
});

// -----------------------------------------------------------------------
// Automatic Agent linking in Sales Inquiries
// -----------------------------------------------------------------------
describe('Sales Inquiry automatic agent linking (via the Item Picker)', () => {
  async function createItemForCustomer(customerId) {
    const suffix = uniqueSuffix();
    const res = await request(app)
      .post('/api/items')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ sku: `SKU-PHASEF-${suffix}`, name: 'Phase F Item', category: 'Electronics', owner: customerId, purchaseCost: 500 });
    return res.body.data._id;
  }

  test('selecting an item owned by a customer with an agent auto-links that agent to the inquiry', async () => {
    const customer = await createCustomer({ salesAgent: agentAId });
    const itemId = await createItemForCustomer(customer.body.data._id);

    const suffix = uniqueSuffix();
    const inquiry = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'Auto Link Lead', phone: `97${suffix}`.slice(0, 10), productName: 'X', item: itemId });
    expect(inquiry.status).toBe(201);

    const fetched = await request(app).get(`/api/sales-inquiries/${inquiry.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(fetched.body.data.salesAgent._id).toBe(agentAId);
  });

  test('selecting an item owned by a customer with NO agent leaves salesAgent empty', async () => {
    const customer = await createCustomer(); // no agent
    const itemId = await createItemForCustomer(customer.body.data._id);

    const suffix = uniqueSuffix();
    const inquiry = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'No Agent Lead', phone: `97${suffix}`.slice(0, 10), productName: 'X', item: itemId });
    expect(inquiry.status).toBe(201);
    expect(inquiry.body.data.salesAgent).toBeFalsy();
  });

  test('an inquiry with no item at all has no salesAgent', async () => {
    const suffix = uniqueSuffix();
    const inquiry = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'Free Text Lead', phone: `97${suffix}`.slice(0, 10), productName: 'X' });
    expect(inquiry.status).toBe(201);
    expect(inquiry.body.data.salesAgent).toBeFalsy();
  });

  // A trusted office caller (gated by the existing salesInquiries
  // permission) may still explicitly name a real agent directly - this is
  // the same direct-assignment capability the Lead-to-Stock Agent Portal
  // self-scoping already relied on before Phase F, and an explicit choice
  // always wins over the item-derived default. "Prevent unauthorized
  // client-supplied Agent IDs" means a malformed/nonexistent id is
  // rejected, not that a trusted caller can never name a real agent.
  test('an explicit, valid salesAgent from a trusted caller is respected, overriding any item-derived default', async () => {
    const customer = await createCustomer(); // no agent - would derive nothing
    const itemId = await createItemForCustomer(customer.body.data._id);

    const suffix = uniqueSuffix();
    const inquiry = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'Explicit Agent Lead', phone: `97${suffix}`.slice(0, 10), productName: 'X', item: itemId, salesAgent: agentAId });
    expect(inquiry.status).toBe(201);
    expect(inquiry.body.data.salesAgent).toBe(agentAId);
  });

  test('a malformed or nonexistent salesAgent is still rejected, even from a trusted caller', async () => {
    const suffix = uniqueSuffix();
    const malformed = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'Bad Agent Lead', phone: `97${suffix}`.slice(0, 10), productName: 'X', salesAgent: 'not-a-valid-id' });
    expect(malformed.status).toBe(400);

    const ghost = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'Ghost Agent Lead', phone: `97${suffix + 1}`.slice(0, 10), productName: 'X', salesAgent: '64b000000000000000000000' });
    expect(ghost.status).toBe(400);
  });

  test('changing the linked item updates the derived agent; removing the item clears it', async () => {
    const customerA = await createCustomer({ salesAgent: agentAId });
    const customerB = await createCustomer({ salesAgent: agentBId });
    const itemA = await createItemForCustomer(customerA.body.data._id);
    const itemB = await createItemForCustomer(customerB.body.data._id);

    const suffix = uniqueSuffix();
    const created = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'Swap Lead', phone: `97${suffix}`.slice(0, 10), productName: 'X', item: itemA });
    const id = created.body.data._id;

    const swapped = await request(app).put(`/api/sales-inquiries/${id}`).set('Authorization', `Bearer ${adminToken}`).send({ contactName: 'Swap Lead', phone: created.body.data.phone, productName: 'X', item: itemB });
    expect(swapped.body.data.salesAgent.toString()).toBe(agentBId);

    const cleared = await request(app).put(`/api/sales-inquiries/${id}`).set('Authorization', `Bearer ${adminToken}`).send({ contactName: 'Swap Lead', phone: created.body.data.phone, productName: 'X', item: null });
    expect(cleared.body.data.salesAgent).toBeFalsy();
  });

  test('editing unrelated fields without touching item leaves the derived agent untouched', async () => {
    const customer = await createCustomer({ salesAgent: agentAId });
    const itemId = await createItemForCustomer(customer.body.data._id);
    const suffix = uniqueSuffix();
    const created = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'Stable Lead', phone: `97${suffix}`.slice(0, 10), productName: 'X', item: itemId });

    const updated = await request(app)
      .put(`/api/sales-inquiries/${created.body.data._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'Stable Lead Renamed', phone: created.body.data.phone, productName: 'X' }); // no `item` key at all
    expect(updated.body.data.salesAgent.toString()).toBe(agentAId);
  });
});

// -----------------------------------------------------------------------
// Invoice Agent snapshot + historical-attribution preservation + commission
// duplicate prevention unaffected.
// -----------------------------------------------------------------------
describe('Invoice Sales Agent snapshot', () => {
  async function fullSaleToInvoice(customerId, salesToken2) {
    const suffix = uniqueSuffix();
    const item = await request(app)
      .post('/api/items')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ name: 'Phase F Sale Item', category: 'Electronics', owner: customerId, purchaseCost: 1000 });
    const Item = require('../models/Item');
    await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
    const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken2}`).send({ name: 'Phase F Buyer', phone: `96${suffix}`.slice(0, 10) });
    const proposal = await request(app)
      .post('/api/sale-proposals')
      .set('Authorization', `Bearer ${salesToken2}`)
      .send({ item: item.body.data._id, buyer: buyer.body.data._id, proposedPrice: 1500 });
    const submitted = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken2}`);
    await request(app).post(`/api/approvals/${submitted.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved' });
    const invoice = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
    return invoice.body.data;
  }

  test('an invoice snapshots the owner customer\'s CURRENT linked agent at creation time', async () => {
    const customer = await createCustomer({ salesAgent: agentAId });
    const invoice = await fullSaleToInvoice(customer.body.data._id, salesToken);
    expect(invoice.salesAgent).toBe(agentAId);
  });

  test('an invoice for a customer with no agent has no salesAgent', async () => {
    const customer = await createCustomer(); // no agent
    const invoice = await fullSaleToInvoice(customer.body.data._id, salesToken);
    expect(invoice.salesAgent).toBeFalsy();
  });

  test('reassigning the customer\'s agent afterward never retroactively changes the already-issued invoice', async () => {
    const customer = await createCustomer({ salesAgent: agentAId });
    const invoice = await fullSaleToInvoice(customer.body.data._id, salesToken);
    expect(invoice.salesAgent).toBe(agentAId);

    await request(app).put(`/api/customers/${customer.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'Phase F Customer', phone: customer.body.data.phone, salesAgent: agentBId });

    const refetched = await Invoice.findById(invoice._id);
    expect(refetched.salesAgent.toString()).toBe(agentAId); // unchanged, still the original snapshot
  });

  // Phase F Commission Integration (approved, implemented after this file
  // was originally written) made Invoice.salesAgent the sole source of
  // truth for a new invoice's commission attribution, which now
  // intentionally supersedes the assumption this test originally encoded
  // (that commission stayed driven exclusively by Item.salesAgent,
  // independent of the Customer/Invoice agent chain). See
  // agentCommissionController.calculateCommission and
  // commissionSourceSelectionPhaseF.test.js for the full behavior.
  test('commission calculation now follows the invoice\'s own salesAgent snapshot (customer-derived), even with no Item.salesAgent set', async () => {
    const AgentCommission = require('../models/AgentCommission');
    const customer = await createCustomer({ salesAgent: agentAId }); // customer HAS an agent
    const before = await AgentCommission.countDocuments();
    const invoice = await fullSaleToInvoice(customer.body.data._id, salesToken); // item itself has NO salesAgent set
    // A commission IS now created, driven by Invoice.salesAgent (which
    // snapshot the customer's agent at invoice time), per the approved
    // Phase F Commission Integration rule.
    expect(await AgentCommission.countDocuments()).toBe(before + 1);
    const commission = await AgentCommission.findOne({ invoice: invoice._id });
    expect(commission.agent.toString()).toBe(agentAId);
    expect(invoice.salesAgent).toBe(agentAId); // the snapshot field itself, unchanged from before
  });
});
