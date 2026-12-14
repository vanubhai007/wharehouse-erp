// Phase D-5B: centralized translation dictionary + helper. Each UI area
// owns one module file under ./modules (nav, common, dashboard, customers,
// ...) so unrelated pages never touch the same file - add a new module by
// importing it and adding it to MODULES below. Every lookup falls back
// English -> the raw key, so a missing translation is never a crash or a
// blank string, only untranslated text.
import auth from './modules/auth';
import nav from './modules/nav';
import common from './modules/common';
import dashboard from './modules/dashboard';
import customers from './modules/customers';
import buyers from './modules/buyers';
import salesAgents from './modules/salesAgents';
import inventory from './modules/inventory';
import warehouse from './modules/warehouse';
import permissions from './modules/permissions';
import agentPortal from './modules/agentPortal';
import statuses from './modules/statuses';
import buyerInquiries from './modules/buyerInquiries';
import settlements from './modules/settlements';
import invoices from './modules/invoices';
import approvals from './modules/approvals';
import refurbishment from './modules/refurbishment';
import salesInquiries from './modules/salesInquiries';
import saleProposals from './modules/saleProposals';
import directSale from './modules/directSale';
import combinedSale from './modules/combinedSale';
import dispatch from './modules/dispatch';
import settings from './modules/settings';
import users from './modules/users';
import reports from './modules/reports';
import stickerControls from './modules/stickerControls';

const MODULES = [
  auth, nav, common, dashboard, customers, buyers, salesAgents, inventory, warehouse, permissions, agentPortal, statuses,
  buyerInquiries, settlements, invoices, approvals, refurbishment, salesInquiries, saleProposals, dispatch,
  settings, users, reports, stickerControls, directSale, combinedSale,
];
const LANGS = ['en', 'hi', 'gu'];

const TRANSLATIONS = { en: {}, hi: {}, gu: {} };
for (const mod of MODULES) {
  for (const lang of LANGS) {
    Object.assign(TRANSLATIONS[lang], mod[lang] || {});
  }
}

export function translate(lang, key, vars) {
  const dict = TRANSLATIONS[lang] || TRANSLATIONS.en;
  let str = dict[key] ?? TRANSLATIONS.en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) str = str.split(`{{${k}}}`).join(v);
  }
  return str;
}
