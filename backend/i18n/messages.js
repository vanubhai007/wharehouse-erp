// Phase D-5A: centralized backend error-message translation. English is the
// existing, unchanged default - nothing here can alter what any existing
// caller already sees in English, and every backend test (which never sets
// a non-default languagePreference) keeps seeing exactly the same text as
// before. Hindi/Gujarati are only substituted when the authenticated
// requester's own User.languagePreference is 'hi'/'gu' (see
// middleware/errorHandler.js, the single place this is applied).
//
// Scope: validation messages (validators/*.js), authentication/authorization
// messages (middleware/auth.js, authorizeModule.js), not-found messages
// across every module, the generic Mongoose/Multer/duplicate-key messages
// errorHandler.js itself produces, and the Phase D-1A archive/restore
// business messages. This does not attempt to translate every narrower,
// flow-specific business-rule message in every controller (payments,
// commissions, settlements, approvals, dispatch, sale proposals, etc.) -
// an entry simply isn't looked up for those, and translate() always falls
// back to returning the original English text unchanged, so a missing
// entry is never a broken or blank message, only an untranslated one.

const EXACT = {
  // --- generic ApiError defaults ---
  'Not authorized': { hi: 'अनधिकृत', gu: 'અનધિકૃત' },
  Forbidden: { hi: 'निषिद्ध', gu: 'પ્રતિબંધિત' },
  'Resource not found': { hi: 'संसाधन नहीं मिला', gu: 'સંસાધન મળ્યું નથી' },
  Conflict: { hi: 'विरोध', gu: 'સંઘર્ષ' },
  'Internal server error': { hi: 'सर्वर में आंतरिक त्रुटि', gu: 'સર્વરમાં આંતરિક ભૂલ' },
  'Validation failed': { hi: 'सत्यापन विफल रहा', gu: 'વેલિડેશન નિષ્ફળ થયું' },

  // --- authentication (middleware/auth.js, authController.js) ---
  'No authentication token provided': { hi: 'कोई प्रमाणीकरण टोकन प्रदान नहीं किया गया', gu: 'કોઈ ઓથેન્ટિકેશન ટોકન આપવામાં આવ્યું નથી' },
  'Invalid or expired token': { hi: 'टोकन अमान्य या समाप्त हो गया है', gu: 'ટોકન અમાન્ય અથવા સમય બહાર છે' },
  'User account not found or disabled': { hi: 'उपयोगकर्ता खाता नहीं मिला या निष्क्रिय है', gu: 'યુઝર એકાઉન્ટ મળ્યું નથી અથવા નિષ્ક્રિય છે' },
  'Your session has expired. Please sign in again.': {
    hi: 'आपका सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।',
    gu: 'તમારું સેશન પૂરું થયું છે. કૃપા કરીને ફરીથી સાઇન ઇન કરો.',
  },
  'Sales Agent accounts can only use the Agent Portal.': {
    hi: 'सेल्स एजेंट खाते केवल एजेंट पोर्टल का उपयोग कर सकते हैं।',
    gu: 'સેલ્સ એજન્ટ એકાઉન્ટ માત્ર એજન્ટ પોર્ટલનો ઉપયોગ કરી શકે છે.',
  },
  'Invalid email or password': { hi: 'अमान्य ईमेल या पासवर्ड', gu: 'અમાન્ય ઇમેલ અથવા પાસવર્ડ' },
  'Invalid Agent ID or password': { hi: 'अमान्य एजेंट आईडी या पासवर्ड', gu: 'અમાન્ય એજન્ટ આઈડી અથવા પાસવર્ડ' },
  'This account has been disabled. Contact an administrator.': {
    hi: 'यह खाता निष्क्रिय कर दिया गया है। किसी प्रशासक से संपर्क करें।',
    gu: 'આ એકાઉન્ટ નિષ્ક્રિય કરવામાં આવ્યું છે. એડમિનિસ્ટ્રેટરનો સંપર્ક કરો.',
  },
  'Reset link is invalid or has expired': { hi: 'रीसेट लिंक अमान्य है या समाप्त हो गया है', gu: 'રીસેટ લિંક અમાન્ય છે અથવા સમય બહાર છે' },
  'Invalid reset token': { hi: 'अमान्य रीसेट टोकन', gu: 'અમાન્ય રીસેટ ટોકન' },

  // --- authorization (role/permission denial - dynamic pattern below covers the templated form too) ---
  'A valid setup token is required to create the first Admin account.': {
    hi: 'पहला एडमिन खाता बनाने के लिए एक मान्य सेटअप टोकन आवश्यक है।',
    gu: 'પહેલું એડમિન એકાઉન્ટ બનાવવા માટે માન્ય સેટઅપ ટોકન જરૂરી છે.',
  },
  'Initial setup is disabled. Set SETUP_TOKEN on the server to enable it.': {
    hi: 'प्रारंभिक सेटअप निष्क्रिय है। इसे सक्षम करने के लिए सर्वर पर SETUP_TOKEN सेट करें।',
    gu: 'પ્રારંભિક સેટઅપ નિષ્ક્રિય છે. તેને સક્રિય કરવા સર્વર પર SETUP_TOKEN સેટ કરો.',
  },

  // --- not-found (shared across many controllers) ---
  'Commission record not found': { hi: 'कमीशन रिकॉर्ड नहीं मिला', gu: 'કમિશન રેકોર્ડ મળ્યો નથી' },
  'Recovery case not found': { hi: 'रिकवरी केस नहीं मिला', gu: 'રિકવરી કેસ મળ્યો નથી' },
  'No Sales Agent profile is linked to this account.': {
    hi: 'इस खाते से कोई सेल्स एजेंट प्रोफ़ाइल जुड़ी नहीं है।',
    gu: 'આ એકાઉન્ટ સાથે કોઈ સેલ્સ એજન્ટ પ્રોફાઇલ જોડાયેલ નથી.',
  },
  'Owner not found': { hi: 'मालिक नहीं मिला', gu: 'માલિક મળ્યો નથી' },
  'Buyer not found': { hi: 'खरीदार नहीं मिला', gu: 'ખરીદનાર મળ્યો નથી' },
  'Invoice not found': { hi: 'इनवॉइस नहीं मिला', gu: 'ઇનવોઇસ મળ્યું નથી' },
  'Approval request not found': { hi: 'स्वीकृति अनुरोध नहीं मिला', gu: 'મંજૂરી વિનંતી મળી નથી' },
  'Customer not found': { hi: 'ग्राहक नहीं मिला', gu: 'ગ્રાહક મળ્યો નથી' },
  'Dispatch not found': { hi: 'डिस्पैच नहीं मिला', gu: 'ડિસ્પેચ મળ્યું નથી' },
  'Expense not found': { hi: 'खर्च नहीं मिला', gu: 'ખર્ચ મળ્યો નથી' },
  'Item not found': { hi: 'आइटम नहीं मिला', gu: 'આઇટમ મળી નથી' },
  'Refurbishment job not found': { hi: 'पुनर्निर्माण कार्य नहीं मिला', gu: 'રિફર્બિશમેન્ટ જોબ મળી નથી' },
  'Sale proposal not found': { hi: 'बिक्री प्रस्ताव नहीं मिला', gu: 'વેચાણ પ્રસ્તાવ મળ્યો નથી' },
  'Sales Agent not found': { hi: 'सेल्स एजेंट नहीं मिला', gu: 'સેલ્સ એજન્ટ મળ્યો નથી' },
  'Sales inquiry not found': { hi: 'बिक्री पूछताछ नहीं मिली', gu: 'વેચાણ પૂછપરછ મળી નથી' },
  'Settlement not found': { hi: 'निपटान नहीं मिला', gu: 'સેટલમેન્ટ મળ્યું નથી' },
  'User not found': { hi: 'उपयोगकर्ता नहीं मिला', gu: 'યુઝર મળ્યો નથી' },
  'Location not found': { hi: 'स्थान नहीं मिला', gu: 'લોકેશન મળ્યું નથી' },
  'Enquiry not found': { hi: 'पूछताछ नहीं मिली', gu: 'પૂછપરછ મળી નથી' },
  'Payment not found': { hi: 'भुगतान नहीं मिला', gu: 'પેમેન્ટ મળ્યું નથી' },

  // --- Phase D-1A archive/restore (record / item / location / expense) ---
  'A reason is required to archive this record.': { hi: 'इस रिकॉर्ड को आर्काइव करने के लिए एक कारण आवश्यक है।', gu: 'આ રેકોર્ડ આર્કાઇવ કરવા માટે કારણ જરૂરી છે.' },
  'This record is already archived.': { hi: 'यह रिकॉर्ड पहले से ही आर्काइव किया गया है।', gu: 'આ રેકોર્ડ પહેલેથી જ આર્કાઇવ થયેલ છે.' },
  'A reason is required to restore this record.': { hi: 'इस रिकॉर्ड को पुनर्स्थापित करने के लिए एक कारण आवश्यक है।', gu: 'આ રેકોર્ડ પુનઃસ્થાપિત કરવા માટે કારણ જરૂરી છે.' },
  'This record is not archived.': { hi: 'यह रिकॉर्ड आर्काइव नहीं किया गया है।', gu: 'આ રેકોર્ડ આર્કાઇવ થયેલ નથી.' },
  'A reason is required to archive this expense.': { hi: 'इस खर्च को आर्काइव करने के लिए एक कारण आवश्यक है।', gu: 'આ ખર્ચ આર્કાઇવ કરવા માટે કારણ જરૂરી છે.' },
  'This expense is already archived.': { hi: 'यह खर्च पहले से ही आर्काइव किया गया है।', gu: 'આ ખર્ચ પહેલેથી જ આર્કાઇવ થયેલ છે.' },
  'A reason is required to restore this expense.': { hi: 'इस खर्च को पुनर्स्थापित करने के लिए एक कारण आवश्यक है।', gu: 'આ ખર્ચ પુનઃસ્થાપિત કરવા માટે કારણ જરૂરી છે.' },
  'This expense is not archived.': { hi: 'यह खर्च आर्काइव नहीं किया गया है।', gu: 'આ ખર્ચ આર્કાઇવ થયેલ નથી.' },
  'A reason is required to archive this item.': { hi: 'इस आइटम को आर्काइव करने के लिए एक कारण आवश्यक है।', gu: 'આ આઇટમ આર્કાઇવ કરવા માટે કારણ જરૂરી છે.' },
  'This item is already archived.': { hi: 'यह आइटम पहले से ही आर्काइव किया गया है।', gu: 'આ આઇટમ પહેલેથી જ આર્કાઇવ થયેલ છે.' },
  'A reason is required to restore this item.': { hi: 'इस आइटम को पुनर्स्थापित करने के लिए एक कारण आवश्यक है।', gu: 'આ આઇટમ પુનઃસ્થાપિત કરવા માટે કારણ જરૂરી છે.' },
  'This item is not archived.': { hi: 'यह आइटम आर्काइव नहीं किया गया है।', gu: 'આ આઇટમ આર્કાઇવ થયેલ નથી.' },
  'A reason is required to archive this location.': { hi: 'इस स्थान को आर्काइव करने के लिए एक कारण आवश्यक है।', gu: 'આ લોકેશન આર્કાઇવ કરવા માટે કારણ જરૂરી છે.' },
  'This location is already archived.': { hi: 'यह स्थान पहले से ही आर्काइव किया गया है।', gu: 'આ લોકેશન પહેલેથી જ આર્કાઇવ થયેલ છે.' },
  'A reason is required to restore this location.': { hi: 'इस स्थान को पुनर्स्थापित करने के लिए एक कारण आवश्यक है।', gu: 'આ લોકેશન પુનઃસ્થાપિત કરવા માટે કારણ જરૂરી છે.' },
  'This location is not archived.': { hi: 'यह स्थान आर्काइव नहीं किया गया है।', gu: 'આ લોકેશન આર્કાઇવ થયેલ નથી.' },
  'Cannot archive a location that currently holds inventory': {
    hi: 'जिस स्थान पर वर्तमान में इन्वेंट्री है, उसे आर्काइव नहीं किया जा सकता',
    gu: 'જે લોકેશનમાં હાલમાં ઇન્વેન્ટરી છે તેને આર્કાઇવ કરી શકાતું નથી',
  },

  // --- validators/*.js (body().withMessage(...), deduplicated) ---
  'A valid email is required': { hi: 'एक मान्य ईमेल आवश्यक है', gu: 'માન્ય ઇમેલ જરૂરી છે' },
  'Agent ID is required': { hi: 'एजेंट आईडी आवश्यक है', gu: 'એજન્ટ આઈડી જરૂરી છે' },
  'Password is required': { hi: 'पासवर्ड आवश्यक है', gu: 'પાસવર્ડ જરૂરી છે' },
  'Name is required': { hi: 'नाम आवश्यक है', gu: 'નામ જરૂરી છે' },
  'Password must be at least 8 characters': { hi: 'पासवर्ड कम से कम 8 अक्षरों का होना चाहिए', gu: 'પાસવર્ડ ઓછામાં ઓછા 8 અક્ષરોનો હોવો જોઈએ' },
  'Invalid role': { hi: 'अमान्य भूमिका', gu: 'અમાન્ય ભૂમિકા' },
  'A valid email address is required': { hi: 'एक मान्य ईमेल पता आवश्यक है', gu: 'માન્ય ઇમેલ એડ્રેસ જરૂરી છે' },
  'Email address is too long': { hi: 'ईमेल पता बहुत लंबा है', gu: 'ઇમેલ એડ્રેસ ઘણું લાંબું છે' },
  'Name must be 2-100 characters': { hi: 'नाम 2-100 अक्षरों का होना चाहिए', gu: 'નામ 2-100 અક્ષરોનું હોવું જોઈએ' },
  'Password must be 8-128 characters': { hi: 'पासवर्ड 8-128 अक्षरों का होना चाहिए', gu: 'પાસવર્ડ 8-128 અક્ષરોનો હોવો જોઈએ' },
  'Enter the 6-digit code': { hi: '6 अंकों का कोड दर्ज करें', gu: '6 અંકનો કોડ દાખલ કરો' },
  'Theme must be light or dark': { hi: 'थीम लाइट या डार्क होनी चाहिए', gu: 'થીમ લાઇટ અથવા ડાર્ક હોવી જોઈએ' },
  'Language must be en, hi or gu': { hi: 'भाषा en, hi या gu होनी चाहिए', gu: 'ભાષા en, hi અથવા gu હોવી જોઈએ' },
  'Buyer name is required': { hi: 'खरीदार का नाम आवश्यक है', gu: 'ખરીદનારનું નામ જરૂરી છે' },
  'Phone is required': { hi: 'फ़ोन नंबर आवश्यक है', gu: 'ફોન નંબર જરૂરી છે' },
  'Invalid email': { hi: 'अमान्य ईमेल', gu: 'અમાન્ય ઇમેલ' },
  'Product name / description is required': { hi: 'उत्पाद का नाम / विवरण आवश्यक है', gu: 'ઉત્પાદનું નામ / વર્ણન જરૂરી છે' },
  'Quantity must be a positive number': { hi: 'मात्रा एक सकारात्मक संख्या होनी चाहिए', gu: 'જથ્થો સકારાત્મક સંખ્યા હોવો જોઈએ' },
  'Expected price must be a non-negative number': { hi: 'अनुमानित कीमत एक ऋणेतर संख्या होनी चाहिए', gu: 'અપેક્ષિત કિંમત ઋણેતર ન હોય તેવી સંખ્યા હોવી જોઈએ' },
  'MRP must be a non-negative number': { hi: 'एमआरपी एक ऋणेतर संख्या होनी चाहिए', gu: 'એમઆરપી ઋણેતર ન હોય તેવી સંખ્યા હોવી જોઈએ' },
  'HR Mart Price must be a non-negative number': { hi: 'एचआर मार्ट कीमत एक ऋणेतर संख्या होनी चाहिए', gu: 'એચઆર માર્ટ કિંમત ઋણેતર ન હોય તેવી સંખ્યા હોવી જોઈએ' },
  'Invalid source': { hi: 'अमान्य स्रोत', gu: 'અમાન્ય સ્રોત' },
  'Invalid status': { hi: 'अमान्य स्थिति', gu: 'અમાન્ય સ્ટેટસ' },
  'Invalid priority': { hi: 'अमान्य प्राथमिकता', gu: 'અમાન્ય પ્રાયોરિટી' },
  'Invalid customer type': { hi: 'अमान्य ग्राहक प्रकार', gu: 'અમાન્ય ગ્રાહક પ્રકાર' },
  'Sale proposal is required': { hi: 'बिक्री प्रस्ताव आवश्यक है', gu: 'વેચાણ પ્રસ્તાવ જરૂરી છે' },
  'Delivery address is required': { hi: 'डिलीवरी पता आवश्यक है', gu: 'ડિલિવરી સરનામું જરૂરી છે' },
  'Item is required': { hi: 'आइटम आवश्यक है', gu: 'આઇટમ જરૂરી છે' },
  'Invalid expense category': { hi: 'अमान्य खर्च श्रेणी', gu: 'અમાન્ય ખર્ચ કેટેગરી' },
  'Amount must be greater than 0': { hi: 'राशि 0 से अधिक होनी चाहिए', gu: 'રકમ 0 થી વધુ હોવી જોઈએ' },
  'Invalid date': { hi: 'अमान्य तिथि', gu: 'અમાન્ય તારીખ' },
  'Buyer is required': { hi: 'खरीदार आवश्यक है', gu: 'ખરીદનાર જરૂરી છે' },
  'Unit price must be greater than 0': { hi: 'यूनिट कीमत 0 से अधिक होनी चाहिए', gu: 'યુનિટ કિંમત 0 થી વધુ હોવી જોઈએ' },
  'Item name is required': { hi: 'आइटम का नाम आवश्यक है', gu: 'આઇટમનું નામ જરૂરી છે' },
  'Category is required': { hi: 'श्रेणी आवश्यक है', gu: 'કેટેગરી જરૂરી છે' },
  'Owner/customer is required': { hi: 'मालिक/ग्राहक आवश्यक है', gu: 'માલિક/ગ્રાહક જરૂરી છે' },
  'Purchase cost must be a non-negative number': { hi: 'खरीद लागत एक ऋणेतर संख्या होनी चाहिए', gu: 'ખરીદ કિંમત ઋણેતર ન હોય તેવી સંખ્યા હોવી જોઈએ' },
  'Target status is required': { hi: 'लक्ष्य स्थिति आवश्यक है', gu: 'ટાર્ગેટ સ્ટેટસ જરૂરી છે' },
  'Invalid payment direction': { hi: 'अमान्य भुगतान दिशा', gu: 'અમાન્ય પેમેન્ટ દિશા' },
  'Work description is required': { hi: 'कार्य विवरण आवश्यक है', gu: 'કામનું વર્ણન જરૂરી છે' },
  'Assigned staff/vendor is required': { hi: 'नियुक्त स्टाफ/विक्रेता आवश्यक है', gu: 'સોંપેલ સ્ટાફ/વેન્ડર જરૂરી છે' },
  'Start date is required': { hi: 'प्रारंभ तिथि आवश्यक है', gu: 'શરૂઆતની તારીખ જરૂરી છે' },
  'Proposed price must be greater than 0': { hi: 'प्रस्तावित कीमत 0 से अधिक होनी चाहिए', gu: 'પ્રસ્તાવિત કિંમત 0 થી વધુ હોવી જોઈએ' },
  'Commission percent must be between 0 and 100': { hi: 'कमीशन प्रतिशत 0 और 100 के बीच होना चाहिए', gu: 'કમિશન ટકાવારી 0 અને 100 ની વચ્ચે હોવી જોઈએ' },
  'Contact name is required': { hi: 'संपर्क नाम आवश्यक है', gu: 'સંપર્ક નામ જરૂરી છે' },
  'Location code is required': { hi: 'स्थान कोड आवश्यक है', gu: 'લોકેશન કોડ જરૂરી છે' },
  'Zone is required': { hi: 'ज़ोन आवश्यक है', gu: 'ઝોન જરૂરી છે' },
  'Area (sq ft) must be greater than 0': { hi: 'क्षेत्र (वर्ग फुट) 0 से अधिक होना चाहिए', gu: 'ક્ષેત્રફળ (ચો. ફૂટ) 0 થી વધુ હોવું જોઈએ' },

  // --- Phase D-5A continuation: business-rule messages (payments,
  // commissions, settlements, approvals, sale proposals, dispatch,
  // invoices, refurbishment, sales inquiries, buyers, items, users) ---
  'A reason (notes) is required when forcing a duplicate payment.': {
    hi: 'डुप्लिकेट भुगतान को बलपूर्वक दर्ज करने के लिए एक कारण (नोट्स) आवश्यक है।',
    gu: 'ડુપ્લિકેટ પેમેન્ટને ફરજિયાત દાખલ કરવા માટે કારણ (નોંધ) જરૂરી છે.',
  },
  'A reason is required to void a payment.': { hi: 'भुगतान रद्द करने के लिए एक कारण आवश्यक है।', gu: 'પેમેન્ટ વોઇડ કરવા માટે કારણ જરૂરી છે.' },
  'Invalid buyer on invoice': { hi: 'इनवॉइस पर अमान्य खरीदार', gu: 'ઇનવોઇસ પર અમાન્ય ખરીદનાર' },
  'Invalid invoice reference': { hi: 'अमान्य इनवॉइस संदर्भ', gu: 'અમાન્ય ઇનવોઇસ સંદર્ભ' },
  'Invalid invoice reference on this payment': { hi: 'इस भुगतान पर अमान्य इनवॉइस संदर्भ', gu: 'આ પેમેન્ટ પર અમાન્ય ઇનવોઇસ સંદર્ભ' },
  'No files uploaded': { hi: 'कोई फ़ाइल अपलोड नहीं की गई', gu: 'કોઈ ફાઇલ અપલોડ કરેલ નથી' },
  'This payment has already been voided.': { hi: 'यह भुगतान पहले ही रद्द किया जा चुका है।', gu: 'આ પેમેન્ટ પહેલેથી જ વોઇડ થયેલ છે.' },
  'A positive recoveryAmountDue is required to reverse a Paid commission.': {
    hi: 'भुगतान किए गए कमीशन को उलटने के लिए एक सकारात्मक recoveryAmountDue आवश्यक है।',
    gu: 'ચૂકવેલ કમિશનને રિવર્સ કરવા માટે સકારાત્મક recoveryAmountDue જરૂરી છે.',
  },
  'A reason is required to reverse a commission.': { hi: 'कमीशन उलटने के लिए एक कारण आवश्यक है।', gu: 'કમિશન રિવર્સ કરવા માટે કારણ જરૂરી છે.' },
  'Invalid sale proposal': { hi: 'अमान्य बिक्री प्रस्ताव', gu: 'અમાન્ય વેચાણ પ્રસ્તાવ' },
  'No invoice has been generated for this sale yet.': { hi: 'इस बिक्री के लिए अभी तक कोई इनवॉइस जनरेट नहीं हुआ है।', gu: 'આ વેચાણ માટે હજુ કોઈ ઇનવોઇસ જનરેટ થયું નથી.' },
  'This commission has already been paid': { hi: 'यह कमीशन पहले ही भुगतान किया जा चुका है', gu: 'આ કમિશન પહેલેથી જ ચૂકવાઈ ગયું છે' },
  'This commission has already been reversed.': { hi: 'यह कमीशन पहले ही उलटा जा चुका है।', gu: 'આ કમિશન પહેલેથી જ રિવર્સ થયેલ છે.' },
  'This item has no Sales Agent assigned - there is no commission to calculate.': {
    hi: 'इस आइटम को कोई सेल्स एजेंट नियुक्त नहीं है - गणना करने के लिए कोई कमीशन नहीं है।',
    gu: 'આ આઇટમને કોઈ સેલ્સ એજન્ટ સોંપેલ નથી - ગણતરી કરવા માટે કોઈ કમિશન નથી.',
  },
  'A reason is required to create a recovery case.': { hi: 'रिकवरी केस बनाने के लिए एक कारण आवश्यक है।', gu: 'રિકવરી કેસ બનાવવા માટે કારણ જરૂરી છે.' },
  'A recovery case already exists for this commission.': { hi: 'इस कमीशन के लिए एक रिकवरी केस पहले से मौजूद है।', gu: 'આ કમિશન માટે રિકવરી કેસ પહેલેથી જ અસ્તિત્વમાં છે.' },
  'Invalid agent commission reference': { hi: 'अमान्य एजेंट कमीशन संदर्भ', gu: 'અમાન્ય એજન્ટ કમિશન સંદર્ભ' },
  'amount must be greater than 0.': { hi: 'राशि 0 से अधिक होनी चाहिए।', gu: 'રકમ 0 થી વધુ હોવી જોઈએ.' },
  'recoveryAmountDue must be greater than 0.': { hi: 'recoveryAmountDue 0 से अधिक होना चाहिए।', gu: 'recoveryAmountDue 0 થી વધુ હોવું જોઈએ.' },
  'A recovery case already exists for this settlement.': { hi: 'इस निपटान के लिए एक रिकवरी केस पहले से मौजूद है।', gu: 'આ સેટલમેન્ટ માટે રિકવરી કેસ પહેલેથી જ અસ્તિત્વમાં છે.' },
  'Invalid settlement reference': { hi: 'अमान्य निपटान संदर्भ', gu: 'અમાન્ય સેટલમેન્ટ સંદર્ભ' },
  'A positive recoveryAmountDue is required to reverse a Settled settlement.': {
    hi: 'निपटाए गए निपटान को उलटने के लिए एक सकारात्मक recoveryAmountDue आवश्यक है।',
    gu: 'સેટલ થયેલ સેટલમેન્ટને રિવર્સ કરવા માટે સકારાત્મક recoveryAmountDue જરૂરી છે.',
  },
  'A reason is required to reverse a settlement.': { hi: 'निपटान उलटने के लिए एक कारण आवश्यक है।', gu: 'સેટલમેન્ટ રિવર્સ કરવા માટે કારણ જરૂરી છે.' },
  'This settlement has already been paid out': { hi: 'यह निपटान पहले ही भुगतान किया जा चुका है', gu: 'આ સેટલમેન્ટ પહેલેથી જ ચૂકવાઈ ગયું છે' },
  'This settlement has already been reversed.': { hi: 'यह निपटान पहले ही उलटा जा चुका है।', gu: 'આ સેટલમેન્ટ પહેલેથી જ રિવર્સ થયેલ છે.' },
  'A reason is required when rejecting a proposal.': { hi: 'प्रस्ताव को अस्वीकार करते समय एक कारण आवश्यक है।', gu: 'પ્રસ્તાવ નકારતી વખતે કારણ જરૂરી છે.' },
  'Only an Owner/Approver or Admin may approve or reject a sale proposal': {
    hi: 'केवल एक मालिक/स्वीकर्ता या एडमिन ही बिक्री प्रस्ताव को स्वीकृत या अस्वीकृत कर सकता है',
    gu: 'માત્ર માલિક/મંજૂરકર્તા અથવા એડમિન જ વેચાણ પ્રસ્તાવને મંજૂર અથવા નકારી શકે છે',
  },
  'Invalid item': { hi: 'अमान्य आइटम', gu: 'અમાન્ય આઇટમ' },
  'A reason is required to cancel a quotation.': { hi: 'कोटेशन रद्द करने के लिए एक कारण आवश्यक है।', gu: 'ક્વોટેશન કેન્સલ કરવા માટે કારણ જરૂરી છે.' },
  'A reason is required to void an invoice.': { hi: 'इनवॉइस रद्द करने के लिए एक कारण आवश्यक है।', gu: 'ઇનવોઇસ વોઇડ કરવા માટે કારણ જરૂરી છે.' },
  'Invalid buyer': { hi: 'अमान्य खरीदार', gu: 'અમાન્ય ખરીદનાર' },
  "This endpoint is for real Invoices only - use the Cancel endpoint for a Quotation.": {
    hi: 'यह एंडपॉइंट केवल वास्तविक इनवॉइस के लिए है - कोटेशन के लिए कैंसिल एंडपॉइंट का उपयोग करें।',
    gu: 'આ એન્ડપોઇન્ટ માત્ર સાચા ઇનવોઇસ માટે છે - ક્વોટેશન માટે કેન્સલ એન્ડપોઇન્ટનો ઉપયોગ કરો.',
  },
  'Only a completed job can be approved': { hi: 'केवल पूर्ण किए गए कार्य को ही स्वीकृत किया जा सकता है', gu: 'માત્ર પૂર્ણ થયેલ જોબને જ મંજૂર કરી શકાય છે' },
  'This refurbishment job is already marked complete': { hi: 'यह पुनर्निर्माण कार्य पहले ही पूर्ण के रूप में चिह्नित है', gu: 'આ રિફર્બિશમેન્ટ જોબ પહેલેથી જ પૂર્ણ તરીકે ચિહ્નિત છે' },
  'This inquiry has already been converted and its status can no longer be changed': {
    hi: 'यह पूछताछ पहले ही परिवर्तित की जा चुकी है और इसकी स्थिति अब बदली नहीं जा सकती',
    gu: 'આ પૂછપરછ પહેલેથી જ કન્વર્ટ થયેલ છે અને તેનું સ્ટેટસ હવે બદલી શકાતું નથી',
  },
  'This inquiry has already been converted to a buyer': { hi: 'यह पूछताछ पहले ही एक खरीदार में परिवर्तित की जा चुकी है', gu: 'આ પૂછપરછ પહેલેથી જ ખરીદનારમાં કન્વર્ટ થયેલ છે' },
  'proposedPrice is required': { hi: 'proposedPrice आवश्यक है', gu: 'proposedPrice જરૂરી છે' },
  'Invalid item selection.': { hi: 'अमान्य आइटम चयन।', gu: 'અમાન્ય આઇટમ પસંદગી.' },
  'Invalid warehouse location': { hi: 'अमान्य वेयरहाउस स्थान', gu: 'અમાન્ય વેરહાઉસ લોકેશન' },
  'No items selected.': { hi: 'कोई आइटम चयनित नहीं है।', gu: 'કોઈ આઇટમ પસંદ કરેલ નથી.' },
  'Unknown status value': { hi: 'अज्ञात स्थिति मान', gu: 'અજાણ્યું સ્ટેટસ વેલ્યુ' },
  'Choose a valid role for this account.': { hi: 'इस खाते के लिए एक मान्य भूमिका चुनें।', gu: 'આ એકાઉન્ટ માટે માન્ય ભૂમિકા પસંદ કરો.' },
  'This account has not verified its email address yet.': { hi: 'इस खाते ने अभी तक अपना ईमेल पता सत्यापित नहीं किया है।', gu: 'આ એકાઉન્ટે હજુ તેનું ઇમેલ એડ્રેસ વેરિફાઇ કરેલ નથી.' },
  'This account is not awaiting approval.': { hi: 'यह खाता स्वीकृति की प्रतीक्षा में नहीं है।', gu: 'આ એકાઉન્ટ મંજૂરીની રાહ જોઈ રહ્યું નથી.' },
  'You cannot change your own role.': { hi: 'आप अपनी स्वयं की भूमिका नहीं बदल सकते।', gu: 'તમે તમારી પોતાની ભૂમિકા બદલી શકતા નથી.' },
  'You cannot deactivate your own account': { hi: 'आप अपना स्वयं का खाता निष्क्रिय नहीं कर सकते', gu: 'તમે તમારું પોતાનું એકાઉન્ટ નિષ્ક્રિય કરી શકતા નથી' },
  'A reason is required to cancel a recovery case.': { hi: 'रिकवरी केस रद्द करने के लिए एक कारण आवश्यक है।', gu: 'રિકવરી કેસ કેન્સલ કરવા માટે કારણ જરૂરી છે.' },
  'A reason is required to write off a recovery case.': { hi: 'रिकवरी केस को राइट-ऑफ करने के लिए एक कारण आवश्यक है।', gu: 'રિકવરી કેસ રાઇટ-ઓફ કરવા માટે કારણ જરૂરી છે.' },

  // --- Phase D-5A final audit sweep: buyerAdvanceLedgerController,
  // expenseController, permissionController, reportController,
  // salesAgentController, uploadController ---
  'originInvoice is required': { hi: 'originInvoice आवश्यक है', gu: 'originInvoice જરૂરી છે' },
  'amount must be greater than 0': { hi: 'राशि 0 से अधिक होनी चाहिए', gu: 'રકમ 0 થી વધુ હોવી જોઈએ' },
  'System-generated rental charges cannot be archived manually': {
    hi: 'सिस्टम-जनित किराया शुल्क को मैन्युअल रूप से आर्काइव नहीं किया जा सकता',
    gu: 'સિસ્ટમ-જનરેટેડ ભાડા ચાર્જને મેન્યુઅલી આર્કાઇવ કરી શકાતા નથી',
  },
  'Invalid role.': { hi: 'अमान्य भूमिका।', gu: 'અમાન્ય ભૂમિકા.' },
  'modules must be an array.': { hi: 'modules एक array होना चाहिए।', gu: 'modules એક array હોવું જોઈએ.' },
  'Unsupported export format. Use format=pdf.': {
    hi: 'असमर्थित एक्सपोर्ट प्रारूप। format=pdf का उपयोग करें।',
    gu: 'અસમર્થિત એક્સપોર્ટ ફોર્મેટ. format=pdf નો ઉપયોગ કરો.',
  },
  'You are not permitted to set commission rates. Ask an Admin to grant this permission.': {
    hi: 'आपको कमीशन दरें सेट करने की अनुमति नहीं है। इस अनुमति के लिए किसी एडमिन से कहें।',
    gu: 'તમને કમિશન દર સેટ કરવાની પરવાનગી નથી. આ પરવાનગી માટે એડમિનને કહો.',
  },
  'No files were uploaded': { hi: 'कोई फ़ाइल अपलोड नहीं की गई', gu: 'કોઈ ફાઇલ અપલોડ કરેલ નથી' },
  'Unknown upload folder': { hi: 'अज्ञात अपलोड फ़ोल्डर', gu: 'અજાણ્યું અપલોડ ફોલ્ડર' },
  'Invalid file reference': { hi: 'अमान्य फ़ाइल संदर्भ', gu: 'અમાન્ય ફાઇલ સંદર્ભ' },
};

// Templated messages the generic error handler itself builds dynamically
// (field names, numbers, roles are never translated - only the surrounding
// sentence is).
const PATTERNS = [
  {
    re: /^Role '(.+)' is not permitted to perform this action$/,
    hi: (m) => `भूमिका '${m[1]}' को यह कार्य करने की अनुमति नहीं है`,
    gu: (m) => `ભૂમિકા '${m[1]}' ને આ ક્રિયા કરવાની મંજૂરી નથી`,
  },
  {
    re: /^Duplicate value for '(.+)'$/,
    hi: (m) => `'${m[1]}' के लिए डुप्लिकेट मान`,
    gu: (m) => `'${m[1]}' માટે ડુપ્લિકેટ વેલ્યુ`,
  },
  { re: /^Duplicate value$/, hi: () => 'डुप्लिकेट मान', gu: () => 'ડુપ્લિકેટ વેલ્યુ' },
  {
    re: /^Invalid value for '(.+)'$/,
    hi: (m) => `'${m[1]}' के लिए अमान्य मान`,
    gu: (m) => `'${m[1]}' માટે અમાન્ય વેલ્યુ`,
  },
  {
    re: /^File too large \(max (\d+) MB per file\)$/,
    hi: (m) => `फ़ाइल बहुत बड़ी है (प्रति फ़ाइल अधिकतम ${m[1]} MB)`,
    gu: (m) => `ફાઇલ ઘણી મોટી છે (ફાઇલ દીઠ મહત્તમ ${m[1]} MB)`,
  },
  { re: /^Too many files or unexpected file field$/, hi: () => 'बहुत अधिक फ़ाइलें या अप्रत्याशित फ़ाइल फ़ील्ड', gu: () => 'ઘણી બધી ફાઇલો અથવા અનપેક્ષિત ફાઇલ ફીલ્ડ' },

  // --- Phase D-5A continuation: templated business-rule messages. The
  // captured status/number/decision values are never translated - they are
  // system enum values or user amounts, not prose.
  {
    re: /^Commission can only be calculated once the sale is invoiced \(current status: '(.+)'\)$/,
    hi: (m) => `कमीशन की गणना केवल बिक्री का इनवॉइस बनने के बाद ही की जा सकती है (वर्तमान स्थिति: '${m[1]}')`,
    gu: (m) => `વેચાણનું ઇનવોઇસ બન્યા પછી જ કમિશનની ગણતરી કરી શકાય છે (વર્તમાન સ્ટેટસ: '${m[1]}')`,
  },
  {
    re: /^recoveryAmountDue cannot exceed the original commission amount \((.+)\)\.$/,
    hi: (m) => `recoveryAmountDue मूल कमीशन राशि (${m[1]}) से अधिक नहीं हो सकता।`,
    gu: (m) => `recoveryAmountDue મૂળ કમિશન રકમ (${m[1]}) થી વધુ ન હોઈ શકે.`,
  },
  {
    re: /^A recovery case can only be created for a Reversed commission \(current status: '(.+)'\)\.$/,
    hi: (m) => `रिकवरी केस केवल उलटे गए कमीशन के लिए बनाया जा सकता है (वर्तमान स्थिति: '${m[1]}')।`,
    gu: (m) => `રિકવરી કેસ માત્ર રિવર્સ થયેલ કમિશન માટે જ બનાવી શકાય છે (વર્તમાન સ્ટેટસ: '${m[1]}').`,
  },
  {
    re: /^Cannot record a receipt on a '(.+)' recovery case\.$/,
    hi: (m) => `'${m[1]}' रिकवरी केस पर रसीद दर्ज नहीं की जा सकती।`,
    gu: (m) => `'${m[1]}' રિકવરી કેસ પર રસીદ નોંધી શકાતી નથી.`,
  },
  {
    re: /^This receipt \((.+)\) would exceed the outstanding amount \((.+)\)\.$/,
    hi: (m) => `यह रसीद (${m[1]}) बकाया राशि (${m[2]}) से अधिक हो जाएगी।`,
    gu: (m) => `આ રસીદ (${m[1]}) બાકી રકમ (${m[2]}) થી વધી જશે.`,
  },
  {
    re: /^This recovery case is already '(.+)'\.$/,
    hi: (m) => `यह रिकवरी केस पहले से ही '${m[1]}' है।`,
    gu: (m) => `આ રિકવરી કેસ પહેલેથી જ '${m[1]}' છે.`,
  },
  {
    re: /^recoveryAmountDue cannot exceed the original owner payable amount \((.+)\)\.$/,
    hi: (m) => `recoveryAmountDue मूल मालिक देय राशि (${m[1]}) से अधिक नहीं हो सकता।`,
    gu: (m) => `recoveryAmountDue મૂળ માલિક ચુકવવાપાત્ર રકમ (${m[1]}) થી વધુ ન હોઈ શકે.`,
  },
  {
    re: /^Settlement can only be created once the sale is invoiced \(current status: '(.+)'\)$/,
    hi: (m) => `निपटान केवल बिक्री का इनवॉइस बनने के बाद ही बनाया जा सकता है (वर्तमान स्थिति: '${m[1]}')`,
    gu: (m) => `વેચાણનું ઇનવોઇસ બન્યા પછી જ સેટલમેન્ટ બનાવી શકાય છે (વર્તમાન સ્ટેટસ: '${m[1]}')`,
  },
  {
    re: /^This approval request has already been decided: '(.+)'$/,
    hi: (m) => `यह स्वीकृति अनुरोध पहले ही निर्णीत किया जा चुका है: '${m[1]}'`,
    gu: (m) => `આ મંજૂરી વિનંતી પહેલેથી જ નિર્ણય લેવાઈ ગયેલ છે: '${m[1]}'`,
  },
  {
    re: /^Item must be 'Available for Sale' to propose a sale \(current status: '(.+)'\)$/,
    hi: (m) => `बिक्री प्रस्तावित करने के लिए आइटम का 'Available for Sale' होना आवश्यक है (वर्तमान स्थिति: '${m[1]}')`,
    gu: (m) => `વેચાણ પ્રસ્તાવ કરવા માટે આઇટમ 'Available for Sale' હોવી જરૂરી છે (વર્તમાન સ્ટેટસ: '${m[1]}')`,
  },
  {
    re: /^Only a 'Submitted' proposal can be sent for approval \(current status: '(.+)'\)$/,
    hi: (m) => `केवल 'Submitted' प्रस्ताव ही स्वीकृति के लिए भेजा जा सकता है (वर्तमान स्थिति: '${m[1]}')`,
    gu: (m) => `માત્ર 'Submitted' પ્રસ્તાવ જ મંજૂરી માટે મોકલી શકાય છે (વર્તમાન સ્ટેટસ: '${m[1]}')`,
  },
  {
    re: /^Cannot cancel a proposal with status '(.+)'$/,
    hi: (m) => `'${m[1]}' स्थिति वाले प्रस्ताव को रद्द नहीं किया जा सकता`,
    gu: (m) => `'${m[1]}' સ્ટેટસ ધરાવતા પ્રસ્તાવને કેન્સલ કરી શકાતો નથી`,
  },
  {
    re: /^Item must be 'Available for Sale' to draft a sale proposal \(current status: '(.+)'\)$/,
    hi: (m) => `बिक्री प्रस्ताव का ड्राफ्ट बनाने के लिए आइटम का 'Available for Sale' होना आवश्यक है (वर्तमान स्थिति: '${m[1]}')`,
    gu: (m) => `વેચાણ પ્રસ્તાવનો ડ્રાફ્ટ બનાવવા માટે આઇટમ 'Available for Sale' હોવી જરૂરી છે (વર્તમાન સ્ટેટસ: '${m[1]}')`,
  },
  {
    re: /^Only a Draft proposal can be edited this way \(current status: '(.+)'\)$/,
    hi: (m) => `केवल Draft प्रस्ताव को ही इस तरह संपादित किया जा सकता है (वर्तमान स्थिति: '${m[1]}')`,
    gu: (m) => `માત્ર Draft પ્રસ્તાવને જ આ રીતે એડિટ કરી શકાય છે (વર્તમાન સ્ટેટસ: '${m[1]}')`,
  },
  {
    re: /^Only a Draft proposal can be submitted this way \(current status: '(.+)'\)$/,
    hi: (m) => `केवल Draft प्रस्ताव को ही इस तरह सबमिट किया जा सकता है (वर्तमान स्थिति: '${m[1]}')`,
    gu: (m) => `માત્ર Draft પ્રસ્તાવને જ આ રીતે સબમિટ કરી શકાય છે (વર્તમાન સ્ટેટસ: '${m[1]}')`,
  },
  {
    re: /^Dispatch cannot be created until the sale is approved and invoiced \(current status: '(.+)'\)$/,
    hi: (m) => `जब तक बिक्री स्वीकृत और इनवॉइस नहीं हो जाती, डिस्पैच नहीं बनाया जा सकता (वर्तमान स्थिति: '${m[1]}')`,
    gu: (m) => `વેચાણ મંજૂર અને ઇનવોઇસ ન થાય ત્યાં સુધી ડિસ્પેચ બનાવી શકાતું નથી (વર્તમાન સ્ટેટસ: '${m[1]}')`,
  },
  {
    re: /^Only a 'Pending' dispatch can be scheduled \(current status: '(.+)'\)$/,
    hi: (m) => `केवल 'Pending' डिस्पैच ही निर्धारित किया जा सकता है (वर्तमान स्थिति: '${m[1]}')`,
    gu: (m) => `માત્ર 'Pending' ડિસ્પેચ જ શેડ્યૂલ કરી શકાય છે (વર્તમાન સ્ટેટસ: '${m[1]}')`,
  },
  {
    re: /^Cannot mark dispatched from status '(.+)'$/,
    hi: (m) => `'${m[1]}' स्थिति से डिस्पैच के रूप में चिह्नित नहीं किया जा सकता`,
    gu: (m) => `'${m[1]}' સ્ટેટસમાંથી ડિસ્પેચ તરીકે ચિહ્નિત કરી શકાતું નથી`,
  },
  {
    re: /^Delivery can only be confirmed once the item has been dispatched \(current status: '(.+)'\)$/,
    hi: (m) => `डिलीवरी की पुष्टि केवल आइटम के डिस्पैच हो जाने के बाद ही की जा सकती है (वर्तमान स्थिति: '${m[1]}')`,
    gu: (m) => `આઇટમ ડિસ્પેચ થયા પછી જ ડિલિવરીની પુષ્ટિ કરી શકાય છે (વર્તમાન સ્ટેટસ: '${m[1]}')`,
  },
  {
    re: /^Only a 'Delivered' dispatch can be closed \(current status: '(.+)'\)$/,
    hi: (m) => `केवल 'Delivered' डिस्पैच ही बंद किया जा सकता है (वर्तमान स्थिति: '${m[1]}')`,
    gu: (m) => `માત્ર 'Delivered' ડિસ્પેચ જ બંધ કરી શકાય છે (વર્તમાન સ્ટેટસ: '${m[1]}')`,
  },
  {
    re: /^This quotation is already '(.+)'\.$/,
    hi: (m) => `यह कोटेशन पहले से ही '${m[1]}' है।`,
    gu: (m) => `આ ક્વોટેશન પહેલેથી જ '${m[1]}' છે.`,
  },
  {
    re: /^This invoice is already '(.+)'\.$/,
    hi: (m) => `यह इनवॉइस पहले से ही '${m[1]}' है।`,
    gu: (m) => `આ ઇનવોઇસ પહેલેથી જ '${m[1]}' છે.`,
  },
  {
    re: /^Only an 'Assigned' job can be started \(current status: '(.+)'\)$/,
    hi: (m) => `केवल 'Assigned' कार्य ही शुरू किया जा सकता है (वर्तमान स्थिति: '${m[1]}')`,
    gu: (m) => `માત્ર 'Assigned' જોબ જ શરૂ કરી શકાય છે (વર્તમાન સ્ટેટસ: '${m[1]}')`,
  },
  {
    re: /^Select at most (\d+) items for one PDF\.$/,
    hi: (m) => `एक पीडीएफ के लिए अधिकतम ${m[1]} आइटम चुनें।`,
    gu: (m) => `એક PDF માટે મહત્તમ ${m[1]} આઇટમ પસંદ કરો.`,
  },
  {
    re: /^Invalid module: (.+)$/,
    hi: (m) => `अमान्य मॉड्यूल: ${m[1]}`,
    gu: (m) => `અમાન્ય મોડ્યુલ: ${m[1]}`,
  },
  {
    re: /^'(.+)' must be a boolean for module '(.+)'\.$/,
    hi: (m) => `मॉड्यूल '${m[2]}' के लिए '${m[1]}' एक बूलियन होना चाहिए।`,
    gu: (m) => `મોડ્યુલ '${m[2]}' માટે '${m[1]}' બૂલિયન હોવું જોઈએ.`,
  },
  {
    re: /^No permission record exists for role '(.+)' - has the seed script been run\?$/,
    hi: (m) => `भूमिका '${m[1]}' के लिए कोई अनुमति रिकॉर्ड मौजूद नहीं है - क्या सीड स्क्रिप्ट चलाई गई है?`,
    gu: (m) => `ભૂમિકા '${m[1]}' માટે કોઈ પરવાનગી રેકોર્ડ અસ્તિત્વમાં નથી - શું સીડ સ્ક્રિપ્ટ ચલાવવામાં આવી છે?`,
  },
];

// message: the English text already produced by existing, unchanged logic
// (ApiError call sites, validators, Mongoose/Multer). lang: req.user's
// languagePreference, or undefined/'en' for unauthenticated requests and
// requests from a user who has not changed it - both return `message`
// completely unmodified, which is the current, existing behavior.
function translate(message, lang) {
  if (!message || !lang || lang === 'en') return message;
  const exact = EXACT[message];
  if (exact && exact[lang]) return exact[lang];
  for (const p of PATTERNS) {
    const m = message.match(p.re);
    if (m && typeof p[lang] === 'function') return p[lang](m);
  }
  return message;
}

module.exports = { translate };
