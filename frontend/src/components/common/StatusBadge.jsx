const COLOR_MAP = {
  'Handover Pending': 'grey',
  Received: 'blue',
  'In Warehouse': 'blue',
  'Under Refurbishment': 'orange',
  'Available for Sale': 'green',
  'Sale Proposed': 'blue',
  'Approval Pending': 'orange',
  Approved: 'green',
  Sold: 'green',
  'Dispatch Pending': 'orange',
  Dispatched: 'blue',
  Closed: 'grey',
  Pending: 'orange',
  Rejected: 'red',
  Converted: 'green',
  Cancelled: 'grey',
  Unpaid: 'red',
  'Partially Paid': 'orange',
  Paid: 'green',
  Draft: 'grey',
  Submitted: 'blue',
  Scheduled: 'blue',
  Delivered: 'green',
  Settled: 'green',
  'Partially Settled': 'orange',
  Active: 'green',
  Inactive: 'grey',
  Archived: 'grey',
  New: 'blue',
  Contacted: 'blue',
  Qualified: 'green',
  Lost: 'red',
  Open: 'blue',
  Negotiating: 'orange',
  Void: 'red',
  Reversed: 'red',
  Outstanding: 'orange',
  PartiallyRecovered: 'blue',
  FullyRecovered: 'green',
  WrittenOff: 'red',
  'Waiting for Stock': 'orange',
  'Newly Available': 'green',
  // Phase INV-D: display-only label - never a real Item.status value (a
  // Batch item's own status field is never mutated for this; see
  // ItemList.jsx/ItemDetail.jsx's own effectiveItemStatus helper).
  'Out of Stock': 'red',
};

import { useAuth } from '../../context/AuthContext';

// Phase D-5B: every status string this component ever receives is
// centrally translated here (common.js's 3 generic statuses + every
// business-specific status in statuses.js) - one lookup table instead of
// touching every page that renders a StatusBadge. A status not in this map
// (should not happen - this list is kept in sync with COLOR_MAP above)
// still renders its raw value unchanged rather than breaking.
const STATUS_KEYS = {
  Active: 'status.active',
  Inactive: 'status.inactive',
  Archived: 'status.archived',
  'Handover Pending': 'status.handoverPending',
  Received: 'status.received',
  'In Warehouse': 'status.inWarehouse',
  'Under Refurbishment': 'status.underRefurbishment',
  'Available for Sale': 'status.availableForSale',
  'Sale Proposed': 'status.saleProposed',
  'Approval Pending': 'status.approvalPending',
  Approved: 'status.approved',
  Sold: 'status.sold',
  'Dispatch Pending': 'status.dispatchPending',
  Dispatched: 'status.dispatched',
  Closed: 'status.closed',
  Pending: 'status.pending',
  Rejected: 'status.rejected',
  Converted: 'status.converted',
  Cancelled: 'status.cancelled',
  Unpaid: 'status.unpaid',
  'Partially Paid': 'status.partiallyPaid',
  Paid: 'status.paid',
  Draft: 'status.draft',
  Submitted: 'status.submitted',
  Scheduled: 'status.scheduled',
  Delivered: 'status.delivered',
  Settled: 'status.settled',
  'Partially Settled': 'status.partiallySettled',
  New: 'status.new',
  Contacted: 'status.contacted',
  Qualified: 'status.qualified',
  Lost: 'status.lost',
  Open: 'status.open',
  Negotiating: 'status.negotiating',
  Void: 'status.void',
  Reversed: 'status.reversed',
  Outstanding: 'status.outstanding',
  PartiallyRecovered: 'status.partiallyRecovered',
  FullyRecovered: 'status.fullyRecovered',
  WrittenOff: 'status.writtenOff',
  'Waiting for Stock': 'status.waitingForStock',
  'Newly Available': 'status.newlyAvailable',
  'Out of Stock': 'status.outOfStock',
};

export default function StatusBadge({ status }) {
  const { t } = useAuth();
  const color = COLOR_MAP[status] || 'grey';
  return <span className={`badge badge-${color}`}>{STATUS_KEYS[status] ? t(STATUS_KEYS[status]) : status}</span>;
}
