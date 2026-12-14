# HR Warehouse ERP — સંપૂર્ણ Gujarati User Manual

> આ Manual HR Warehouse ERP ના દરેક Module અને Feature ને સરળ ગુજરાતી ભાષામાં સમજાવે છે, જેથી તમે અને તમારો Staff સિસ્ટમ જાતે વાપરી અને શીખી શકે. ERP ના Menu Name, Button Name, Field Name અને Technical Term અંગ્રેજીમાં જ રાખ્યા છે, કારણ કે સ્ક્રીન પર એ જ શબ્દો દેખાશે.
>
> **નોંધ:** આ Manual માં આપેલા તમામ ઉદાહરણ (Customer નામ, Item નામ, Buyer નામ, રકમ વગેરે) કાલ્પનિક છે — કોઈ પણ વાસ્તવિક Customer, Buyer કે Transaction સાથે તેનો સંબંધ નથી. Screenshot ઉમેરવામાં નથી આવ્યા (Safety Rule અનુસાર, live Database પર જઈને Screenshot લેવાની પરવાનગી આ Audit માં નહોતી) — તેના બદલે દરેક Screen અને Control ને વિગતવાર શબ્દોમાં સમજાવ્યા છે.

---

## અનુક્રમણિકા (Table of Contents)

**ભાગ A — Module-wise Guide**
1. Dashboard
2. Customers / Owners
3. Buyers
4. Buyer Inquiries
5. Sales Inquiries
6. Inventory
7. Warehouse Map
8. Refurbishment
9. Direct Sale
10. Sale Proposals
11. Approvals
12. Combined Invoice
13. Invoice List અને Invoice Details
14. Buyer Payments
15. Owner Payment Allocation
16. Dispatch
17. Combined Dispatch
18. Settlements
19. Owner Rent Management
20. Agent Commissions
21. Agent Commission Recovery
22. Owner Settlement Recovery
23. Reports
24. User Management
25. Sales Agents
26. Settings
27. Manage Permissions
28. Sticker / Barcode / QR

**ભાગ B — મહત્વના તફાવતો (Important Differences)**

**ભાગ C — સંપૂર્ણ Business Workflows (A થી J)**

**ભાગ D — Training Examples (કાલ્પનિક Data સાથે)**

---

# ભાગ A — Module-wise Guide

## 1. Dashboard

**શા માટે છે?**
Dashboard એ ERP ખોલતાં જ દેખાતી પહેલી Screen છે. એ તમને આખા Business ની ટૂંકી, તાજી સ્થિતિ (snapshot) એક જ નજરમાં બતાવે છે — કેટલો Stock છે, કેટલું વેચાણ થયું, કેટલા પૈસા બાકી છે, કેટલું Commission બન્યું, વગેરે. અહીંથી તમારે રોજ શરૂઆત કરવી જોઈએ.

**કયા User Role ને Permission છે?**
બધા Role Dashboard ખોલી શકે છે, પણ દરેકને પોતાના કામ પ્રમાણે જ Card દેખાય છે:
- **Warehouse Staff**: માત્ર Inventory/Operational Card (Total Inventory, Items Received, Warehouse Occupancy, વગેરે) — પૈસાની કોઈ વિગત નહીં.
- **Warehouse Manager**: ઉપરના બધા + Cost Card (Rental, Refurbishment Expense, Marketing Expense, Logistics Expense, Total Inventory Cost).
- **Sales/Buyer Manager**: Operational Card + Total Sales Value + Stock Availability Leads section — પણ Cost Card નહીં.
- **Accounts**: લગભગ બધું — Operational + Sales + Cost + Finance Card (Multi-Owner Sales, Buyer Payments Received, Buyer Outstanding, Owner Payable, Commission Generated, Owner Settlement Paid, Pending Owner Settlement) — પણ Recent Activity Log નહીં.
- **Admin**: એકદમ બધું, કોઈ પ્રતિબંધ વિના, Recent Activity Log પણ.

**કયા Menu માંથી ખોલવું?**
Sidebar માં સૌથી ઉપર **Dashboard** (📊 Icon) — અથવા Login કર્યા પછી સીધું જ ત્યાં ખુલે છે.

**દરેક Field/Card શું કામ કરે છે?**
- *Total Inventory*: Warehouse માં અત્યારે કેટલા Item છે (કુલ સંખ્યા).
- *Customers / Owners*: કુલ Registered Owner.
- *Items Received*: જે Item "Received" Status માં છે.
- *Items In Warehouse*: જે Item ભૌતિક રીતે Warehouse માં પડેલા છે.
- *Warehouse Occupancy*: કુલ Warehouse Space માંથી કેટલી % જગ્યા ભરાયેલી છે.
- *Under Refurbishment*: Repair/Refurbishment ચાલુ હોય એવા Item.
- *Available For Sale*: વેચાણ માટે તૈયાર Item.
- *Pending Owner Approvals*: Owner ની મંજૂરીની રાહ જોતા Sale Proposal.
- *Total Sales (count)* અને *Total Sales Value*: કેટલા વેચાણ થયા અને કુલ કેટલી રકમના.
- *Accumulated Rental / Refurbishment Expense / Marketing Expense / Logistics Expense / Total Inventory Cost*: જુદા-જુદા પ્રકારના ખર્ચનો સરવાળો.
- *Multi-Owner Sales (count/value)*: એક કરતાં વધારે Owner ના Item ભેગા કરીને બનેલા Combined Invoice ની સંખ્યા અને કુલ રકમ — દરેક Invoice **એક વાર જ** ગણાય છે, Owner દીઠ બમણું નહીં ગણાય.
- *Buyer Payments Received*: Buyer પાસેથી ખરેખર મળેલા પૈસાનો સરવાળો (Invoice ની રકમ નહીં, ખરેખર જમા થયેલા પૈસા).
- *Buyer Outstanding*: Buyer પાસેથી હજુ લેવાના બાકી પૈસા.
- *Owner Payable*: Owner ને ચૂકવવાના બાકી પૈસા (Settlement પ્રમાણે).
- *Commission Generated*: Owner પાસેથી કમાયેલું કુલ Commission.
- *Owner Settlement Paid*: Owner ને અત્યાર સુધી ચૂકવેલા પૈસા.
- *Pending Owner Settlement*: Owner ને હજુ ચૂકવવાના બાકી પૈસા (Payable માંથી Paid બાદ કરીને).
- *Combined Dispatch Status* (Chart): Combined Dispatch કેટલા Pending/Scheduled/Dispatched/Delivered/Closed છે.

**Step-by-Step વાપરવાની રીત:**
1. Login કરો.
2. Dashboard પર તમારા Role પ્રમાણે Card જુઓ.
3. કોઈ પણ Card પર Click કરો — એ સીધું જ સંબંધિત List/Report Page પર લઈ જશે (દા.ત. "Pending Owner Approvals" Click કરતાં Approvals Page ખુલશે).
4. નીચે Chart જુઓ — Items by Status, Expenses by Category, Combined Dispatch Status.
5. છેક નીચે **Stock Availability Leads** Section જુઓ — જે Buyer ને જોઈતો Item Stock માં નથી એમની List, અને જ્યારે Stock આવે ત્યારે કોને Call કરવાનો છે એ.

**દરેક Button/Action:**
Dashboard પર કોઈ Save/Submit Button નથી — બધા Card/Row Click કરવા યોગ્ય (clickable) Link જેવા જ કામ કરે છે, સંબંધિત Page પર લઈ જાય છે.

**જરૂરી માહિતી અને Validation:**
કંઈ Enter કરવાનું નથી — આ Page માત્ર જોવા માટે (Read-only) છે.

**Save કર્યા પછી શું થાય?**
લાગુ નથી પડતું — આ Page કંઈ Save નથી કરતું.

**બીજું કયું Module Data મેળવે છે?**
Dashboard પોતે બીજા કોઈ Module ને Data નથી મોકલતું — એ દરેક Module (Inventory, Sales, Payments, Settlements, Dispatch, Expenses) માંથી Data **વાંચીને** બતાવે છે.

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: "મારા Card ઓછા દેખાય છે" — આ Bug નથી, તમારા Role પ્રમાણે જ Card દેખાય એવું Design છે. Admin કે Accounts ને પૂછો.
- *ભૂલ*: આંકડા તરત નથી બદલાતા — Browser Refresh (F5) કરો, Dashboard દર વખતે નવેસરથી Data લાવે છે.

**વ્યવહારિક ઉદાહરણ:**
ધારો કે તમે Accounts Role માં Login કર્યું. Dashboard પર "Pending Owner Settlement: ₹85,000" દેખાય છે. તમે એના પર Click કરો → સીધા Owner Settlement Report પર પહોંચો → જોઈ શકો કે કયા Owner ને કેટલા પૈસા બાકી છે.

**મહત્વની ચેતવણી:**
Multi-Owner Sales, Commission Generated, Owner Payable જેવા Finance Card માત્ર Admin/Accounts/Owner Approver ને દેખાય છે — Warehouse Staff/Manager ને દેખાશે નહીં, આ Permission Mistake નથી.

---

## 9. Direct Sale

**શા માટે છે?**
જ્યારે તમારે તરત જ, સીધું Final Invoice બનાવવું હોય (Quotation કે Owner ની Approval ની રાહ જોવી ન હોય) ત્યારે Direct Sale વાપરો. આ સૌથી ઝડપી રીત છે — Item પસંદ કરો, Buyer પસંદ કરો, ભાવ નાખો, Invoice તૈયાર.

**કયા User Role ને Permission છે?**
Admin, Accounts, Sales/Buyer Manager — આ ત્રણ Role જ Direct Sale કરી શકે (Backend પર કાયમ Check થાય છે, Frontend પર Button છુપાવવો એ માત્ર સરળતા માટે છે).

**કયા Menu માંથી ખોલવું?**
Sidebar → **Sales & Fulfillment** Group → **Direct Sale** (🛒 Icon). અથવા કોઈ Item ની Detail Page પર "Propose Sale" Button દબાવીને પણ અહીં આવી શકાય (એ Item પહેલેથી જ પસંદ થયેલું આવશે).

**દરેક Field શું કામ કરે છે?**
- *Select Item*: કયો Item વેચવો છે (માત્ર "Available for Sale" Status વાળા Item અહીં દેખાય છે).
- *Select Buyer*: કોને વેચવું છે.
- *Available Quantity*: Batch Item માટે કેટલો Stock બાકી છે (Serialized Item માટે હંમેશા "1").
- *Sale Quantity*: Batch Item જ 1 થી વધારે Quantity માં વેચી શકાય; Serialized Item માત્ર 1 જ.
- *Unit Selling Price*: પ્રતિ Unit વેચાણ કિંમત (પૂરો રૂપિયો — દશાંશ Point નહીં ચાલે, દા.ત. 4500.50 Invalid, 4500 Valid).
- *Discount Amount*: કુલ છૂટ (પૂરો રૂપિયો).
- *GST %*: લાગુ પડતો GST Rate (Default 18%, જરૂર પ્રમાણે બદલી શકાય).

**Step-by-Step વાપરવાની રીત:**
1. Item પસંદ કરો.
2. Buyer પસંદ કરો.
3. Batch Item હોય તો Quantity નાખો.
4. Unit Price, Discount, GST % નાખો.
5. નીચે Subtotal/GST Amount/Grand Total જાતે જ Calculate થઈને દેખાશે.
6. **Create Final Invoice** Button દબાવો.
7. સફળ થયે સીધા એ Invoice ની Detail Page પર પહોંચી જશો.

**દરેક Button/Action:**
- *Create Final Invoice*: Invoice કાયમી રીતે બને છે, Item નો Status "Sold" થાય છે (Serialized) અથવા Stock ઘટે છે (Batch), Owner ને Space Update ની યાદ અપાય છે.

**જરૂરી માહિતી અને Validation:**
Item અને Buyer બંને Compulsory. Unit Price > 0 અને પૂરો રૂપિયો હોવો જરૂરી. Batch Item ની Quantity Available Stock કરતાં વધારે ન હોવી જોઈએ.

**Save કર્યા પછી શું થાય?**
- એક નવું Invoice (Type: "Invoice") બને છે.
- Backend માં એક SaleProposal પણ છાનામાના બને છે (Status સીધો "Converted" — તમારે એ જોવાની જરૂર નથી, એ માત્ર Record Keeping માટે છે).
- Item નો Status બદલાય છે.
- Owner ને "Space Update Pending" Flag લાગે છે (જેથી પછી Warehouse Space ની ગણતરી સાચી રહે).
- જો Item પર Sales Agent જોડાયેલ હોય (Owner ના Customer Record મારફતે), તો Agent Commission આપમેળે Calculate થાય છે.

**બીજું કયું Module Data મેળવે છે?**
Invoice List/Details, Inventory (Item Status), Owner Rent Management (Space Update Flag), Agent Commissions (જો લાગુ પડે તો).

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: "Unit Selling Price" માં દશાંશ (દા.ત. 4500.50) નાખવાથી Error આવે — આ Bug નથી, આ ERP બધે જ પૂરા રૂપિયાની Policy રાખે છે.
- *ભૂલ*: Item Dropdown માં ઇચ્છિત Item ના દેખાય — એ Item કદાચ પહેલેથી વેચાઈ ગયો હોય અથવા "Available for Sale" Status માં ના હોય, Inventory Page પર Check કરો.

**વ્યવહારિક ઉદાહરણ:**
"Owner Rajesh" નો એક Sofa Set (Item ID: ITM-0045) ₹15,000 માં "Buyer Anand Furniture" ને વેચવો છે. Direct Sale ખોલો → Item ITM-0045 પસંદ કરો → Buyer Anand Furniture પસંદ કરો → Unit Price 15000, Discount 0, GST 18% → Create Final Invoice → Invoice નંબર HRW-INV-2026-00123 બને છે.

**મહત્વની ચેતવણી:**
Invoice બન્યા પછી Item પાછો "Available for Sale" નહીં થાય — ભૂલથી ખોટો Invoice બન્યો હોય તો Invoice Details Page પર જઈને **Void Invoice** કરવું પડે (Admin/Accounts જ કરી શકે), Direct Delete નહીં.

---

## 12. Combined Invoice

**શા માટે છે?**
ક્યારેક એક જ Buyer એક સાથે અલગ-અલગ Owner ના Item ખરીદવા માંગે (દા.ત. Owner A નું Sofa + Owner B નું Table, બંને એક જ Buyer ને). Combined Invoice વડે આવા કેસમાં **એક જ** Invoice, **એક જ** Invoice Number, Buyer ને **એક જ** PDF મળે છે — અલગ-અલગ Owner માટે અલગ Invoice નથી બનતા. HR Mart જ કાયમ કાયદેસર Seller રહે છે; Owner નું નામ Buyer ને દેખાતા Invoice PDF માં ક્યારેય નથી આવતું.

**કયા User Role ને Permission છે?**
Admin, Accounts, Sales/Buyer Manager (Direct Sale જેવી જ Permission).

**કયા Menu માંથી ખોલવું?**
Sidebar → Sales & Fulfillment → **Create Combined Invoice** (🧾 Icon, Direct Sale ની નીચે). અથવા Invoice List Page પર ઉપર જ **Create Combined Invoice** Button.

**દરેક Field શું કામ કરે છે?**
- *Search Buyer* અને *Select Buyer*: એક જ Buyer પસંદ કરવાનો (Compulsory).
- Buyer પસંદ કર્યા પછી એની Phone/Email/Address/GSTIN Detail દેખાશે (ચકાસવા માટે).
- *Search Item* અને *Item to add*: કોઈપણ Owner નો કોઈપણ વેચાણપાત્ર Item શોધો અને **Add Item** કરો.
- દરેક ઉમેરેલા Item ની Row માં: *Item*, *Owner* (ફક્ત તમારી આંતરિક જાણકારી માટે — Buyer ને આ ક્યારેય નહીં દેખાય), *Qty* (Batch Item જ બદલી શકાય), *Unit Price*, *Discount*, *GST %*, *Total*.
- નીચે *Preview*: Subtotal, Discount, Taxable Amount, GST Amount, Grand Total.

**Step-by-Step વાપરવાની રીત:**
1. Buyer શોધો અને પસંદ કરો.
2. Item શોધો, Dropdown માંથી પસંદ કરો, **Add Item** દબાવો.
3. જરૂર જેટલા Item ઉમેરો (જુદા-જુદા Owner ના પણ ચાલે).
4. દરેક Row માં Price/Discount/GST%/Quantity જરૂર પ્રમાણે બદલો.
5. કોઈ Item ભૂલથી ઉમેરાયો હોય તો **Remove** દબાવો.
6. નીચે Preview માં Grand Total ચકાસો.
7. **Create Combined Invoice** દબાવો.
8. સફળ થયે સીધા Invoice Details Page પર — ત્યાં Owner Allocation અને Combined Dispatch Section પણ દેખાશે.

**દરેક Button/Action:**
- *Add Item*: પસંદ કરેલો Item Row તરીકે ઉમેરાય (એક જ Item બે વાર ના ઉમેરાય — એકવાર ઉમેરાયેલ Item Dropdown માંથી આપમેળે ગાયબ થઈ જાય છે; વધારે Quantity જોઈએ તો એ જ Row માં Qty બદલો).
- *Remove*: Row કાઢી નાખે.
- *Create Combined Invoice*: એક જ વાર Submit થાય (બે વાર Click કરવાથી બે Invoice નહીં બને, Button આપમેળે Disable થઈ જાય છે).

**જરૂરી માહિતી અને Validation:**
Buyer Compulsory. ઓછામાં ઓછો 1 Item જરૂરી. દરેક Item ની Price > 0 અને પૂરો રૂપિયો. Batch Item ની Quantity Available Stock કરતાં વધારે નહીં. Serialized Item ની Quantity હંમેશા 1.

**Save કર્યા પછી શું થાય?**
- **એક** Invoice બને છે, જેમાં **દરેક** Owner ના Item ની Line હોય છે.
- Backend દરેક અલગ Owner માટે પોતાનું **એક** SaleProposal બનાવે છે (એક Owner ના બધા Item એક જ SaleProposal માં ભેગા થાય).
- દરેક Item નો Stock/Status બદલાય — કોઈ પણ એક Item નો Stock ઓછો પડે તો **આખું** Invoice Cancel થઈ જાય (કોઈ અડધું-પડધું Invoice ના બને).
- દરેક Owner માટે Agent Commission અલગ-અલગ Calculate થાય (જો લાગુ પડે).

**બીજું કયું Module Data મેળવે છે?**
Sale Proposals (Owner દીઠ એક), Inventory (દરેક Item નો Status), Owner Payment Allocation અને Owner Settlement (પછીથી), Combined Dispatch, Agent Commissions.

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: "બંને Item માં Owner એક જ દેખાય છે" — પહેલા ચકાસો કે તમે ખરેખર બે **અલગ** Owner ના Item પસંદ કર્યા છે કે નહીં; Item Dropdown માં "(Owner: XXX)" કૌંસમાં લખેલું Owner નામ ધ્યાનથી વાંચો, હવે Owner ના નામ પાછળ એનો Customer ID પણ બતાવાય છે જેથી ભૂલ ના થાય. જો સાચે જ બે અલગ Owner ના Item હોવા છતાં સરખું Owner દેખાય તો આ Bug ગણાશે — તરત Admin ને જણાવો.
- *ભૂલ*: એક જ Item બે વાર ઉમેરવાનો પ્રયત્ન — ERP એ રોકે છે; એ Item પહેલેથી ઉમેરાયેલ હોય ત્યારે Dropdown માં ફરી નહીં દેખાય, એની Qty એના પોતાના Row માં બદલો.

**વ્યવહારિક ઉદાહરણ:**
"Buyer Patel Hardware" ને Owner "Mehta Furniture" નું Cupboard (₹8,000) અને Owner "Shah Interiors" નું Dining Table (₹12,000) બંને એક સાથે વેચવા છે. Combined Invoice ખોલો → Buyer Patel Hardware પસંદ કરો → બંને Item ઉમેરો → Grand Total ₹20,000 (+ GST) દેખાશે → Create Combined Invoice → એક જ Invoice Number હેઠળ બંને Item, Buyer ને મળતા PDF માં ક્યાંય "Mehta" કે "Shah" નામ નહીં દેખાય, માત્ર "HR Mart" Seller તરીકે દેખાશે.

**મહત્વની ચેતવણી:**
Owner નું નામ આ Form માં તમને (Internal Staff ને) દેખાય છે, Buyer ને ક્યારેય નહીં — આ Design પ્રમાણે જ છે, Bug નથી.

---

## 13. Invoice List અને Invoice Details

**શા માટે છે?**
બધા Invoice/Quotation ની List જોવા, PDF Download/Print કરવા, Payment Record કરવા, Void/Delete કરવા, અને Multi-Owner Invoice માટે Owner Allocation તથા Combined Dispatch ની સ્થિતિ જોવા માટે.

**કયા User Role ને Permission છે?**
List અને View બધા Role જોઈ શકે. Payment Record કરવી, Void કરવું (Admin/Accounts જ), Permanent Delete (Manage Permissions માં જે Role ને "Invoices → Single Delete" Permission અપાયેલ હોય એ જ).

**કયા Menu માંથી ખોલવું?**
Sidebar → Sales & Fulfillment → **Invoices**.

**દરેક Field શું કામ કરે છે?**
List Page પર: Search Box, Type Filter (Invoice/Quotation), Status Filter (Active/Void/Cancelled). Details Page પર: Bill To (Buyer ની વિગત), Totals (Subtotal/Discount/Taxable/GST/Grand Total/Amount Paid/Balance Due), Line Items Table, Payment History, Owner Allocation Panel, Combined Dispatch Panel.

**Step-by-Step વાપરવાની રીત:**
1. List Page પર જોઈતો Invoice શોધો (Invoice Number અથવા Buyer નામથી Search થાય).
2. Invoice Number Click કરીને Details Page ખોલો.
3. **View A4/A5** અથવા **Download A4/A5** થી PDF જુઓ/Download કરો.
4. બાકી રકમ હોય તો **Record Payment** Button.
5. જરૂર પડે **Void Invoice** (ભૂલ થયેલ Invoice ને રદ કરવા, Delete નહીં).
6. Permission હોય તો **Delete Invoice** (કાયમ માટે ભૂંસાઈ જાય, બહુ સાવચેતીથી વાપરવું).

**દરેક Button/Action:**
- *View/Download A4/A5*: બે અલગ Paper Size માં PDF (A5 નાની Receipt જેવી સાઈઝ માટે).
- *Record Payment*: નવી Payment Entry (આગળ જુઓ Module 14).
- *Void Invoice*: Invoice "Void" Status માં જાય, પણ Record ભૂંસાતો નથી (History માટે રહે છે), કારણ Compulsory લખવું પડે.
- *Delete Invoice*: કાયમી Delete, કારણ Compulsory, માત્ર જેને Permission હોય એ જ કરી શકે.

**જરૂરી માહિતી અને Validation:**
Void/Delete બંને માટે Reason/કારણ લખવું Compulsory છે.

**Save કર્યા પછી શું થાય?**
Payment Record થયા પછી Balance Due ઘટે છે, Payment Status બદલાય છે (Unpaid → Partially Paid → Paid). Void કર્યા પછી Invoice Active નથી ગણાતો, પણ History માં દેખાય છે.

**બીજું કયું Module Data મેળવે છે?**
Buyer Payments, Owner Payment Allocation, Settlements (Commission ત્યાંથી ગણાય), Combined Dispatch, Reports.

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: ✅ **(આ Audit માં મળેલ અને Fix કરેલ Bug)** — ચોક્કસ Balance Due રકમ (દા.ત. ₹43,660) Record Payment ના Amount Box માં નાખતા Browser કહેતું હતું "Please enter a valid value. The two nearest valid values are 43659.01 and 43660.01." — આ Payment Amount Box ની Technical Setting (`step`) ની ભૂલ હતી, હવે Fix થઈ ગયેલ છે. હવે પૂરી રકમ સીધી Enter થઈ શકે છે.
- *ભૂલ*: Void કરેલ Invoice ફરી Active નહીં થાય — જો ખોટી રીતે Void થયું હોય તો નવું સાચું Invoice ફરી બનાવવું પડે.

**વ્યવહારિક ઉદાહરણ:**
Invoice HRW-INV-2026-00123 નો Balance Due ₹43,660 છે. Record Payment ખોલો → Amount માં 43660 લખો → Mode "Bank Transfer" → Record Payment → Balance Due ₹0 થાય, Payment Status "Paid" થાય.

**મહત્વની ચેતવણી:**
Delete Invoice **કાયમી** છે — એક વાર Delete થયા પછી કોઈ રીતે પાછું નહીં આવે. શંકા હોય તો હંમેશા Void વાપરો, Delete નહીં.

---

## 23. Reports

**શા માટે છે?**
બધા પ્રકારના Business Data ને Filter કરીને જોવા અને PDF/Excel માં Export કરવા માટે — Inventory થી લઈને Multi-Owner Sales, Commission, Settlement સુધી.

**કયા User Role ને Permission છે?**
દરેક Report ની પોતાની Permission છે:
- *Operational Reports* (Inventory, Refurbishment, Pending Approvals, Dispatch, Combined Dispatch): બધા Role.
- *Cost Reports* (Cost Sheet, Expenses): Admin, Warehouse Manager, Accounts, Owner Approver.
- *Sales Reports* (Sales, Master Sales, Owner-wise Sales): Admin, Accounts, Sales/Buyer Manager, Owner Approver.
- *Finance Reports* (Outstanding Payments, Settlements, Buyer Payments, Payment Allocations, Owner Commission, Owner Settlement, Net Commission Income): Admin, Accounts, Owner Approver.
- *Audit Report*: Admin જ.

**કયા Menu માંથી ખોલવું?**
Sidebar → Finance & Insights → **Reports**.

**દરેક Field શું કામ કરે છે?**
ઉપર Tab ની Row (તમારા Role પ્રમાણે જે Report ની Permission હોય એ જ Tab દેખાય). નવા (Multi-Owner) Report માં Filter Bar: From Date, To Date, Owner, Buyer, Invoice #, Status — જે તે Report ને લાગુ પડતા Filter જ દેખાય.

**Step-by-Step વાપરવાની રીત:**
1. જોઈતો Report Tab પસંદ કરો.
2. જરૂર પ્રમાણે Filter ભરો (દા.ત. From/To Date, Owner).
3. **Apply Filters** દબાવો.
4. Table માં Result જુઓ, નીચે Total Row.
5. **Download PDF** અથવા **Download Excel** (નવા Report માટે બંને Option, જૂના 11 Report માટે PDF જ).

**દરેક Button/Action:**
- *Apply Filters*: પસંદ કરેલા Filter પ્રમાણે Data ફરી લાવે.
- *Clear Filters*: બધા Filter હટાવી આખો Report બતાવે.
- *Download PDF/Excel*: Screen પર દેખાય છે એ જ Data, એ જ Filter સાથે File માં ઉતરે — Screen અને File ના આંકડા ક્યારેય અલગ નહીં હોય.

**જરૂરી માહિતી અને Validation:**
Filter બધા Optional છે — કંઈ ના ભરો તો આખો Data દેખાય.

**Save કર્યા પછી શું થાય?**
Report કંઈ Save નથી કરતો, માત્ર Data બતાવે/Export કરે છે.

**બીજું કયું Module Data મેળવે છે?**
Report પોતે બીજા Module માંથી જ Data વાંચે છે (લાગુ નથી પડતું).

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: "Report માં Data જ નથી" — Filter બહુ Tight હોઈ શકે (દા.ત. ખોટી Date Range), Clear Filters કરીને ફરી જુઓ.
- *ભૂલ*: Excel Download Button ના દેખાય — એ ફક્ત 8 નવા Multi-Owner Report માં જ છે, જૂના 11 Report માં માત્ર PDF Option છે.

**વ્યવહારિક ઉદાહરણ:**
Accounts Role Login કરીને "Owner Settlement Report" Tab ખોલે → Owner Filter માં "Mehta Furniture" પસંદ કરે → Apply Filters → એ Owner ના બધા Pending/Paid Settlement દેખાય → Download Excel કરીને Accountant ને Email કરે.

**મહત્વની ચેતવણી:**
"Net Commission Income" Report એ Business નો કુલ Profit **નથી** — એ માત્ર Owner Commission બાદ Sales Agent Commission જેટલી રકમ બતાવે છે, Rent/Expense/બીજા ખર્ચા એમાં સમાવિષ્ટ નથી.

## 2. Customers / Owners

**શા માટે છે?**
Customer Module માં "Customer" એટલે ERP ની ભાષામાં **Owner** — જે લોકોના Item HR Mart ના Warehouse માં રાખેલા છે અને HR Mart એમના વતી વેચાણ કરે છે. (CustomerType "Buyer"/"Vendor" પણ Option માં છે, પણ મુખ્ય વપરાશ Owner માટે જ છે.)

**કયા User Role ને Permission છે?**
Manage Permissions માં "customers" Module ની Permission પ્રમાણે (Dynamic System) — સામાન્ય રીતે Admin/Accounts પાસે પૂરી Access, બીજા Role ને View-only અથવા કંઈ નહીં, તમારા Permission Setup પ્રમાણે. Sales Agent Assignment ફક્ત **Admin** કરી શકે.

**કયા Menu માંથી ખોલવું?**
Sidebar → Parties Group → **Customers**.

**દરેક Field શું કામ કરે છે?**
Name, Business Name, Customer Type (Individual Owner/Business Owner/Buyer/Vendor), Phone, Email, Address, Contact Person, GSTIN, Billing Details, Sales Agent (ફક્ત Admin સેટ કરી શકે), Agreement (Number, Start/End Date, Rate per Sq Ft per Month — Owner Rent Rate), Notes, Documents/Photos Upload.

**Step-by-Step વાપરવાની રીત:**
1. Customers List ખોલો → **+ New Customer**.
2. બધી Detail ભરો.
3. Owner Rent Rate (Agreement) નાખવું હોય તો Agreement Section માં ભરો — આ Rate Decimal (દા.ત. 2.5) પણ હોઈ શકે.
4. Save કરો.
5. પછી Customer ની પોતાની Profile Page પર જઈને Items, Expenses, Invoices, Settlements, SpaceRent, Documents Tab જોઈ શકાય.

**દરેક Button/Action:**
Create, Edit, Archive/Restore, Permanent Delete (Permission પ્રમાણે), Documents Upload.

**જરૂરી માહિતી અને Validation:**
Name અને Phone Compulsory.

**Save કર્યા પછી શું થાય?**
નવો Customer Record બને, Unique Customer ID (દા.ત. CUST-00045) મળે.

**બીજું કયું Module Data મેળવે છે?**
Inventory (Item.owner), Sale Proposals/Combined Invoice (Owner Attribution), Settlements, Owner Rent Management, Owner Payment Allocation.

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: Sales Agent Dropdown ખાલી દેખાય — ફક્ત Admin Role ને જ આ Dropdown Data મળે છે, બીજા Role ને Normal છે.
- *ભૂલ*: Customer ને Permanently Delete કરવા જતા "Cannot Delete" Error — એ Customer ના Item/Settlement/Invoice Record હજુ હોય તો Delete નહીં થાય, પહેલા એ બધા Clear કરવા પડે.

**વ્યવહારિક ઉદાહરણ:**
"Rajesh Furniture Works" નામનો નવો Owner Customer બનાવો — Customer Type "Business Owner", Phone 9876543210, Agreement Rate ₹2.5/sq ft/month. Save કરો → CUST-00089 મળે.

**મહત્વની ચેતવણી:**
Customer ને Archive કરવાથી એનો Data ભૂંસાતો નથી, માત્ર છુપાય છે — Permanent Delete જ કાયમી છે, અને એ પણ Dependent Record હોય તો નહીં થાય.

---

## 3. Buyers

**શા માટે છે?**
Buyer એટલે જે લોકો HR Mart પાસેથી Item ખરીદે છે. આ Module Buyer ની વિગત, Buyer Advance Ledger (વધારે ચૂકવેલા પૈસાનો Credit), અને Refund સંભાળે છે.

**કયા User Role ને Permission છે?**
Dynamic "buyers" Module Permission પ્રમાણે. Buyer Advance Ledger Refund ફક્ત **Admin/Accounts**.

**કયા Menu માંથી ખોલવું?**
Sidebar → Parties Group → **Buyers**.

**દરેક Field શું કામ કરે છે?**
Name, Business Name, Phone, Email, Address, GSTIN, Notes.

**Step-by-Step વાપરવાની રીત:**
1. Buyers List → **+ New Buyer** → વિગત ભરો → Save.
2. Buyer ની Profile Page પર જઈને Advance Balance, Invoice History જુઓ.
3. વધારે ચૂકવેલા પૈસા પાછા આપવા હોય તો **Refund** Button → Original Invoice પસંદ કરો → Amount નાખો (પૂરો રૂપિયો) → Confirm.

**દરેક Button/Action:**
Create, Edit, Archive/Restore, Permanent Delete, Refund (Advance Ledger માંથી).

**જરૂરી માહિતી અને Validation:**
Name અને Phone Compulsory. Refund Amount પૂરો રૂપિયો અને Available Advance Balance કરતાં વધારે નહીં.

**Save કર્યા પછી શું થાય?**
Unique Buyer ID (દા.ત. BYR-00067) મળે.

**બીજું કયું Module Data મેળવે છે?**
Direct Sale/Combined Invoice (Buyer પસંદગી), Invoice/Payment, Buyer Inquiries.

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: Refund Amount વધારે નાખવાથી Error — Available Advance Balance કરતાં વધારે Refund નહીં થાય.

**વ્યવહારિક ઉદાહરણ:**
"Patel Hardware Store" ને Buyer તરીકે ઉમેરો → Phone/Address ભરો → Save → BYR-00067 મળે, હવે એને Direct Sale/Combined Invoice માં પસંદ કરી શકાય.

**મહત્વની ચેતવણી:**
Advance Ledger Refund ફક્ત Admin/Accounts જ કરી શકે, બીજા Role ને આ Button નહીં દેખાય.

---

## 4. Buyer Inquiries

**શા માટે છે?**
જ્યારે કોઈ Buyer કોઈ ચોક્કસ Product માટે પૂછપરછ કરે (પણ હજુ ખરીદી નક્કી ના હોય), ત્યારે આ Module માં Record રાખો — Negotiate કરો, Status Track કરો, છેવટે Buyer તરીકે Convert કરો.

**કયા User Role ને Permission છે?**
Dynamic "buyerEnquiries" Module Permission (Buyers Module થી અલગ Permission).

**કયા Menu માંથી ખોલવું?**
Sidebar → Parties Group → **Buyer Inquiries**.

**દરેક Field શું કામ કરે છે?**
Contact Name/Phone, Product ની વિગત, Expected Price, MRP, HR Mart Price, Status, Negotiation History.

**Step-by-Step વાપરવાની રીત:**
1. નવી Inquiry બનાવો → Contact + Product વિગત ભરો.
2. જરૂર પ્રમાણે Negotiate કરો (ભાવ બદલો, Note ઉમેરો).
3. Status Update કરો.
4. ખરીદી નક્કી થાય તો **Convert to Buyer** Button.

**દરેક Button/Action:**
Create, Edit, Negotiate, Status Update, Convert to Buyer, Delete.

**જરૂરી માહિતી અને Validation:**
Contact Name/Phone Compulsory.

**Save કર્યા પછી શું થાય?**
Inquiry Record બને; Convert કરવાથી નવો Buyer Record બને (અથવા Existing સાથે Link).

**બીજું કયું Module Data મેળવે છે?**
Buyers (Convert થાય ત્યારે).

**સામાન્ય ભૂલો અને ઉપાય:**
કંઈ ખાસ Known Issue નથી.

**વ્યવહારિક ઉદાહરણ:**
"Sharma Traders" તરફથી Sofa Set માટે Inquiry આવી — Expected Price ₹12,000 — Negotiate કરીને ₹11,500 પર સંમતિ થઈ → Convert to Buyer.

**મહત્વની ચેતવણી:**
આ Buyer Module થી અલગ Permission છે — Buyer Module ની Access હોવા છતાં Buyer Inquiries ની Access અલગથી આપવી પડે.

---

## 5. Sales Inquiries

**શા માટે છે?**
જ્યારે કોઈ Customer/Buyer ચોક્કસ Product શોધે છે પણ Stock માં ના હોય, ત્યારે આ Module એ Inquiry Record રાખે છે અને Stock આવે ત્યારે Alert આપે છે (WhatsApp Alert સહિત).

**કયા User Role ને Permission છે?**
બધા Role જોઈ શકે (Operational Tier).

**કયા Menu માંથી ખોલવું?**
Sidebar → Parties Group → **Sales Inquiries**.

**દરેક Field શું કામ કરે છે?**
Contact Name/Phone, Product Name/Model, Length/Width/Height (Decimal ચાલે), Expected Price, MRP, HR Mart Price, Status (Waiting for Stock/Newly Available/Call Pending/Converted to Sale), Sales Agent, Follow-up Outcome.

**Step-by-Step વાપરવાની રીત:**
1. નવી Inquiry બનાવો.
2. Stock Match થાય ત્યારે Dashboard ના "Stock Availability Leads" Section માં દેખાય.
3. Buyer ને Call કરો → Follow-up Outcome નોંધો.
4. વેચાણ થાય તો Status "Converted to Sale" કરો અથવા **Convert to Buyer**.

**દરેક Button/Action:**
Create, Edit, Status Update, Follow-up Outcome, WhatsApp Alert Retry, Convert to Buyer, Delete.

**જરૂરી માહિતી અને Validation:**
Contact Name/Phone Compulsory.

**Save કર્યા પછી શું થાય?**
Inquiry Database માં રહે, નવો મેળ ખાતો Item Stock માં આવે ત્યારે Status આપમેળે "Newly Available" થાય અને Dashboard પર દેખાય.

**બીજું કયું Module Data મેળવે છે?**
Dashboard (Stock Availability Leads), Buyers (Convert થાય ત્યારે).

**સામાન્ય ભૂલો અને ઉપાય:**
WhatsApp Alert ક્યારેક Fail થાય તો **Retry** Button વાપરો.

**વ્યવહારિક ઉદાહરણ:**
Customer ને 6x4 ft નો Study Table જોઈએ છે, Stock માં નથી → Sales Inquiry બનાવી → નવો એવો Item Stock માં આવતા Dashboard પર Alert → Call કરીને વેચાણ પૂરું.

**મહત્વની ચેતવણી:**
Length/Width/Height Field માં Decimal Value (દા.ત. 5.5) બરાબર ચાલે છે.

## 6. Inventory

**શા માટે છે?**
Warehouse માં રાખેલા બધા Item ની Master List — દરેક Item ની વિગત, Status, Owner, Location, Cost, Sticker/QR બધું આ Module માં.

**કયા User Role ને Permission છે?**
Dynamic "items" Module Permission. PDF Export પોતાની Permission-Check સાથે.

**કયા Menu માંથી ખોલવું?**
Sidebar → Warehouse & Stock Group → **Inventory**.

**દરેક Field શું કામ કરે છે?**
Name, Category, Brand, Model, Serial Number, SKU, Owner, Sales Agent, Tracking Type (Serialized/Batch), Quantity, Unit, Length/Width/Height (Decimal ચાલે), Purchase Source/Date/Cost, Estimated Resale Value, MRP, HR Mart Price, Condition, Current Location, Storage Area (Sq Ft, Decimal ચાલે), Received Date, Expected Dispatch Date, Main Photo, Photos, Documents.

**Step-by-Step વાપરવાની રીત:**
1. **+ New Item** → Owner પસંદ કરો → બધી વિગત ભરો → Tracking Type નક્કી કરો (Serialized = એક-એક Unique Piece, Batch = સમાન Item નો જથ્થો).
2. Save કરો.
3. Item ની Detail Page પર Status Change, Location Move, Refurbishment Assign, Sticker Print, Propose Sale (Direct Sale) કરી શકાય.

**દરેક Button/Action:**
Create, Edit, Archive/Restore, Permanent Delete, Status Change, Move Location, Upload Photo/Document, Print Sticker, Propose Sale.

**જરૂરી માહિતી અને Validation:**
Name, Category, Owner, Purchase Cost Compulsory. Purchase Cost/MRP/HR Mart Price/Estimated Resale Value પૂરો રૂપિયો હોવા જોઈએ. Length/Width/Height/Storage Area Decimal ચાલે.

**Save કર્યા પછી શું થાય?**
નવો Item ID (દા.ત. ITM-00234) મળે, Status "Available for Sale" (સીધું જ, અલગ "Received" Step નથી), Warehouse Occupancy Calculation માં ઉમેરાય.

**બીજું કયું Module Data મેળવે છે?**
Direct Sale/Sale Proposal/Combined Invoice, Dispatch, Refurbishment, Stickers, Warehouse Map, Reports.

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: Length/Width/Height માં Decimal (5.5) નાખતા પહેલા Error આવતો હતો — ✅ Fix થયેલ, હવે બરાબર ચાલે છે.
- *ભૂલ*: "Only a Batch-tracked item can be sold in quantity greater than 1" — Serialized Item ની Quantity હંમેશા 1 જ હોય, Batch Item જ વધારે Quantity માં વેચાય.

**વ્યવહારિક ઉદાહરણ:**
Owner "Mehta Furniture" નું એક Serialized Sofa Set ઉમેરો — Category Furniture, Purchase Cost ₹8,000, MRP ₹18,000, HR Mart Price ₹15,000 → Save → ITM-00234, Status "Available for Sale".

**મહત્વની ચેતવણી:**
Item Archive કરવાથી Data ભૂંસાતો નથી. Permanent Delete Dependent Record (Invoice/Dispatch વગેરે) હોય ત્યાં સુધી નહીં થાય.

---

## 7. Warehouse Map

**શા માટે છે?**
Warehouse ના Physical Location (Zone/Aisle/Rack/Bin) Manage કરવા અને દરેક Location ની Occupancy જોવા માટે.

**કયા User Role ને Permission છે?**
Dynamic "warehouseLocations" Module Permission.

**કયા Menu માંથી ખોલવું?**
Sidebar → Warehouse & Stock Group → **Warehouse Map**.

**દરેક Field શું કામ કરે છે?**
Code, Warehouse Name, Zone, Aisle, Rack, Bin, Area (Sq Ft, Decimal ચાલે), Rate Override (Per Sq Ft/Month, Decimal ચાલે — ના ભરો તો Settings નો Default Rate વપરાય).

**Step-by-Step વાપરવાની રીત:**
1. **+ New Location** → Code/Zone/Area ભરો → Save.
2. Map Page પર દરેક Location ની Occupancy % જુઓ.
3. Item ઉમેરતી વખતે આ Location પસંદ કરી શકાય.

**દરેક Button/Action:**
Create, Edit, Archive/Restore, Permanent Delete.

**જરૂરી માહિતી અને Validation:**
Code, Zone, Area Compulsory. Area > 0.

**Save કર્યા પછી શું થાય?**
નવું Location બને, Item Move/Create વખતે Dropdown માં દેખાય.

**બીજું કયું Module Data મેળવે છે?**
Inventory (Item.currentLocation), Rental Report.

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: Area/Rate માં Decimal નાખતા Error — ✅ Fix થયેલ.

**વ્યવહારિક ઉદાહરણ:**
Zone A, Aisle 1, Rack R1, Bin B1 — Area 100 sq ft, Rate ₹12.5/sq ft/month બનાવો.

**મહત્વની ચેતવણી:**
Rate Override ખાલી રાખો તો Settings ના Default Rate મુજબ Rental Calculate થાય.

---

## 8. Refurbishment

**શા માટે છે?**
Item ને વેચાણ પહેલા Repair/Refurbish કરવાની જરૂર પડે ત્યારે એનું Record અને Cost Track કરવા માટે.

**કયા User Role ને Permission છે?**
Dynamic "refurbishment" Module Permission — પણ **Approve** ફક્ત Admin/Warehouse Manager (આ ખાસ રાખેલું છે, જેથી Warehouse Staff ને Approve કરવાની સત્તા ના મળે).

**કયા Menu માંથી ખોલવું?**
Sidebar → Warehouse & Stock Group → **Refurbishment**.

**દરેક Field શું કામ કરે છે?**
Item, Work Description, Assigned To, Repair Cost, Status, Before/After Photos.

**Step-by-Step વાપરવાની રીત:**
1. Item ને Refurbishment માટે Assign કરો → Work Description/Cost ભરો.
2. Status Update કરતા રહો.
3. Admin/Warehouse Manager **Approve** કરે ત્યારે Item ફરી "Available for Sale" થાય.

**દરેક Button/Action:**
Create, Update Status, Approve (Admin/Warehouse Manager જ), Upload Photos.

**જરૂરી માહિતી અને Validation:**
Item, Work Description Compulsory. Repair Cost પૂરો રૂપિયો.

**Save કર્યા પછી શું થાય?**
Item નો Status "Under Refurbishment" થાય, Cost Dashboard ના "Refurbishment Expense" Card માં ઉમેરાય.

**બીજું કયું Module Data મેળવે છે?**
Inventory (Item Status), Dashboard/Reports (Cost).

**સામાન્ય ભૂલો અને ઉપાય:**
Approve Button ના દેખાય — એ Admin/Warehouse Manager સિવાય બીજા Role ને નહીં દેખાય, Normal છે.

**વ્યવહારિક ઉદાહરણ:**
Sofa Set ના પગ તૂટેલા — Refurbishment Assign → Cost ₹500 → Complete → Admin Approve → Item ફરી Available for Sale.

**મહત્વની ચેતવણી:**
Approve ના થાય ત્યાં સુધી Item વેચાણ માટે ઉપલબ્ધ નહીં થાય.

## 10. Sale Proposals

**શા માટે છે?**
જ્યારે વેચાણ પહેલા Owner ની Approval જોઈતી હોય (Direct Sale ની જેમ સીધું નહીં), ત્યારે Sale Proposal બનાવો — એમાં Cost/Margin Snapshot દેખાય, Owner Approve કરે પછી જ Invoice બને.

**કયા User Role ને Permission છે?**
Dynamic "saleProposals" Module Permission.

**કયા Menu માંથી ખોલવું?**
Sidebar → Sales & Fulfillment Group → **Sale Proposals**.

**દરેક Field શું કામ કરે છે?**
Item, Buyer, Quantity (Batch Item જ 1 થી વધારે), Proposed Price (પૂરો રૂપિયો), Discount Amount, GST %.

**Step-by-Step વાપરવાની રીત:**
1. **+ New Proposal** → Item/Buyer/Price ભરો → Save (Draft અથવા સીધું Submit).
2. **Submit for Approval** → Owner/Approver ને Approval Request જાય (જુઓ Module 11).
3. Approve થયા પછી Proposal ની Detail Page પર **Generate Invoice** Button.
4. Invoice બન્યા પછી **Create Dispatch** Button (એકલ-Owner Proposal માટે જ).

**દરેક Button/Action:**
Create Draft, Submit for Approval, Cancel Proposal, Generate Invoice, Create Dispatch, Permanent Delete.

**જરૂરી માહિતી અને Validation:**
Item, Buyer, Proposed Price Compulsory; Proposed Price પૂરો રૂપિયો અને >0.

**Save કર્યા પછી શું થાય?**
Proposal Number (દા.ત. SP-00456) મળે, Cost Snapshot/Margin આપમેળે Calculate થાય.

**બીજું કયું Module Data મેળવે છે?**
Approvals, Invoice, Dispatch, Settlements.

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: Combined Invoice માંથી બનેલ Proposal ની Detail Page ખાલી/₹0 દેખાતી હતી — ✅ Fix થયેલ, હવે દરેક Item ની સાચી વિગત અલગ Table માં દેખાય છે.
- *ભૂલ*: આવા Multi-Item Proposal માટે "Create Dispatch" Button નથી — એના બદલે Invoice Page પર જઈને **Combined Dispatch** વાપરવું (જુઓ તફાવત Section).

**વ્યવહારિક ઉદાહરણ:**
Item ITM-00234, Buyer Patel Hardware, Proposed Price ₹15,000 → Draft → Submit for Approval → Owner Approve → Generate Invoice.

**મહત્વની ચેતવણી:**
Proposed Price પૂરો રૂપિયો જ હોવો જોઈએ (દશાંશ નહીં).

---

## 11. Approvals

**શા માટે છે?**
Owner ની મંજૂરીની રાહ જોતા Sale Proposal ને Approve/Reject કરવા માટે.

**કયા User Role ને Permission છે?**
Admin, Owner/Approver, Warehouse Manager.

**કયા Menu માંથી ખોલવું?**
Sidebar → Sales & Fulfillment Group → **Approvals**.

**દરેક Field શું કામ કરે છે?**
Proposal Number, Requested Date, Decision (Approved/Rejected), Remarks.

**Step-by-Step વાપરવાની રીત:**
1. Pending List માં Proposal જુઓ.
2. Detail જોઈને **Approve** અથવા **Reject** → Remarks લખો.

**દરેક Button/Action:**
Approve, Reject.

**જરૂરી માહિતી અને Validation:**
Decision Compulsory, Remarks Optional (Reject માટે ભલામણ છે).

**Save કર્યા પછી શું થાય?**
Proposal Status "Approved"/"Rejected" થાય. Approved Proposal માંથી Invoice બની શકે.

**બીજું કયું Module Data મેળવે છે?**
Sale Proposals, Invoice.

**સામાન્ય ભૂલો અને ઉપાય:**
Multi-Owner Proposal Group (Combined Invoice માંથી) ને Approval ની જરૂર જ નથી — એ સીધા "Converted" Status માં જાય છે, આ Normal Design છે.

**વ્યવહારિક ઉદાહરણ:**
Owner/Approver Login કરીને Pending Proposal SP-00456 જુએ → Margin/Cost Check કરે → Approve કરે.

**મહત્વની ચેતવણી:**
Reject થયેલ Proposal ફરી Active નહીં થાય, નવું Proposal બનાવવું પડે.

---

## 14. Buyer Payments

**શા માટે છે?**
Buyer પાસેથી મળેલા ખરેખર પૈસાનું Record — Invoice Details Page પર જ **Record Payment** કરાય છે.

**કયા User Role ને Permission છે?**
Record Payment અને Void ફક્ત **Admin/Accounts** (Sales/Buyer Manager ને પણ નહીં — આ Invoice બનાવવા કરતાં Narrower Permission છે).

**કયા Menu માંથી ખોલવું?**
Invoice Details Page → **Record Payment** Button.

**દરેક Field શું કામ કરે છે?**
Amount (પૂરો રૂપિયો), Mode (Cash/Bank Transfer/UPI/Cheque/Card/Other), Reference Number, Notes, Proof Upload.

**Step-by-Step વાપરવાની રીત:**
1. Invoice Details → Record Payment → Amount/Mode/Reference ભરો → Save.
2. વધારે રકમ આવે (Overpayment) તો Confirm Dialog દેખાય — વધારાના પૈસા Buyer ના Advance Ledger માં Credit થાય છે.
3. Receipt PDF **Download** કરી શકાય.
4. ભૂલ થયેલ Payment **Void** કરી શકાય (Admin જ).

**દરેક Button/Action:**
Record Payment, Download Receipt, Void.

**જરૂરી માહિતી અને Validation:**
Amount Compulsory, > 0, પૂરો રૂપિયો.

**Save કર્યા પછી શું થાય?**
Invoice નો Balance Due ઘટે, Payment Status બદલાય. Overpayment હોય તો Buyer Advance Ledger Credit થાય.

**બીજું કયું Module Data મેળવે છે?**
Owner Payment Allocation (પછી આ જ પૈસા Owner વચ્ચે વહેંચવા), Invoice (Payment History), Buyer Advance Ledger.

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: ✅ ચોક્કસ Balance Due રકમ Enter કરતા "nearest valid value" Error (તમારો Original Report) — Fix થયેલ.
- *ભૂલ*: "Record Payment" Button દેખાય છે પણ Click કરવાથી Error — ✅ Fix થયેલ (Admin/Accounts સિવાય બીજા Role ને હવે Button જ નહીં દેખાય).

**વ્યવહારિક ઉદાહરણ:**
Invoice Balance Due ₹43,660 — Record Payment → Amount 43660 → Mode Bank Transfer → Reference TXN12345 → Save → Balance Due ₹0.

**મહત્વની ચેતવણી:**
Void ફક્ત Admin કરી શકે, અને જો એ Payment નો Credit બીજે ક્યાંક વપરાઈ ગયો હોય તો Void નહીં થાય.

---

## 15. Owner Payment Allocation

**શા માટે છે?**
Buyer પાસેથી મળેલા પૈસા, Multi-Owner Invoice હોય તો, કયા Owner ના હિસ્સામાં કેટલા જાય એ નક્કી કરવા માટે. Invoice Details Page પર જ "Owner Allocation" Panel માં.

**કયા User Role ને Permission છે?**
**Admin/Accounts જ** — બીજા Role ને આ Panel જ નહીં દેખાય (Invoice બનાવી શકે એવા Sales/Buyer Manager ને પણ નહીં).

**કયા Menu માંથી ખોલવું?**
Invoice Details Page → Owner Allocation Panel.

**દરેક Field શું કામ કરે છે?**
Payment (કયા Payment માંથી), Sale Proposal (કયા Owner ના હિસ્સામાં), Amount (Decimal ચાલે), Reason.

**Step-by-Step વાપરવાની રીત:**
1. Invoice Details → Owner Allocation Panel → દરેક Owner ની "Outstanding" રકમ જુઓ.
2. **Allocate** Button → Payment પસંદ કરો → Owner/Proposal પસંદ કરો → Amount નાખો → Save.

**દરેક Button/Action:**
Allocate.

**જરૂરી માહિતી અને Validation:**
Amount > 0, Unallocated Balance કરતાં વધારે નહીં.

**Save કર્યા પછી શું થાય?**
એ Owner ના Proposal નો "Allocated" આંકડો વધે, Settlement વખતે આ Allocation ધ્યાનમાં લેવાય.

**બીજું કયું Module Data મેળવે છે?**
Settlements (Allocation-Aware Payout Cap).

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: ✅ Panel ખાલી Error બતાવતી હતી (બીજા Role માટે) — Fix થયેલ, હવે Panel જ Admin/Accounts સિવાય નહીં દેખાય.
- *ભૂલ*: Decimal Amount (₹250.50) નાખતા Error — ✅ Fix થયેલ.

**વ્યવહારિક ઉદાહરણ:**
Combined Invoice માં Owner A (₹8,000) + Owner B (₹12,000). Buyer ₹20,000 ચૂકવે → Allocation Panel માં Owner A ને ₹8,000, Owner B ને ₹12,000 Allocate કરો.

**મહત્વની ચેતવણી:**
Allocation કરવાથી Owner ને પૈસા ચૂકવાઈ નથી જતા — એ માત્ર "કેટલા પૈસા કયા Owner ના છે" નક્કી કરે છે, ખરેખર ચૂકવણી Settlement Module (18) માં થાય છે.

---

## 16. Dispatch

**શા માટે છે?**
એક-Owner, એક Sale Proposal નો માલ Buyer સુધી મોકલવાનું Record — Schedule, Dispatch, Delivery Confirm, Close.

**કયા User Role ને Permission છે?**
Dynamic "dispatch" Module Permission.

**કયા Menu માંથી ખોલવું?**
Sidebar → Sales & Fulfillment Group → **Dispatch**.

**દરેક Field શું કામ કરે છે?**
Sale Proposal, Delivery Address/Contact Name/Phone, Transporter Name, Tracking Reference, Scheduled Date, Outbound Logistics Cost (પૂરો રૂપિયો).

**Step-by-Step વાપરવાની રીત:**
1. **+ New Dispatch** → Sale Proposal પસંદ કરો (Converted Status વાળા) → Delivery વિગત ભરો → Save.
2. Status Update: Schedule → Dispatch → Delivery Confirm → Close.

**દરેક Button/Action:**
Create, Schedule, Mark Dispatched, Confirm Delivery, Close, Download Dispatch Note PDF.

**જરૂરી માહિતી અને Validation:**
Sale Proposal, Delivery Address Compulsory. Outbound Logistics Cost પૂરો રૂપિયો.

**Save કર્યા પછી શું થાય?**
Dispatch Number મળે, Item ની Delivery Track થાય.

**બીજું કયું Module Data મેળવે છે?**
Expense (Logistics Cost), Invoice/Sale Proposal.

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: ✅ Multi-Item (Combined Invoice) Proposal Dropdown માં દેખાતો હતો, પસંદ કરતા "No active invoice exists" Error આવતો — Fix થયેલ, હવે આવા Proposal આ Dropdown માં જ નથી દેખાતા (એના માટે Module 17 — Combined Dispatch — વાપરવું).

**વ્યવહારિક ઉદાહરણ:**
Sale Proposal SP-00456 (Converted) → Dispatch → Delivery Address → Transporter "ABC Logistics" → Schedule → Dispatch → Deliver → Close.

**મહત્વની ચેતવણી:**
Multi-Item Combined Invoice ના Proposal આ Module માં નહીં વપરાય, Module 17 વાપરવું.

---

## 17. Combined Dispatch

**શા માટે છે?**
Combined Invoice ના બધા Owner ના Item એક સાથે, એક Delivery Trip તરીકે મોકલવા માટે — Invoice Details Page પર જ Panel.

**કયા User Role ને Permission છે?**
Dynamic "dispatch" Module Permission (Create/Edit અલગ-અલગ Check).

**કયા Menu માંથી ખોલવું?**
Invoice Details Page → Combined Dispatch Panel.

**દરેક Field શું કામ કરે છે?**
Delivery Address, Transporter Name, Tracking Reference, Scheduled Date, Outbound Logistics Cost (પૂરો રૂપિયો — બધા Item ની Quantity પ્રમાણે આપમેળે વહેંચાય).

**Step-by-Step વાપરવાની રીત:**
1. Multi-Owner Invoice ની Details Page → Combined Dispatch Panel → **Create Combined Dispatch**.
2. Schedule → Mark Dispatched (Logistics Cost નાખો, એ Item ની Quantity પ્રમાણે વહેંચાશે) → Confirm Delivery → Close.

**દરેક Button/Action:**
Create, Schedule, Mark Dispatched, Confirm Delivery, Close.

**જરૂરી માહિતી અને Validation:**
Delivery Address Compulsory. Logistics Cost પૂરો રૂપિયો, >= 0.

**Save કર્યા પછી શું થાય?**
અંદરખાને દરેક Item નો પોતાનો Ordinary Dispatch Record બને (Module 16 જેવો), પણ બધા એક સાથે Status Change થાય. Logistics Cost દરેક Item ની Quantity ના પ્રમાણમાં વહેંચાય.

**બીજું કયું Module Data મેળવે છે?**
Dispatch (અંદરખાના Record), Expense.

**સામાન્ય ભૂલો અને ઉપાય:**
Logistics Cost માં Decimal નાખતા Error — આ બરાબર છે, આ Field પૂરો રૂપિયો જ સ્વીકારે છે.

**વ્યવહારિક ઉદાહરણ:**
Combined Invoice માં Owner A નું 1 Item + Owner B નું 2 Item → Combined Dispatch → Logistics Cost ₹300 → આપમેળે Owner A ને ₹100 (1/3), Owner B ને ₹200 (2/3) ફાળે (Quantity ના પ્રમાણમાં).

**મહત્વની ચેતવણી:**
Combined Dispatch એકલ-Owner Proposal માટે નથી — એના માટે Module 16 (Ordinary Dispatch) વાપરવું.
## 18. Settlements

**શા માટે છે?**
Owner ને ખરેખર પૈસા ચૂકવવા (Owner Payable માંથી Commission બાદ કરીને) અને એ ચુકવણીનો Record રાખવા માટે.

**કયા User Role ને Permission છે?**
**Admin/Accounts જ** "New Settlement" અને "Mark Settled" કરી શકે. **Reverse** પણ Admin/Accounts જ.

**કયા Menu માંથી ખોલવું?**
Sidebar → Finance & Insights Group → **Settlements**.

**દરેક Field શું કામ કરે છે?**
Item/Proposal, Owner, Sale Price, Commission Type (Percent/Fixed), Commission Rate Override (Decimal ચાલે, દા.ત. 12.5%), Commission Amount, Owner Payable, Amount Settled, Status (Pending/Partially Settled/Settled/Reversed).

**Step-by-Step વાપરવાની રીત:**
1. Converted Sale Proposal માટે **New Settlement** → Commission Type/Rate નાખો (ના નાખો તો Settings નો Default વપરાય) → Save → Owner Payable આપમેળે Calculate થાય.
2. Owner ને પૈસા ચૂકવો ત્યારે **Mark Settled** → Amount નાખો (Partial અથવા Full) → Mode/Reference → Save.
3. ભૂલ થયેલ Settlement **Reverse** કરી શકાય (Recovery Case બને જો પૈસા પહેલેથી ચૂકવાઈ ગયા હોય).

**દરેક Button/Action:**
New Settlement, Mark Settled, Reverse.

**જરૂરી માહિતી અને Validation:**
Mark Settled Amount > 0, Remaining Payable કરતાં વધારે નહીં. Reverse માટે Reason Compulsory.

**Save કર્યા પછી શું થાય?**
Owner Payable/Amount Settled Dashboard તથા Reports માં અપડેટ થાય.

**બીજું કયું Module Data મેળવે છે?**
Dashboard (Owner Payable/Settlement Paid Cards), Reports (Owner Commission/Settlement Report), Owner Settlement Recovery (Reverse પછી).

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: ✅ "New Settlement"/"Mark Settled" Button બધા Role ને દેખાતા હતા (Click કરતા Error) — Fix થયેલ, હવે Admin/Accounts સિવાય નહીં દેખાય.
- *ભૂલ*: ✅ Commission Rate માં Decimal (12.5) નાખતા Error — Fix થયેલ.

**વ્યવહારિક ઉદાહરણ:**
Owner Mehta Furniture નો Sale Price ₹15,000, Commission 10% → Commission ₹1,500, Owner Payable ₹13,500. પહેલા ₹8,000 ચૂકવો (Partially Settled), પછી બાકી ₹5,500 (Settled).

**મહત્વની ચેતવણી:**
Buyer એ પૈસા ભર્યા હોવા છતાં Owner ને ચૂકવણી Automatic નથી — Settlement હંમેશા જાતે કરવી પડે.

---

## 19. Owner Rent Management

**શા માટે છે?**
Owner ના Item Warehouse માં જગ્યા રોકે છે એના બદલામાં Owner ભાડું ચૂકવે — આ Module Space Record, Rent Ledger અને Rent Payment સંભાળે છે. Customer Profile ની "SpaceRent" Tab માં.

**કયા User Role ને Permission છે?**
Dynamic "ownerRent" Module Permission — જે Role ને આ Permission નથી, એમને SpaceRent Tab જ નહીં દેખાય.

**કયા Menu માંથી ખોલવું?**
Customers → કોઈ Owner ની Profile → **SpaceRent** Tab.

**દરેક Field શું કામ કરે છે?**
Total Occupied Space (Sq Ft, Decimal ચાલે), Rent Rate (Per Sq Ft/Month, Decimal ચાલે), Effective Date, Reason. Payment Section: Amount (Decimal ચાલે), Mode, Reference.

**Step-by-Step વાપરવાની રીત:**
1. SpaceRent Tab → **Add Space Record** → Occupied Space/Rate/Effective Date/Reason ભરો → Save.
2. Rent Ledger આપમેળે Calculate થાય (Space × Rate × Days).
3. Owner ભાડું ચૂકવે ત્યારે **Add Payment** → Amount/Mode → Save.

**દરેક Button/Action:**
Add Space Record, Add Payment, Void Payment.

**જરૂરી માહિતી અને Validation:**
Occupied Space, Rate >= 0.

**Save કર્યા પછી શું થાય?**
Rent Ledger Update થાય, Pending Rent Balance દેખાય.

**બીજું કયું Module Data મેળવે છે?**
Customer Profile Summary, Final Invoice (Space Update Flag).

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: ✅ SpaceRent Tab બધા Role ને દેખાતી હતી, Permission ના હોય તો Error — Fix થયેલ, હવે Permission ના હોય તો Tab જ નહીં દેખાય.
- *ભૂલ*: ✅ Occupied Space/Rate માં Decimal નાખતા Error — Fix થયેલ.

**વ્યવહારિક ઉદાહરણ:**
Owner Mehta Furniture — 500 sq ft, Rate ₹10/sq ft/month → Add Space Record → દર મહિને ₹5,000 Rent Ledger માં ઉમેરાય.

**મહત્વની ચેતવણી:**
આ Owner → HR Mart દિશામાં પૈસાનો પ્રવાહ છે (ઊલટો, Buyer Payment થી અલગ).

---

## 20. Agent Commissions

**શા માટે છે?**
જે Sales Agent ના કારણે વેચાણ થયું, એમને મળતું Commission Calculate અને Track કરવા માટે.

**કયા User Role ને Permission છે?**
Admin, Accounts (Route `/sales-agents/commissions` પર જ).

**કયા Menu માંથી ખોલવું?**
Sidebar → Finance & Insights Group → **Agent Commissions**.

**દરેક Field શું કામ કરે છે?**
Agent, Invoice/Proposal, Commission %, Commission Amount, Status (Pending/Paid/Reversed).

**Step-by-Step વાપરવાની રીત:**
Commission Invoice બનતી વખતે **આપમેળે** Calculate થાય (Item ના Owner ના Customer Record સાથે જોડાયેલ Agent હોય તો જ) — કંઈ Manual Action જરૂરી નથી, સિવાય ભૂલ થયે **Reverse** કરવાની.

**દરેક Button/Action:**
Reverse (Admin/Accounts જ).

**જરૂરી માહિતી અને Validation:**
Reverse માટે Reason Compulsory; Paid Commission Reverse કરવા Recovery Amount Due જરૂરી (Decimal ચાલે).

**Save કર્યા પછી શું થાય?**
Reverse થયે Recovery Case બને (જુઓ Module 21).

**બીજું કયું Module Data મેળવે છે?**
Agent Commission Recovery, Net Commission Income Report.

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: Commission ના બન્યું — Item પર Sales Agent સીધો નહીં, Item ના **Owner ના Customer Record** સાથે Agent જોડાયેલ હોવો જોઈએ.
- *ભૂલ*: ✅ Recovery Amount Due માં Decimal નાખતા Error — Fix થયેલ.

**વ્યવહારિક ઉદાહરણ:**
Owner Mehta Furniture સાથે Agent "Suresh" જોડાયેલ છે, Commission 10%. Mehta નો Item ₹15,000 માં વેચાય → Suresh ને ₹1,500 Commission આપમેળે બને.

**મહત્વની ચેતવણી:**
Agent Commission અને Owner Commission બે અલગ વસ્તુ છે (જુઓ ભાગ B, તફાવત #2).

---

## 21. Agent Commission Recovery

**શા માટે છે?**
જ્યારે Paid Agent Commission Reverse થાય, ત્યારે Agent પાસેથી એ પૈસા પાછા લેવાનું Track કરવા માટે.

**કયા User Role ને Permission છે?**
Admin, Accounts.

**કયા Menu માંથી ખોલવું?**
Sidebar → Finance & Insights Group → **Agent Commission Recovery**.

**દરેક Field શું કામ કરે છે?**
Agent, Recovery Amount Due, Recovered Amount, Status, Receipt Amount (Decimal ચાલે).

**Step-by-Step વાપરવાની રીત:**
1. Recovery Case List માં જુઓ.
2. Agent પાસેથી પૈસા મળે ત્યારે **Add Receipt** → Amount નાખો → Save.
3. પૂરેપૂરા વસૂલ થયે Status "Closed".

**દરેક Button/Action:**
Add Receipt, Cancel/Write-off (Admin જ).

**જરૂરી માહિતી અને Validation:**
Receipt Amount > 0, Outstanding કરતાં વધારે નહીં.

**Save કર્યા પછી શું થાય?**
Recovered Amount વધે, Outstanding ઘટે.

**બીજું કયું Module Data મેળવે છે?**
Agent Commissions (Original Reverse Record સાથે Link).

**સામાન્ય ભૂલો અને ઉપાય:**
✅ Receipt Amount માં Decimal નાખતા Error — Fix થયેલ.

**વ્યવહારિક ઉદાહરણ:**
Agent Suresh નું ₹1,500 Commission Reverse થયું, Recovery Due ₹1,500. Agent એ ₹1,500 પાછા આપ્યા → Add Receipt → Status Closed.

**મહત્વની ચેતવણી:**
Cancel/Write-off ફક્ત Admin કરી શકે.

---

## 22. Owner Settlement Recovery

**શા માટે છે?**
જ્યારે Paid Owner Settlement Reverse થાય, ત્યારે Owner પાસેથી એ પૈસા પાછા લેવાનું Track કરવા માટે (Agent Commission Recovery જેવું જ, પણ Owner માટે).

**કયા User Role ને Permission છે?**
Admin, Accounts.

**કયા Menu માંથી ખોલવું?**
Sidebar → Finance & Insights Group → **Owner Settlement Recovery**.

**દરેક Field શું કામ કરે છે?**
Owner, Recovery Amount Due, Recovered Amount, Status, Receipt Amount (Decimal ચાલે).

**Step-by-Step વાપરવાની રીત:**
1. Recovery Case List → Owner પાસેથી પૈસા મળે ત્યારે **Add Receipt** → Amount → Save.

**દરેક Button/Action:**
Add Receipt, Cancel/Write-off (Admin જ).

**જરૂરી માહિતી અને Validation:**
Receipt Amount > 0, Outstanding કરતાં વધારે નહીં.

**Save કર્યા પછી શું થાય?**
Recovered Amount વધે.

**બીજું કયું Module Data મેળવે છે?**
Settlements (Original Reverse Record સાથે Link).

**સામાન્ય ભૂલો અને ઉપાય:**
✅ Receipt Amount માં Decimal નાખતા Error — Fix થયેલ.

**વ્યવહારિક ઉદાહરણ:**
Owner Mehta Furniture નું ₹13,500 Settlement Reverse થયું (ભૂલથી ખોટા Owner ને ચૂકવાયું હતું) → Recovery Due ₹13,500 → Owner એ પાછા આપ્યા → Closed.

**મહત્વની ચેતવણી:**
આ Module 21 (Agent Commission Recovery) જેવું જ છે પણ **Owner** માટે, Agent માટે નહીં — બે અલગ Module/Record છે.
## 24. User Management

**શા માટે છે?**
Staff Account બનાવવા, Role આપવા, Password Reset કરવા, Deactivate કરવા, અને Public Sign-up Request Approve/Reject કરવા માટે.

**કયા User Role ને Permission છે?**
**Admin જ**.

**કયા Menu માંથી ખોલવું?**
Sidebar → Administration Group → **User Management**.

**દરેક Field શું કામ કરે છે?**
Name, Email, Password, Role (Admin/Warehouse Manager/Warehouse Staff/Accounts/Sales-Buyer Manager/Owner-Approver). "Sales Agent" Role આ List માં નથી (Sales Agent અલગ Module — 25 — માંથી જ બને છે).

**Step-by-Step વાપરવાની રીત:**
1. **+ New User** → Name/Email/Password/Role ભરો → Save.
2. Public Sign-up Request આવે તો List માં દેખાય → **Approve** (Role પસંદ કરીને) અથવા **Reject**.
3. જરૂર પડે Role બદલો, Deactivate/Activate કરો, Password Reset કરો.

**દરેક Button/Action:**
Create, Edit Role, Deactivate/Activate, Reset Password, Approve Sign-up, Reject Sign-up.

**જરૂરી માહિતી અને Validation:**
Name, Email, Password, Role Compulsory. Email Verify થયેલ હોવું જોઈએ Approve કરવા માટે. છેલ્લો Active Admin Deactivate/Role-Change નહીં થઈ શકે (Lockout Protection).

**Save કર્યા પછી શું થાય?**
નવો User Login કરી શકે, એના Role પ્રમાણે જ Module/Action દેખાય.

**બીજું કયું Module Data મેળવે છે?**
Manage Permissions (Role-based Access), Audit Log.

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: ✅ Public Sign-up ને "Sales Agent" Role આપીને Approve કરી શકાતું હતું, પણ એનાથી અધૂરો/તૂટેલો Account બનતો (Sales Agent Record વગર) — Fix થયેલ, હવે આ Role સાથે Approve નહીં થાય; Sales Agent Module 25 માંથી જ બનાવવો.
- *ભૂલ*: છેલ્લા Admin ને Deactivate/Role-Change કરવાનો પ્રયત્ન — ERP એ રોકે છે, ઓછામાં ઓછો 1 Admin કાયમ Active રહેવો જોઈએ.

**વ્યવહારિક ઉદાહરણ:**
નવો Staff "Ramesh" ને Warehouse Staff Role આપો → Email/Password Set → Ramesh Login કરીને Inventory Module વાપરી શકે.

**મહત્વની ચેતવણી:**
Own Role જાતે બદલી ના શકાય (Self Role-Change Block).

---

## 25. Sales Agents

**શા માટે છે?**
Sales Agent નું Account, Commission %, Password બધું Manage કરવા માટે — આ User Management થી અલગ, ખાસ Sales Agent Module છે.

**કયા User Role ને Permission છે?**
Dynamic "salesAgents" Module Permission. Commission Set કરવું ફક્ત Admin (અથવા ખાસ "Can Manage Commissions" Permission ધરાવતો User). Password Reset ફક્ત Admin.

**કયા Menu માંથી ખોલવું?**
Sidebar → Administration Group → **Sales Agents**.

**દરેક Field શું કામ કરે છે?**
Name, Email, Password, Commission % (Decimal ચાલે, દા.ત. 12.5%).

**Step-by-Step વાપરવાની રીત:**
1. **+ New Agent** → Name/Email/Password/Commission % ભરો → Save.
2. પછી Commission % બદલવું હોય તો **Set Commission**.
3. Agent Portal (અલગ Login) માંથી Agent પોતાના Sales/Invoice/Commission જોઈ શકે.

**દરેક Button/Action:**
Create, Edit, Set Commission, Reset Password, Archive/Restore, Permanent Delete.

**જરૂરી માહિતી અને Validation:**
Name, Email, Password, Commission % (0-100, Decimal ચાલે) Compulsory.

**Save કર્યા પછી શું થાય?**
Agent Login કરી શકે, Agent Portal માં પોતાનો Data જોઈ શકે.

**બીજું કયું Module Data મેળવે છે?**
Agent Commissions (Commission % વપરાય), Customers (Owner-Agent Linking).

**સામાન્ય ભૂલો અને ઉપાય:**
✅ Commission % માં Decimal (12.5) નાખતા Error — Fix થયેલ.

**વ્યવહારિક ઉદાહરણ:**
Agent "Suresh" — Email suresh@example.com, Commission 10% → Create → Suresh પોતાના Agent Portal Login થી પોતાના Sales જોઈ શકે.

**મહત્વની ચેતવણી:**
Sales Agent Account User Management (Module 24) માંથી ના બને — માત્ર આ Module માંથી જ.

---

## 26. Settings

**શા માટે છે?**
Company Branding, Invoice Number Prefix, Default GST/Commission Rate, Rental Rate — બધા Global Setting આ Module માં.

**કયા User Role ને Permission છે?**
જોવા બધા Role (દરેકને પોતાના Role પ્રમાણે જ Field દેખાય), **બદલવું ફક્ત Admin**.

**કયા Menu માંથી ખોલવું?**
Sidebar → Administration Group → **Settings**.

**દરેક Field શું કામ કરે છે?**
Company Name/GSTIN/Phone/Email/Support Phone/Address, Logo/QR/Signature Upload, Default Rate per Sq Ft/Month (Decimal ચાલે), Rental Days per Month Divisor (Decimal ચાલે), Default GST % (Decimal ચાલે), Default Commission % (Decimal ચાલે) અને Type (Percent/Fixed), Invoice/Quotation/Dispatch Number Prefix.

**Step-by-Step વાપરવાની રીત:**
1. Admin Login → Settings → જરૂરી Field બદલો → **Save**.

**દરેક Button/Action:**
Save, Upload Logo/QR/Signature.

**જરૂરી માહિતી અને Validation:**
કંઈ ખાસ Compulsory નથી, પણ Rate/Percent Field યોગ્ય Number હોવા જોઈએ.

**Save કર્યા પછી શું થાય?**
નવા Invoice/Settlement/Rent Calculation પર નવી Setting લાગુ થાય — **જૂના, પહેલેથી બનેલા Invoice પર કોઈ અસર નહીં** (એ પોતાનો જૂનો Snapshot રાખે છે).

**બીજું કયું Module Data મેળવે છે?**
Invoice (Company Snapshot), Owner Rent, Settlement, Direct Sale/Sale Proposal (Default GST/Commission).

**સામાન્ય ભૂલો અને ઉપાય:**
✅ Rate/GST%/Commission% Field માં Decimal નાખતા Error — Fix થયેલ.

**વ્યવહારિક ઉદાહરણ:**
Default GST % 18 માંથી 12 કરો → હવેથી બનતા નવા Invoice માં Default 12% આવશે, જૂના Invoice એ જ 18% પર રહેશે.

**મહત્વની ચેતવણી:**
Settings બદલવાથી જૂના Invoice/PDF ક્યારેય નહીં બદલાય — આ ખાસ Design છે (Historical Safety).

---

## 27. Manage Permissions

**શા માટે છે?**
દરેક Role ને કયા Module ની કઈ Action (View/Create/Edit/Delete વગેરે) ની Permission છે એ Set કરવા માટે.

**કયા User Role ને Permission છે?**
**Admin જ**.

**કયા Menu માંથી ખોલવું?**
Sidebar → Administration Group → **Manage Permissions**.

**દરેક Field શું કામ કરે છે?**
દરેક Role માટે, દરેક Module (Customers, Buyers, Buyer Enquiries, Items, Warehouse Locations, Expenses, Refurbishment, Sale Proposals, Sales Inquiries, Dispatch, Owner Rent, Invoices-Delete) માટે Checkbox: View/Create/Edit/Single Delete/Restore વગેરે.

**Step-by-Step વાપરવાની રીત:**
1. Role પસંદ કરો → Module ની સામે જરૂરી Checkbox Tick/Untick કરો → Save.

**દરેક Button/Action:**
Save per Module/Role.

**જરૂરી માહિતી અને Validation:**
કંઈ ખાસ નથી.

**Save કર્યા પછી શું થાય?**
તરત જ અસર — એ Role ના User ને હવે એ Module ની Permission પ્રમાણે જ Access મળે/જાય (Immediate, Cache Invalidate થાય).

**બીજું કયું Module Data મેળવે છે?**
ઉપર જણાવેલા બધા Module.

**સામાન્ય ભૂલો અને ઉપાય:**
આ ERP માં **બે** Permission System છે — (1) આ Dynamic Matrix (ઉપર જણાવેલા Module માટે) અને (2) Finance/Recovery/Report/User Management જેવા ખાસ Module માટે **કાયમી Hardcoded Role** (Admin/Accounts, ફક્ત Admin, વગેરે — આ Page થી નહીં બદલાય). જો Finance Module ની Permission અહીં ના મળે તો — એ Normal છે, એ Module આ Page થી Control નથી થતું.

**વ્યવહારિક ઉદાહરણ:**
"Sales/Buyer Manager" Role ને "Items" Module ની "Edit" Permission આપો → હવે એ Role Item Edit કરી શકશે.

**મહત્વની ચેતવણી:**
Settlements, Payment Allocation, Agent Commission, Reports, User Management જેવા Module આ Page થી Control નથી થતા — એ કાયમ Admin/Accounts Hardcoded રહે છે.

---

## 28. Sticker / Barcode / QR

**શા માટે છે?**
Item પર ચોંટાડવાનું Sticker Print કરવા માટે — Product ID, MRP, HR Mart Price અને QR Code સાથે. Inventory Module ની અંદર જ છે, અલગ Menu નથી.

**કયા User Role ને Permission છે?**
Inventory ("items") Module ની Permission ધરાવતો કોઈ પણ Role.

**કયા Menu માંથી ખોલવું?**
Inventory → Item Detail Page → **Print Sticker**, અથવા Inventory List → ઘણા Item પસંદ કરીને **Bulk Print**.

**દરેક Field શું કામ કરે છે?**
Product ID (આપમેળે), MRP, HR Mart Price (બંને Item Record માંથી Live વંચાય છે), QR Code (આપમેળે બને), Number of Copies.

**Step-by-Step વાપરવાની રીત:**
1. Item Detail → Print Sticker → Copies સંખ્યા નાખો → Print.
2. ઘણા Item માટે: Inventory List → Item Select કરો → **Bulk Print Sticker** → દરેક Item ની Copies સંખ્યા અલગ-અલગ સેટ કરી શકાય.

**દરેક Button/Action:**
Print, Bulk Print.

**જરૂરી માહિતી અને Validation:**
MRP અને HR Mart Price બંને Item પર Set હોવા જોઈએ — ના હોય તો Print Block થાય, સ્પષ્ટ Message સાથે ("Not Set").

**Save કર્યા પછી શું થાય?**
લાગુ નથી પડતું — આ માત્ર Print Action છે, કંઈ Save નથી થતું.

**બીજું કયું Module Data મેળવે છે?**
Inventory માંથી જ Data વાંચે છે (લાગુ નથી પડતું).

**સામાન્ય ભૂલો અને ઉપાય:**
- *ભૂલ*: "MRP/HR Mart Price not set" — પહેલા Item Edit કરીને એ બંને Field ભરો.

**વ્યવહારિક ઉદાહરણ:**
Item ITM-00234 નું MRP ₹18,000, HR Mart Price ₹15,000 — Print Sticker → 2 Copies → Sticker પર Product ID + MRP + HR Mart Price + QR Code Print થાય.

**મહત્વની ચેતવણી:**
Sticker પર કોઈ પણ કિંમત **કાયમ Item ના Live Record માંથી** આવે છે — Item ની કિંમત બદલાય તો જૂનું Printed Sticker જૂની કિંમત જ બતાવશે (ફરી Print કરવું પડે).

# ભાગ B — મહત્વના તફાવતો (Important Differences)

ઘણા Staff Member ને આ Term Confuse કરે છે. નીચે દરેક જોડીનો સ્પષ્ટ તફાવત:

### 1. Buyer Payment vs Owner Settlement
- **Buyer Payment** = Buyer (ખરીદનાર) પાસેથી HR Mart ને મળતા પૈસા (Invoice સામે).
- **Owner Settlement** = HR Mart તરફથી Owner (માલિક) ને ચૂકવાતા પૈસા (એમનો Item વેચાયા પછીનો હિસ્સો, Commission બાદ કરીને).
- **આ બે સંપૂર્ણપણે અલગ, સ્વતંત્ર Flow છે.** Buyer એ પૈસા ભર્યા એટલે Owner ને આપોઆપ Settlement નથી થઈ જતું — એ અલગ Action છે (જુઓ Module 18). એ જ રીતે, Invoice બન્યો એટલે "પૈસા મળી ગયા" એવું ના ગણવું — ખરેખર Payment Record થાય ત્યારે જ પૈસા મળ્યા ગણાય.

### 2. Owner Commission vs Sales Agent Commission
- **Owner Commission** = HR Mart Owner ના વેચાણમાંથી પોતાનો હિસ્સો/ફી રાખે છે (Settlement વખતે ગણાય, Owner Payable માંથી બાદ થાય).
- **Sales Agent Commission** = જે Sales Agent એ આ વેચાણ કરાવ્યું (Item ના Owner ના Customer Record સાથે જોડાયેલ Agent) એને મળતું Commission — આ HR Mart નો ખર્ચ છે.
- **Net Commission Income Report** આ બંને વચ્ચેનો તફાવત બતાવે છે (Owner Commission બાદ Sales Agent Commission) — પણ એ Business નો કુલ Profit નથી, ફક્ત Commission-સંબંધિત આંકડો છે.

### 3. Invoice Void vs Permanent Delete
- **Void** = Invoice "રદ" થાય છે પણ Database માં Record રહે છે (History/Audit માટે), કારણ લખવું પડે છે. પાછું Active નહીં થાય, પણ જોઈ શકાશે.
- **Permanent Delete** = Invoice કાયમ માટે Database માંથી ભૂંસાઈ જાય છે. ફક્ત ખાસ Permission ધરાવતો Role જ કરી શકે. **ક્યારેય પાછું ના આવે.**
- સામાન્ય રીતે ભૂલ સુધારવા માટે **Void જ વાપરવું**, Delete માત્ર ખરેખર ખોટો/Duplicate Record ભૂંસવા માટે.

### 4. Single-Owner Invoice vs Combined Invoice
- **Single-Owner Invoice** = Direct Sale અથવા Sale Proposal મારફતે બનેલ, એક જ Owner નો એક Item (અથવા Batch Quantity).
- **Combined Invoice** = એક Buyer ને, એક સાથે, **અલગ-અલગ Owner** ના Item — પણ Buyer ને એક જ Invoice/PDF મળે, Owner નું નામ ક્યારેય Buyer-facing PDF માં નથી આવતું.
- Backend બંને માટે લગભગ સરખું જ કામ કરે છે — Combined Invoice અંદરખાને દરેક Owner માટે પોતાનું અલગ Sale Proposal બનાવે છે, પણ Invoice એક જ રહે છે.

### 5. Ordinary Dispatch vs Combined Dispatch
- **Ordinary Dispatch** = એક Sale Proposal/Item માટેનો એક Delivery Record.
- **Combined Dispatch** = Combined Invoice ના બધા Item ને એક સાથે, એક જ Delivery Trip તરીકે Buyer ને મોકલવા માટે — અંદરખાને દરેક Item નો પોતાનો Ordinary Dispatch Record હોય છે, પણ Combined Dispatch એ બધાને એક સાથે Schedule/Dispatch/Deliver/Close કરે છે, અને Outbound Logistics Cost Item ની Quantity પ્રમાણે વહેંચે છે.

### 6. Owner Rent vs Buyer Payment
- **Owner Rent** = Owner ના Item HR Mart ના Warehouse માં જગ્યા રોકે છે એના બદલામાં Owner **HR Mart ને** ભાડું ચૂકવે છે (દિશા ઊલટી — આ વખતે Owner જ પૈસા આપે છે).
- **Buyer Payment** = Buyer HR Mart ને Invoice સામે પૈસા ચૂકવે છે.
- બંને અલગ Ledger, અલગ Model, એકબીજા સાથે ભેગા ન થાય.

# ભાગ C — સંપૂર્ણ Business Workflows

## Workflow A: Owner Registration → Item Creation → Inventory → Stock Management

1. **Customers** (Module 2) ખોલો → **+ New Customer** → Owner ની વિગત ભરો (Name, Phone, Customer Type "Business Owner"/"Individual Owner", Agreement Rate જો Rent લાગુ પડે તો) → Save.
2. એ Owner માટે **Inventory** (Module 6) માં **+ New Item** → Owner પસંદ કરો → Item ની બધી વિગત (Name, Category, Purchase Cost, Tracking Type) ભરો → Save.
3. Item આપમેળે "Available for Sale" Status માં આવે છે, Warehouse Location Assign કરી શકાય.
4. Batch Item હોય તો Stock Quantity Track થાય; નવો Batch આવે ત્યારે એ જ Item માં ઉમેરાય (Purchase Batch History).
5. પૂરું: Owner Registered, Item Available for Sale, Stock Warehouse Map પર Visible.

## Workflow B: Buyer Registration → Buyer Inquiry → Sales Inquiry → Sale Proposal → Approval

1. **Buyers** (Module 3) માં નવો Buyer બનાવો (અથવા **Buyer Inquiries**/​**Sales Inquiries** માંથી પછીથી Convert કરો).
2. Buyer કોઈ Product માટે પૂછપરછ કરે તો **Buyer Inquiries** (Module 4) માં Record કરો, Negotiate કરો.
3. Specific Item Stock માં ના હોય તો **Sales Inquiries** (Module 5) માં Record કરો — Stock આવતા Dashboard Alert મળશે.
4. Item/Buyer નક્કી થયે **Sale Proposals** (Module 10) માં New Proposal બનાવો → Submit for Approval.
5. **Approvals** (Module 11) માં Owner/Approver Approve કરે.
6. પૂરું: Proposal Approved, હવે Invoice Generate કરી શકાય (Workflow C ની જેમ).

## Workflow C: Direct Sale → Final Invoice → Payment → Dispatch

1. **Direct Sale** (Module 9) ખોલો → Item + Buyer પસંદ કરો → ભાવ/Discount/GST નાખો → **Create Final Invoice**.
2. તરત જ એક **Invoice** બને છે (Module 13) — Item નો Status "Sold"/Stock ઘટે.
3. Buyer પૈસા આપે ત્યારે Invoice Details Page પર **Record Payment** કરો (Module 14) — Balance Due ઘટે, Payment History માં દેખાય.
4. Item Buyer સુધી મોકલવા માટે **Dispatch** Module (16) માં જઈને એ Sale Proposal માટે Dispatch બનાવો → Schedule → Dispatch → Delivery Confirm → Close.
5. પૂરું: Invoice Paid, Item Delivered.

## Workflow D: Multi-Owner Combined Sale (સંપૂર્ણ Chain)

એક Buyer → અલગ-અલગ Owner ના અલગ Item → એક Combined Invoice → Buyer Payment → Owner Payment Allocation → Owner Commission → Settlement → Combined Dispatch.

1. **Combined Invoice** (Module 12) ખોલો → Buyer પસંદ કરો → અલગ-અલગ Owner ના Item ઉમેરો → Create Combined Invoice.
2. Backend દરેક Owner માટે અલગ Sale Proposal બનાવે, પણ Invoice **એક જ**.
3. Buyer પૈસા ચૂકવે → Invoice Details Page પર **Record Payment** (Module 14).
4. હવે આ પૈસા કયા Owner ના હિસ્સામાં કેટલા જાય એ નક્કી કરવા **Owner Payment Allocation** (Module 15) કરો — Invoice Details Page પર જ "Owner Allocation Panel" માં.
5. દરેક Owner ના Sale Proposal માટે **Settlement** (Module 18) બનાવો — ત્યાં Commission Type/Rate નાખવાથી Owner Commission આપમેળે Calculate થાય, અને Owner Payable નક્કી થાય.
6. જો Item સાથે Sales Agent જોડાયેલ હોય તો **Agent Commission** (Module 20) આપમેળે બને છે (Invoice બનતી વખતે જ).
7. Owner ને ખરેખર પૈસા ચૂકવો ત્યારે Settlement Page પર **Settle** (Partial અથવા Full) કરો.
8. માલ Buyer સુધી મોકલવા **Combined Dispatch** (Module 17) બનાવો — બધા Owner ના Item એક સાથે Schedule/Dispatch/Deliver/Close થાય, Outbound Logistics Cost Item ની Quantity પ્રમાણે વહેંચાય.
9. પૂરું: Buyer ને Invoice Paid, દરેક Owner ને પોતાનો Settlement Paid, માલ Delivered.

**અગત્યનું:** Step 3 (Buyer Payment) અને Step 7 (Owner Settlement) વચ્ચે કોઈ Automatic Link નથી — Buyer એ પૂરા પૈસા ભર્યા હોવા છતાં, Owner ને ચૂકવવાનું તમારે **જાતે** Settlement Page પર જઈને કરવું પડે છે (જુઓ ભાગ B, તફાવત #1).

## Workflow E: Refurbishment → Expense → Item Availability

1. Item ને Repair ની જરૂર પડે → **Refurbishment** (Module 8) માં Assign કરો, Work Description/Cost ભરો.
2. Item નો Status "Under Refurbishment" થાય (વેચાણ માટે ઉપલબ્ધ નહીં).
3. Repair Cost Dashboard ના "Refurbishment Expense" Card અને Reports માં ઉમેરાય (Expense Module સાથે Link).
4. Work પૂરું થયે **Admin/Warehouse Manager Approve** કરે.
5. પૂરું: Item ફરી "Available for Sale" — હવે Direct Sale/Sale Proposal/Combined Invoice માં વાપરી શકાય.

## Workflow F: Owner Space Rent → Rent Ledger → Rent Payment → Final Invoice Space-Update

1. Owner નો Item Warehouse માં આવે ત્યારે **Owner Rent Management** (Module 19, Customer Profile ની SpaceRent Tab) માં Total Occupied Space/Rate નાખો.
2. Rent Ledger આપમેળે Calculate થાય (Space × Rate × Days).
3. Owner ભાડું ચૂકવે ત્યારે **Add Payment**.
4. જ્યારે Owner નો Item વેચાય (Final Invoice બને), ત્યારે Owner ને "Space Update Pending" Flag લાગે છે — Admin/Accounts એ જાતે જઈને નવી સાચી Occupied Space નોંધવી પડે (ERP આપમેળે નથી ઘટાડતું, કારણ નવી ચોક્કસ માપણી જોઈએ).
5. પૂરું: Rent Ledger સાચો રહે, Owner નું Billing સચોટ રહે.

## Workflow G: Sales Agent → Item Attribution → Agent Commission → Commission Ledger → Recovery

1. **Sales Agents** (Module 25) માં Agent બનાવો, Commission % Set કરો.
2. એ Agent ને **Customers** (Module 2) માં કોઈ Owner ના Record સાથે Sales Agent તરીકે Link કરો (Admin જ કરી શકે) — **Item પર સીધો નહીં, Owner ના Customer Record પર**.
3. એ Owner નો કોઈ Item વેચાય (Invoice બને) ત્યારે Agent Commission આપમેળે Calculate થાય (Module 20).
4. Commission ખોટું Calculate થયું હોય તો **Reverse** કરો → Recovery Case બને.
5. **Agent Commission Recovery** (Module 21) માં Agent પાસેથી પૈસા પાછા વસૂલ કરો.
6. પૂરું: Agent Commission Ledger સચોટ, Recovery Case Closed.

## Workflow H: Reports → Filters → PDF/Excel Export

1. **Reports** (Module 23) ખોલો → જોઈતો Tab પસંદ કરો.
2. Filter ભરો (Date Range, Owner, Buyer, Invoice #, Status — Report પ્રમાણે જે લાગુ પડે).
3. **Apply Filters**.
4. Screen પર Result + Total Row જુઓ.
5. **Download PDF** અથવા (નવા Report માટે) **Download Excel** — એ જ Filter, એ જ આંકડા File માં.

**મહત્વની નોંધ (Module 10 — Sale Proposals સાથે સંબંધિત):** ✅ **(આ Audit માં મળેલ અને Fix કરેલ Bug)** — અગાઉ, Combined Invoice માંથી બનેલા Sale Proposal ની પોતાની Detail Page પર Item/Price/Margin ખાલી/₹0 દેખાતા હતા. હવે Fix થઈ ગયેલ છે — આવા Proposal ની Detail Page પર હવે દરેક Owner ના દરેક Item ની સાચી વિગત (Item, Qty, Price, Discount, GST%, Cost, Margin) એક Table માં દેખાય છે.

**મહત્વની ચેતવણી (Module 16 — Dispatch સાથે સંબંધિત):** ✅ **(આ Audit માં મળેલ અને Fix કરેલ Bug)** — અગાઉ, સામાન્ય Dispatch Module ની Sale Proposal Dropdown માં ભૂલથી Combined Invoice ના Proposal પણ દેખાતા હતા, જે પસંદ કરવાથી ભ્રામક Error આવતો હતો. હવે Fix થઈ ગયેલ છે — Combined Invoice ના Proposal હવે આ Dropdown માં જ નથી દેખાતા (તે હંમેશા Combined Dispatch, Module 17, મારફતે જ થવું જોઈએ); Sale Proposal ની Detail Page પર પણ હવે આવા Proposal માટે "Create Dispatch" Button ના બદલે Combined Dispatch તરફ દોરતી નોંધ દેખાય છે.

## Workflow I: User Management → Roles → Permissions

1. **User Management** (Module 24, Admin જ) માં નવો Staff User બનાવો — Role Select કરો.
2. **Manage Permissions** (Module 27, Admin જ) માં જઈને એ Role ની Module-wise Permission (View/Create/Edit/Delete) Set કરો — ફક્ત Dynamic Module (Customers, Buyers, Items, વગેરે) માટે.
3. Finance/Report/User Management/Recovery જેવા Module ની Permission અહીં નહીં બદલાય — એ કાયમ Hardcoded Role-Based છે (Admin/Accounts, વગેરે).
4. પૂરું: નવો User Login કરીને પોતાના Role/Permission પ્રમાણે જ Module/Action જોશે.

## Workflow J: Invoice Void/Delete, Settlement Reversal અને બીજી Sensitive Action

1. **Invoice Void** (Module 13) — ભૂલ થયેલ Invoice ને "Void" કરો, Reason લખો Compulsory. Record રહે છે, Active નથી ગણાતો.
2. **Invoice Permanent Delete** — ખાસ Permission ધરાવતો Role જ કરી શકે, કાયમ માટે ભૂંસાય, Reason Compulsory.
3. **Settlement Reversal** (Module 18) — Admin/Accounts જ, Reason Compulsory; પૈસા પહેલેથી ચૂકવાઈ ગયા હોય તો Recovery Case બને (Module 22 માં Track થાય).
4. **Agent Commission Reversal** (Module 20) — એ જ રીતે, Recovery Case Module 21 માં Track થાય.
5. **Payment Void** (Module 14) — ફક્ત Admin, અને જો એ Payment નો Credit બીજે વપરાઈ ગયો હોય તો Void નહીં થાય.

**મહત્વનો નિયમ:** આ બધી Action માટે **Reason/કારણ** લખવું Compulsory છે, અને બધી Action Audit Log માં કાયમ માટે નોંધાય છે (કોણે, ક્યારે, શા માટે).

---

# ભાગ D — Training Examples (કાલ્પનિક Data સાથે)

> નીચેના બધા નામ, રકમ અને Item સંપૂર્ણપણે કાલ્પનિક છે.

### ઉદાહરણ 1 — સાદું Direct Sale
Owner "રમેશ ફર્નિચર" નો એક Dining Table (Purchase Cost ₹5,000) Inventory માં ઉમેરો. Buyer "પટેલ હાર્ડવેર" ને ₹12,000 માં Direct Sale કરો. Payment ₹12,000 Record કરો. Dispatch બનાવી, Transporter "ABC Logistics" સાથે Deliver કરો.
**પરિણામ:** Invoice Paid, Item Delivered, Owner Settlement Pending (આગળ Settlement Module માં ચૂકવવાનું).

### ઉદાહરણ 2 — Multi-Owner Combined Invoice
Owner "મહેતા ફર્નિચર" નું Sofa (₹8,000) + Owner "શાહ ઈન્ટિરિયર્સ" નું Dining Set (₹12,000) — બંને Buyer "આનંદ ફર્નિચર માર્ટ" ને એક સાથે Combined Invoice માં વેચો. Buyer ₹20,000 ચૂકવે. Owner Allocation માં ₹8,000 મહેતા ને, ₹12,000 શાહ ને Allocate કરો. બંને માટે અલગ Settlement બનાવી, Commission Calculate કરી, ચૂકવણી કરો. Combined Dispatch થી બંનેનો માલ એક સાથે મોકલો.
**પરિણામ:** એક જ Invoice/PDF Buyer ને, Owner નું નામ PDF માં ક્યાંય નહીં — બંને Owner ને યોગ્ય રકમ Settlement થાય.

### ઉદાહરણ 3 — Sales Agent Commission
Agent "સુરેશ" ને Owner "મહેતા ફર્નિચર" સાથે Link કરો (Commission 10%). મહેતા નો Item ₹15,000 માં વેચાય → સુરેશ ને ₹1,500 Commission આપમેળે બને. ભૂલથી ખોટી Invoice પર Commission બની ગયું હોવાથી Reverse કરવું પડે → Recovery Case → સુરેશ પાસેથી ₹1,500 પાછા વસૂલ.
**પરિણામ:** Agent Commission Ledger સચોટ રહે.

### ઉદાહરણ 4 — Owner Rent
Owner "શાહ ઈન્ટિરિયર્સ" ના Item 500 sq ft Warehouse Space રોકે છે, Rate ₹10/sq ft/month. દર મહિને ₹5,000 Rent Ledger માં ઉમેરાય. શાહ ₹5,000 ચૂકવે → Add Payment. એમનો એક Item વેચાય → Space Update Pending Flag → Staff જાતે નવી Occupied Space (દા.ત. 450 sq ft) નોંધે.
**પરિણામ:** Rent Billing સચોટ, Space Tracking અપડેટેડ.

