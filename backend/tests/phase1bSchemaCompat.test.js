// Phase 1B, Phase 1 (schema & backward compatibility) only. Model-level
// tests only - no controller/route exists yet for any of this (deliberately
// out of scope this phase). Proves: every existing single-item/single-owner
// shape still saves and reads exactly as before, and the new optional
// multi-item/Owner-consolidated shape can coexist on the same models
// without requiring any existing document to change.
const mongoose = require('mongoose');
const { startTestDb, stopTestDb } = require('./testUtils');

let Invoice, SaleProposal, Settlement, Item, AgentCommission;

beforeAll(async () => {
  await startTestDb();
  Invoice = require('../models/Invoice');
  SaleProposal = require('../models/SaleProposal');
  Settlement = require('../models/Settlement');
  Item = require('../models/Item');
  AgentCommission = require('../models/AgentCommission');
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

function oid() {
  return new mongoose.Types.ObjectId();
}

function legacyLineItem(overrides = {}) {
  return { description: 'Legacy Item', quantity: 1, unitPrice: 1000, discount: 0, gstPercent: 18, taxableAmount: 1000, gstAmount: 180, lineTotal: 1180, ...overrides };
}

describe('Invoice - backward compatibility + new optional Combined Invoice shape', () => {
  test('a legacy single-line invoice (top-level item/saleProposal/quantity, one lineItem, no new fields) still saves and reads exactly as before', async () => {
    const invoice = await Invoice.create({
      invoiceNumber: `INV-COMPAT-${Date.now()}`,
      saleProposal: oid(),
      item: oid(),
      quantity: 1,
      buyer: oid(),
      lineItems: [legacyLineItem()],
      subtotal: 1000, taxableAmount: 1000, gstAmount: 180, grandTotal: 1180,
    });
    expect(invoice.item).toBeTruthy();
    expect(invoice.lineItems).toHaveLength(1);
    expect(invoice.lineItems[0].item).toBeUndefined(); // new per-line field, never set by legacy creation
    expect(invoice.saleProposals).toEqual([]); // new top-level field, absent/empty by default

    const reread = await Invoice.findById(invoice._id);
    expect(reread.item.toString()).toBe(invoice.item.toString());
  });

  test('a new-style Combined Invoice (no top-level item, multiple lineItems each with item/owner/saleProposal/hsnCode) saves correctly', async () => {
    const ownerA = oid();
    const ownerB = oid();
    const proposalA = oid();
    const proposalB = oid();
    const invoice = await Invoice.create({
      invoiceNumber: `INV-COMBINED-${Date.now()}`,
      buyer: oid(),
      saleProposals: [proposalA, proposalB],
      lineItems: [
        legacyLineItem({ description: 'Owner A Item', item: oid(), owner: ownerA, saleProposal: proposalA, hsnCode: '9403' }),
        legacyLineItem({ description: 'Owner B Item', item: oid(), owner: ownerB, saleProposal: proposalB, hsnCode: '9401' }),
      ],
      subtotal: 2000, taxableAmount: 2000, gstAmount: 360, grandTotal: 2360,
    });
    expect(invoice.item).toBeUndefined(); // no top-level item needed for a Combined Invoice
    expect(invoice.lineItems).toHaveLength(2);
    expect(invoice.lineItems[0].owner.toString()).toBe(ownerA.toString());
    expect(invoice.lineItems[1].owner.toString()).toBe(ownerB.toString());
    expect(invoice.lineItems[0].hsnCode).toBe('9403');
    expect(invoice.saleProposals.map(String)).toEqual([proposalA.toString(), proposalB.toString()]);
  });
});

describe('SaleProposal - backward compatibility + new optional Owner-consolidated multi-item shape', () => {
  test('a legacy single-item proposal (top-level item, no items[]/owner) still saves and reads exactly as before', async () => {
    const proposal = await SaleProposal.create({
      proposalNumber: `SP-COMPAT-${Date.now()}`,
      item: oid(),
      buyer: oid(),
      proposedPrice: 1000,
    });
    expect(proposal.item).toBeTruthy();
    expect(proposal.items).toEqual([]);
    expect(proposal.owner).toBeUndefined();
  });

  test('a new-style Owner-consolidated multi-item proposal (no top-level item, owner + items[] populated) saves correctly', async () => {
    const owner = oid();
    const proposal = await SaleProposal.create({
      proposalNumber: `SP-CONSOLIDATED-${Date.now()}`,
      owner,
      buyer: oid(),
      proposedPrice: 0, // unused for this shape, but still required by the legacy field definition
      items: [
        { item: oid(), quantity: 1, proposedPrice: 1000, discountAmount: 0, gstPercent: 18, hsnCode: '9403', costSnapshot: { baseCost: 500, totalCost: 500 } },
        { item: oid(), quantity: 2, proposedPrice: 500, discountAmount: 50, gstPercent: 18, hsnCode: '9403', costSnapshot: { baseCost: 300, totalCost: 600 } },
      ],
    });
    expect(proposal.owner.toString()).toBe(owner.toString());
    expect(proposal.items).toHaveLength(2);
    expect(proposal.items[1].quantity).toBe(2);
    expect(proposal.items[1].costSnapshot.totalCost).toBe(600);
  });
});

describe('Settlement - backward compatibility + new optional multi-item shape', () => {
  function legacySettlementFields(overrides = {}) {
    return {
      saleProposal: oid(), owner: oid(),
      salePrice: 1000, totalItemCost: 500, commissionType: 'percent', commissionRate: 10, commissionAmount: 100, ownerPayable: 900,
      createdBy: oid(),
      ...overrides,
    };
  }

  test('a legacy single-item settlement (top-level item, no items[]) still saves and reads exactly as before', async () => {
    const settlement = await Settlement.create(legacySettlementFields({ item: oid() }));
    expect(settlement.item).toBeTruthy();
    expect(settlement.items).toEqual([]);
  });

  test('a new-style consolidated multi-item settlement (no top-level item, items[] populated, top-level fields are the aggregate) saves correctly', async () => {
    const settlement = await Settlement.create(
      legacySettlementFields({
        items: [
          { item: oid(), salePrice: 600, totalItemCost: 300, commissionAmount: 60, ownerPayable: 540 },
          { item: oid(), salePrice: 400, totalItemCost: 200, commissionAmount: 40, ownerPayable: 360 },
        ],
      })
    );
    expect(settlement.item).toBeUndefined();
    expect(settlement.items).toHaveLength(2);
    expect(settlement.salePrice).toBe(1000); // top-level stays the aggregate, still required
    expect(settlement.items[0].ownerPayable).toBe(540);
  });
});

describe('Item - optional HSN/SAC field, snapshot-not-reference semantics', () => {
  test('an existing item with no hsnCode continues to save and read fine', async () => {
    const item = await Item.create({ itemId: `ITM-HSN-${Date.now()}`, name: 'No HSN Item', category: 'Electronics', owner: oid(), purchaseCost: 500 });
    expect(item.hsnCode).toBeUndefined();
  });

  test('setting hsnCode persists it, and editing it later never alters an already-taken snapshot elsewhere', async () => {
    const item = await Item.create({ itemId: `ITM-HSN2-${Date.now()}`, name: 'HSN Item', category: 'Electronics', owner: oid(), purchaseCost: 500, hsnCode: '9403' });
    expect(item.hsnCode).toBe('9403');

    // Simulates what a Phase 2 controller will do: snapshot the HSN code
    // into an Invoice line item at creation time.
    const invoice = await Invoice.create({
      invoiceNumber: `INV-HSNSNAP-${Date.now()}`,
      buyer: oid(),
      lineItems: [legacyLineItem({ item: item._id, hsnCode: item.hsnCode })],
      subtotal: 1000, taxableAmount: 1000, gstAmount: 180, grandTotal: 1180,
    });

    item.hsnCode = '9999';
    await item.save();

    const rereadInvoice = await Invoice.findById(invoice._id);
    expect(rereadInvoice.lineItems[0].hsnCode).toBe('9403'); // untouched by the later Item edit
    const rereadItem = await Item.findById(item._id);
    expect(rereadItem.hsnCode).toBe('9999'); // the Item itself did change
  });
});

describe('AgentCommission - legacy single-agent shape still works under the new schema', () => {
  test('a legacy single-agent commission (no items[] array) still saves and reads exactly as before', async () => {
    const commission = await AgentCommission.create({
      agent: oid(), item: oid(), saleProposal: oid(), invoice: oid(),
      goodsValue: 1000, commissionPercent: 10, commissionAmount: 100, createdBy: oid(),
    });
    expect(commission.item).toBeTruthy();
    expect(commission.items).toEqual([]);
  });
});
