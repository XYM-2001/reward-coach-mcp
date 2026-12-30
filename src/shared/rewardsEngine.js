/**
 * Pure JavaScript credit card rewards & coaching engine (browser + Node ESM compatible).
 * Zero external dependencies and zero Node-specific APIs.
 */

export const CATEGORIES = [
  { id: 'dining', label: 'Dining' },
  { id: 'groceries', label: 'Groceries' },
  { id: 'travel', label: 'Travel' },
  { id: 'flights', label: 'Flights' },
  { id: 'hotels', label: 'Hotels' },
  { id: 'gas', label: 'Gas & EV' },
  { id: 'transit', label: 'Transit & Rideshare' },
  { id: 'streaming', label: 'Streaming' },
  { id: 'online_shopping', label: 'Online Shopping' },
  { id: 'drugstores', label: 'Drugstores' },
  { id: 'rent', label: 'Rent' },
  { id: 'other', label: 'Everything Else' },
];

const CATEGORY_IDS = new Set(CATEGORIES.map((c) => c.id));

const TRANSFERABLE_CURRENCIES = new Set([
  'Chase Ultimate Rewards',
  'Amex Membership Rewards',
  'Capital One Miles',
  'Citi ThankYou Points',
  'Bilt Points',
  'Wells Fargo Rewards',
]);

const BENCHMARK_CPP_BY_CURRENCY = {
  'Chase Ultimate Rewards': 2.0,
  'Amex Membership Rewards': 2.0,
  'Capital One Miles': 1.85,
  'Citi ThankYou Points': 1.8,
  'Bilt Points': 2.0,
  'Wells Fargo Rewards': 1.6,
};

export const CARD_CATALOG = [
  {
    catalogId: 'chase-sapphire-preferred',
    name: 'Chase Sapphire Preferred',
    issuer: 'Chase',
    network: 'Visa',
    annualFee: 95,
    rewardCurrency: 'Chase Ultimate Rewards',
    pointValueCents: 2.0,
    defaultRedemptionMode: 'transfer_partners',
    multipliers: { dining: 3, streaming: 3, travel: 2, flights: 2, hotels: 2, transit: 2, other: 1 },
    monthlyCaps: {},
    transferPartners: ['World of Hyatt', 'United MileagePlus', 'Air Canada Aeroplan', 'Air France-KLM Flying Blue', 'Southwest Rapid Rewards', 'British Airways Avios'],
    builtInCredits: [
      { title: '$50 Annual Chase Travel Hotel Credit', category: 'hotels', merchant: 'Chase Travel', rewardAmount: 50, cadence: 'annual' },
    ],
  },
  {
    catalogId: 'chase-sapphire-reserve',
    name: 'Chase Sapphire Reserve',
    issuer: 'Chase',
    network: 'Visa',
    annualFee: 550,
    rewardCurrency: 'Chase Ultimate Rewards',
    pointValueCents: 2.0,
    defaultRedemptionMode: 'transfer_partners',
    multipliers: { dining: 3, travel: 3, flights: 3, hotels: 3, transit: 3, other: 1 },
    monthlyCaps: {},
    transferPartners: ['World of Hyatt', 'United MileagePlus', 'Air Canada Aeroplan', 'Air France-KLM Flying Blue', 'Southwest Rapid Rewards', 'Virgin Atlantic'],
    builtInCredits: [
      { title: '$300 Annual Travel Credit', category: 'travel', merchant: '', rewardAmount: 300, cadence: 'annual' },
    ],
  },
  {
    catalogId: 'chase-freedom-unlimited',
    name: 'Chase Freedom Unlimited',
    issuer: 'Chase',
    network: 'Visa',
    annualFee: 0,
    rewardCurrency: 'Chase Ultimate Rewards',
    pointValueCents: 1.5,
    defaultRedemptionMode: 'manual_cashback',
    multipliers: { dining: 3, drugstores: 3, other: 1.5 },
    monthlyCaps: {},
    transferPartners: ['Pair with Sapphire/Ink for Hyatt, United, Aeroplan'],
    builtInCredits: [],
  },
  {
    catalogId: 'chase-freedom-flex',
    name: 'Chase Freedom Flex',
    issuer: 'Chase',
    network: 'Mastercard',
    annualFee: 0,
    rewardCurrency: 'Chase Ultimate Rewards',
    pointValueCents: 1.5,
    defaultRedemptionMode: 'manual_cashback',
    multipliers: { dining: 3, drugstores: 3, groceries: 5, other: 1 },
    monthlyCaps: { groceries: 500 },
    transferPartners: ['Pair with Sapphire/Ink for Hyatt, United, Aeroplan'],
    builtInCredits: [],
  },
  {
    catalogId: 'amex-gold',
    name: 'Amex Gold',
    issuer: 'American Express',
    network: 'Amex',
    annualFee: 325,
    rewardCurrency: 'Amex Membership Rewards',
    pointValueCents: 2.0,
    defaultRedemptionMode: 'transfer_partners',
    multipliers: { dining: 4, groceries: 4, flights: 3, other: 1 },
    monthlyCaps: { groceries: 2083, dining: 4166 },
    transferPartners: ['Delta SkyMiles', 'Air France-KLM Flying Blue', 'Air Canada Aeroplan', 'ANA Mileage Club', 'British Airways Avios', 'Hilton Honors'],
    builtInCredits: [
      { title: '$10 Monthly Dining Credit', category: 'dining', merchant: '', rewardAmount: 10, cadence: 'monthly' },
      { title: '$10 Monthly Uber Cash', category: 'transit', merchant: 'Uber', rewardAmount: 10, cadence: 'monthly' },
      { title: '$7 Monthly Dunkin Credit', category: 'dining', merchant: 'Dunkin', rewardAmount: 7, cadence: 'monthly' },
      { title: '$50 Semiannual Resy Credit', category: 'dining', merchant: 'Resy', rewardAmount: 50, cadence: 'semiannual' },
    ],
  },
  {
    catalogId: 'amex-platinum',
    name: 'Amex Platinum',
    issuer: 'American Express',
    network: 'Amex',
    annualFee: 695,
    rewardCurrency: 'Amex Membership Rewards',
    pointValueCents: 2.0,
    defaultRedemptionMode: 'transfer_partners',
    multipliers: { flights: 5, hotels: 5, other: 1 },
    monthlyCaps: {},
    transferPartners: ['Delta SkyMiles', 'Air France-KLM Flying Blue', 'Air Canada Aeroplan', 'ANA Mileage Club', 'British Airways Avios', 'Singapore KrisFlyer'],
    builtInCredits: [
      { title: '$20 Monthly Digital Entertainment Credit', category: 'streaming', merchant: '', rewardAmount: 20, cadence: 'monthly' },
      { title: '$15 Monthly Uber Cash', category: 'transit', merchant: 'Uber', rewardAmount: 15, cadence: 'monthly' },
      { title: '$200 Annual Airline Fee Credit', category: 'flights', merchant: '', rewardAmount: 200, cadence: 'annual' },
      { title: '$200 Annual Hotel Credit', category: 'hotels', merchant: '', rewardAmount: 200, cadence: 'annual' },
    ],
  },
  {
    catalogId: 'amex-blue-cash-preferred',
    name: 'Amex Blue Cash Preferred',
    issuer: 'American Express',
    network: 'Amex',
    annualFee: 95,
    rewardCurrency: 'Cash Back',
    pointValueCents: 1.0,
    defaultRedemptionMode: 'manual_cashback',
    multipliers: { groceries: 6, streaming: 6, transit: 3, gas: 3, other: 1 },
    monthlyCaps: { groceries: 500 },
    transferPartners: [],
    builtInCredits: [
      { title: '$10 Monthly Disney Streaming Credit', category: 'streaming', merchant: 'Disney', rewardAmount: 10, cadence: 'monthly' },
    ],
  },
  {
    catalogId: 'amex-blue-cash-everyday',
    name: 'Amex Blue Cash Everyday',
    issuer: 'American Express',
    network: 'Amex',
    annualFee: 0,
    rewardCurrency: 'Cash Back',
    pointValueCents: 1.0,
    defaultRedemptionMode: 'manual_cashback',
    multipliers: { groceries: 3, online_shopping: 3, gas: 3, other: 1 },
    monthlyCaps: { groceries: 500, online_shopping: 500, gas: 500 },
    transferPartners: [],
    builtInCredits: [
      { title: '$7 Monthly Disney Bundle Credit', category: 'streaming', merchant: 'Disney', rewardAmount: 7, cadence: 'monthly' },
    ],
  },
  {
    catalogId: 'capital-one-venture-x',
    name: 'Capital One Venture X',
    issuer: 'Capital One',
    network: 'Visa',
    annualFee: 395,
    rewardCurrency: 'Capital One Miles',
    pointValueCents: 1.85,
    defaultRedemptionMode: 'transfer_partners',
    multipliers: { flights: 5, hotels: 10, travel: 2, other: 2 },
    monthlyCaps: {},
    transferPartners: ['Air Canada Aeroplan', 'Air France-KLM Flying Blue', 'British Airways Avios', 'Turkish Miles&Smiles', 'Virgin Red', 'Wyndham Rewards'],
    builtInCredits: [
      { title: '$300 Annual Capital One Travel Credit', category: 'travel', merchant: 'Capital One Travel', rewardAmount: 300, cadence: 'annual' },
    ],
  },
  {
    catalogId: 'capital-one-savor',
    name: 'Capital One Savor',
    issuer: 'Capital One',
    network: 'Mastercard',
    annualFee: 0,
    rewardCurrency: 'Cash Back',
    pointValueCents: 1.0,
    defaultRedemptionMode: 'manual_cashback',
    multipliers: { dining: 3, groceries: 3, streaming: 3, other: 1 },
    monthlyCaps: {},
    transferPartners: ['Convert to Miles with Venture/Venture X'],
    builtInCredits: [],
  },
  {
    catalogId: 'capital-one-quicksilver',
    name: 'Capital One Quicksilver',
    issuer: 'Capital One',
    network: 'Mastercard',
    annualFee: 0,
    rewardCurrency: 'Cash Back',
    pointValueCents: 1.0,
    defaultRedemptionMode: 'manual_cashback',
    multipliers: { other: 1.5 },
    monthlyCaps: {},
    transferPartners: [],
    builtInCredits: [],
  },
  {
    catalogId: 'citi-custom-cash',
    name: 'Citi Custom Cash',
    issuer: 'Citi',
    network: 'Mastercard',
    annualFee: 0,
    rewardCurrency: 'Citi ThankYou Points',
    pointValueCents: 1.0,
    defaultRedemptionMode: 'manual_cashback',
    multipliers: { groceries: 5, dining: 1, gas: 1, transit: 1, other: 1 },
    monthlyCaps: { groceries: 500 },
    transferPartners: ['Pair with Strata Premier for Flying Blue, JetBlue, Wyndham'],
    builtInCredits: [],
  },
  {
    catalogId: 'citi-double-cash',
    name: 'Citi Double Cash',
    issuer: 'Citi',
    network: 'Mastercard',
    annualFee: 0,
    rewardCurrency: 'Cash Back',
    pointValueCents: 1.0,
    defaultRedemptionMode: 'manual_cashback',
    multipliers: { other: 2 },
    monthlyCaps: {},
    transferPartners: ['Pair with Strata Premier for Flying Blue, JetBlue, Wyndham'],
    builtInCredits: [],
  },
  {
    catalogId: 'citi-strata-premier',
    name: 'Citi Strata Premier',
    issuer: 'Citi',
    network: 'Mastercard',
    annualFee: 95,
    rewardCurrency: 'Citi ThankYou Points',
    pointValueCents: 1.8,
    defaultRedemptionMode: 'transfer_partners',
    multipliers: { dining: 3, groceries: 3, gas: 3, flights: 3, hotels: 3, travel: 3, other: 1 },
    monthlyCaps: {},
    transferPartners: ['Air France-KLM Flying Blue', 'JetBlue TrueBlue', 'Avianca LifeMiles', 'Turkish Miles&Smiles', 'Choice Privileges', 'Wyndham Rewards'],
    builtInCredits: [
      { title: '$100 Annual Hotel Benefit ($500+ stay)', category: 'hotels', merchant: '', rewardAmount: 100, cadence: 'annual' },
    ],
  },
  {
    catalogId: 'bilt-mastercard',
    name: 'Bilt Mastercard',
    issuer: 'Bilt / Wells Fargo',
    network: 'Mastercard',
    annualFee: 0,
    rewardCurrency: 'Bilt Points',
    pointValueCents: 2.0,
    defaultRedemptionMode: 'transfer_partners',
    multipliers: { rent: 1, dining: 3, travel: 2, flights: 2, hotels: 2, other: 1 },
    monthlyCaps: {},
    transferPartners: ['World of Hyatt', 'Alaska Mileage Plan', 'United MileagePlus', 'Air France-KLM Flying Blue', 'Air Canada Aeroplan', 'Virgin Atlantic'],
    builtInCredits: [],
  },
  {
    catalogId: 'wells-fargo-autograph',
    name: 'Wells Fargo Autograph',
    issuer: 'Wells Fargo',
    network: 'Visa',
    annualFee: 0,
    rewardCurrency: 'Wells Fargo Rewards',
    pointValueCents: 1.6,
    defaultRedemptionMode: 'transfer_partners',
    multipliers: { dining: 3, travel: 3, flights: 3, hotels: 3, gas: 3, transit: 3, streaming: 3, other: 1 },
    monthlyCaps: {},
    transferPartners: ['Air France-KLM Flying Blue', 'Avianca LifeMiles', 'British Airways Avios', 'Choice Privileges', 'JetBlue TrueBlue'],
    builtInCredits: [],
  },
  {
    catalogId: 'wells-fargo-active-cash',
    name: 'Wells Fargo Active Cash',
    issuer: 'Wells Fargo',
    network: 'Visa',
    annualFee: 0,
    rewardCurrency: 'Cash Back',
    pointValueCents: 1.0,
    defaultRedemptionMode: 'manual_cashback',
    multipliers: { other: 2 },
    monthlyCaps: {},
    transferPartners: [],
    builtInCredits: [],
  },
  {
    catalogId: 'discover-it-cash-back',
    name: 'Discover it Cash Back',
    issuer: 'Discover',
    network: 'Discover',
    annualFee: 0,
    rewardCurrency: 'Cash Back',
    pointValueCents: 1.0,
    defaultRedemptionMode: 'manual_cashback',
    multipliers: { groceries: 5, gas: 5, other: 1 },
    monthlyCaps: { groceries: 500, gas: 500 },
    transferPartners: [],
    builtInCredits: [],
  },
  {
    catalogId: 'apple-card',
    name: 'Apple Card',
    issuer: 'Goldman Sachs / Apple',
    network: 'Mastercard',
    annualFee: 0,
    rewardCurrency: 'Daily Cash',
    pointValueCents: 1.0,
    defaultRedemptionMode: 'manual_cashback',
    multipliers: { online_shopping: 2, drugstores: 3, gas: 2, transit: 2, dining: 2, groceries: 2, other: 1 },
    monthlyCaps: {},
    transferPartners: [],
    builtInCredits: [],
  },
  {
    catalogId: 'prime-visa',
    name: 'Prime Visa',
    issuer: 'Chase',
    network: 'Visa',
    annualFee: 0,
    rewardCurrency: 'Cash Back',
    pointValueCents: 1.0,
    defaultRedemptionMode: 'manual_cashback',
    multipliers: { online_shopping: 5, groceries: 5, dining: 2, gas: 2, transit: 2, other: 1 },
    monthlyCaps: {},
    transferPartners: [],
    builtInCredits: [],
  },
  {
    catalogId: 'costco-anywhere-visa',
    name: 'Costco Anywhere Visa',
    issuer: 'Citi',
    network: 'Visa',
    annualFee: 0,
    rewardCurrency: 'Cash Back',
    pointValueCents: 1.0,
    defaultRedemptionMode: 'manual_cashback',
    multipliers: { gas: 4, dining: 3, travel: 3, flights: 3, hotels: 3, groceries: 2, other: 1 },
    monthlyCaps: { gas: 583 },
    transferPartners: [],
    builtInCredits: [],
  },
  {
    catalogId: 'us-bank-altitude-reserve',
    name: 'U.S. Bank Altitude Reserve',
    issuer: 'U.S. Bank',
    network: 'Visa',
    annualFee: 400,
    rewardCurrency: 'Altitude Points',
    pointValueCents: 1.5,
    defaultRedemptionMode: 'travel_portal',
    multipliers: { travel: 3, flights: 3, hotels: 3, transit: 3, gas: 3, groceries: 3, other: 1 },
    monthlyCaps: {},
    transferPartners: [],
    builtInCredits: [
      { title: '$325 Annual Travel & Dining Credit', category: 'dining', merchant: '', rewardAmount: 325, cadence: 'annual' },
    ],
  },
  {
    catalogId: 'us-bank-cash-plus',
    name: 'U.S. Bank Cash+',
    issuer: 'U.S. Bank',
    network: 'Visa',
    annualFee: 0,
    rewardCurrency: 'Cash Back',
    pointValueCents: 1.0,
    defaultRedemptionMode: 'manual_cashback',
    multipliers: { streaming: 5, transit: 5, gas: 2, groceries: 2, dining: 2, other: 1 },
    monthlyCaps: { streaming: 667, transit: 667 },
    transferPartners: [],
    builtInCredits: [],
  },
  {
    catalogId: 'us-bank-smartly',
    name: 'U.S. Bank Smartly',
    issuer: 'U.S. Bank',
    network: 'Visa',
    annualFee: 0,
    rewardCurrency: 'Cash Back',
    pointValueCents: 1.0,
    defaultRedemptionMode: 'manual_cashback',
    multipliers: { other: 2 },
    monthlyCaps: {},
    transferPartners: [],
    builtInCredits: [],
  },
  {
    catalogId: 'boa-customized-cash',
    name: 'Bank of America Customized Cash',
    issuer: 'Bank of America',
    network: 'Visa',
    annualFee: 0,
    rewardCurrency: 'Cash Back',
    pointValueCents: 1.0,
    defaultRedemptionMode: 'manual_cashback',
    multipliers: { online_shopping: 3, groceries: 2, other: 1 },
    monthlyCaps: { online_shopping: 833, groceries: 833 },
    transferPartners: [],
    builtInCredits: [],
  },
  {
    catalogId: 'ink-business-preferred',
    name: 'Ink Business Preferred',
    issuer: 'Chase',
    network: 'Visa',
    annualFee: 95,
    rewardCurrency: 'Chase Ultimate Rewards',
    pointValueCents: 2.0,
    defaultRedemptionMode: 'transfer_partners',
    multipliers: { travel: 3, flights: 3, hotels: 3, transit: 3, online_shopping: 3, other: 1 },
    monthlyCaps: { travel: 12500 },
    transferPartners: ['World of Hyatt', 'United MileagePlus', 'Air Canada Aeroplan', 'Air France-KLM Flying Blue', 'Southwest Rapid Rewards'],
    builtInCredits: [],
  },
];

// Ordered carefully so specific phrases win over shorter tokens (e.g., "uber eats" before "uber", "costco gas" before "costco").
const MERCHANT_RULES = [
  // Dining & Food Delivery
  ['uber eats', 'dining'],
  ['ubereats', 'dining'],
  ['doordash', 'dining'],
  ['grubhub', 'dining'],
  ['postmates', 'dining'],
  ['instacart', 'groceries'],
  ['starbucks', 'dining'],
  ['dunkin', 'dining'],
  ['chipotle', 'dining'],
  ['sweetgreen', 'dining'],
  ['cava', 'dining'],
  ['panera', 'dining'],
  ['shake shack', 'dining'],
  ['five guys', 'dining'],
  ['in-n-out', 'dining'],
  ['chick-fil-a', 'dining'],
  ['mcdonald', 'dining'],
  ['wendy', 'dining'],
  ['taco bell', 'dining'],
  ['panda express', 'dining'],
  ['olive garden', 'dining'],
  ['cheesecake factory', 'dining'],
  ['sushi', 'dining'],
  ['ramen', 'dining'],
  ['pizza', 'dining'],
  ['domino', 'dining'],
  ['bakery', 'dining'],
  ['cafe', 'dining'],
  ['coffee', 'dining'],
  ['bistro', 'dining'],
  ['steakhouse', 'dining'],
  ['restaurant', 'dining'],
  ['bar & grill', 'dining'],
  ['brewery', 'dining'],
  ['resy', 'dining'],
  ['opentable', 'dining'],
  ['blue bottle', 'dining'],
  ['peet', 'dining'],
  ['chopt', 'dining'],
  ['noodles', 'dining'],
  ['diner', 'dining'],

  // Gas & EV (before groceries for Costco Gas / Sam's Gas)
  ['costco gas', 'gas'],
  ['sam\'s club fuel', 'gas'],
  ['shell', 'gas'],
  ['chevron', 'gas'],
  ['exxon', 'gas'],
  ['mobil', 'gas'],
  ['bp ', 'gas'],
  ['sunoco', 'gas'],
  ['valero', 'gas'],
  ['texaco', 'gas'],
  ['citgo', 'gas'],
  ['marathon', 'gas'],
  ['arco', 'gas'],
  ['wawa fuel', 'gas'],
  ['sheetz gas', 'gas'],
  ['circle k', 'gas'],
  ['76 ', 'gas'],
  ['tesla supercharger', 'gas'],
  ['electrify america', 'gas'],
  ['evgo', 'gas'],
  ['chargepoint', 'gas'],
  ['gas station', 'gas'],
  ['fuel', 'gas'],

  // Groceries (before online shopping for Amazon Fresh)
  ['amazon fresh', 'groceries'],
  ['whole foods', 'groceries'],
  ['trader joe', 'groceries'],
  ['kroger', 'groceries'],
  ['safeway', 'groceries'],
  ['albertson', 'groceries'],
  ['publix', 'groceries'],
  ['wegmans', 'groceries'],
  ['aldi', 'groceries'],
  ['lidl', 'groceries'],
  ['sprouts', 'groceries'],
  ['h-e-b', 'groceries'],
  ['heb ', 'groceries'],
  ['meijer', 'groceries'],
  ['ralphs', 'groceries'],
  ['vons', 'groceries'],
  ['giant food', 'groceries'],
  ['stop & shop', 'groceries'],
  ['h mart', 'groceries'],
  ['hmart', 'groceries'],
  ['99 ranch', 'groceries'],
  ['erewhon', 'groceries'],
  ['costco', 'groceries'],
  ['sam\'s club', 'groceries'],
  ['market', 'groceries'],
  ['grocery', 'groceries'],
  ['supermarket', 'groceries'],

  // Flights
  ['delta air', 'flights'],
  ['united air', 'flights'],
  ['american air', 'flights'],
  ['southwest', 'flights'],
  ['jetblue', 'flights'],
  ['alaska air', 'flights'],
  ['spirit air', 'flights'],
  ['frontier air', 'flights'],
  ['air canada', 'flights'],
  ['british airways', 'flights'],
  ['lufthansa', 'flights'],
  ['air france', 'flights'],
  ['klm', 'flights'],
  ['emirates', 'flights'],
  ['airline', 'flights'],
  ['airways', 'flights'],
  ['flight', 'flights'],

  // Hotels
  ['marriott', 'hotels'],
  ['hilton', 'hotels'],
  ['hyatt', 'hotels'],
  ['ihg', 'hotels'],
  ['holiday inn', 'hotels'],
  ['sheraton', 'hotels'],
  ['westin', 'hotels'],
  ['ritz-carlton', 'hotels'],
  ['four seasons', 'hotels'],
  ['wyndham', 'hotels'],
  ['choice hotels', 'hotels'],
  ['best western', 'hotels'],
  ['airbnb', 'hotels'],
  ['vrbo', 'hotels'],
  ['hotel', 'hotels'],
  ['resort', 'hotels'],

  // Travel general
  ['expedia', 'travel'],
  ['kayak', 'travel'],
  ['booking.com', 'travel'],
  ['hotels.com', 'travel'],
  ['chase travel', 'travel'],
  ['capital one travel', 'travel'],
  ['amex travel', 'travel'],
  ['hertz', 'travel'],
  ['avis', 'travel'],
  ['enterprise rent', 'travel'],
  ['national car', 'travel'],
  ['turo', 'travel'],

  // Transit & Rideshare
  ['uber', 'transit'],
  ['lyft', 'transit'],
  ['waymo', 'transit'],
  ['amtrak', 'transit'],
  ['mta ', 'transit'],
  ['metro', 'transit'],
  ['bart', 'transit'],
  ['subway', 'transit'],
  ['transit', 'transit'],
  ['parking', 'transit'],
  ['ez-pass', 'transit'],
  ['ezpass', 'transit'],
  ['fastrak', 'transit'],
  ['toll', 'transit'],
  ['clipper', 'transit'],

  // Streaming
  ['netflix', 'streaming'],
  ['spotify', 'streaming'],
  ['hulu', 'streaming'],
  ['disney+', 'streaming'],
  ['disney plus', 'streaming'],
  ['disney', 'streaming'],
  ['max.com', 'streaming'],
  ['hbo max', 'streaming'],
  ['peacock', 'streaming'],
  ['paramount+', 'streaming'],
  ['apple tv', 'streaming'],
  ['apple music', 'streaming'],
  ['youtube premium', 'streaming'],
  ['youtube tv', 'streaming'],
  ['audible', 'streaming'],
  ['siriusxm', 'streaming'],
  ['pandora', 'streaming'],
  ['tidal', 'streaming'],
  ['crunchyroll', 'streaming'],

  // Drugstores
  ['cvs', 'drugstores'],
  ['walgreens', 'drugstores'],
  ['rite aid', 'drugstores'],
  ['duane reade', 'drugstores'],
  ['pharmacy', 'drugstores'],

  // Rent
  ['bilt rent', 'rent'],
  ['apartment', 'rent'],
  ['landlord', 'rent'],
  ['property management', 'rent'],
  ['avalonbay', 'rent'],
  ['equity residential', 'rent'],
  ['greystar', 'rent'],
  ['rent', 'rent'],

  // Online Shopping
  ['amazon', 'online_shopping'],
  ['amzn', 'online_shopping'],
  ['ebay', 'online_shopping'],
  ['etsy', 'online_shopping'],
  ['shopify', 'online_shopping'],
  ['best buy', 'online_shopping'],
  ['apple.com', 'online_shopping'],
  ['apple store', 'online_shopping'],
  ['nike', 'online_shopping'],
  ['uniqlo', 'online_shopping'],
  ['sephora', 'online_shopping'],
  ['nordstrom', 'online_shopping'],
  ['wayfair', 'online_shopping'],
  ['chewy', 'online_shopping'],
  ['target.com', 'online_shopping'],
  ['walmart.com', 'online_shopping'],
  ['target', 'online_shopping'],
  ['walmart', 'online_shopping'],
];

const EXACT_WORD_RULES = new Map([
  ['bp', 'gas'],
  ['76', 'gas'],
  ['mta', 'transit'],
  ['heb', 'groceries'],
  ['max', 'streaming'],
  ['delta', 'flights'],
  ['united', 'flights'],
  ['american', 'flights'],
  ['cava', 'dining'],
  ['kfc', 'dining'],
]);

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function toNumber(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function isoDateDaysOffset(daysOffset, baseDate = new Date()) {
  const d = new Date(baseDate.getTime());
  d.setUTCDate(d.getUTCDate() + daysOffset);
  return d.toISOString().slice(0, 10);
}

function monthKey(dateStr, fallbackDate = new Date()) {
  const s = String(dateStr || '').trim();
  if (/^\d{4}-\d{2}/.test(s)) return s.slice(0, 7);
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 7);
  return fallbackDate.toISOString().slice(0, 7);
}

function normalizeCategory(cat) {
  const norm = normalizeText(cat).replace(/[\s&-]+/g, '_');
  if (CATEGORY_IDS.has(norm)) return norm;
  if (/restaurant|food|dining|bar|coffee|eat/.test(norm)) return 'dining';
  if (/grocer|supermarket|market/.test(norm)) return 'groceries';
  if (/flight|airfare|airline/.test(norm)) return 'flights';
  if (/hotel|lodging|airbnb/.test(norm)) return 'hotels';
  if (/travel|vacation|rental_car/.test(norm)) return 'travel';
  if (/gas|fuel|auto|ev_charg/.test(norm)) return 'gas';
  if (/transit|rideshare|commut|park|toll|uber|lyft/.test(norm)) return 'transit';
  if (/stream|entertain|music|digital/.test(norm)) return 'streaming';
  if (/shop|merchandise|amazon|online|retail|electronics|apparel/.test(norm)) return 'online_shopping';
  if (/drug|pharm|health/.test(norm)) return 'drugstores';
  if (/rent|housing/.test(norm)) return 'rent';
  return 'other';
}

function getCardId(card) {
  return card?.id || card?.cardId || card?.catalogId || '';
}

function lookupCatalogCard(card) {
  if (!card) return null;
  if (card.catalogId) {
    const exact = CARD_CATALOG.find((c) => c.catalogId === card.catalogId);
    if (exact) return exact;
  }
  const name = normalizeText(card.name);
  if (!name) return null;
  return CARD_CATALOG.find((c) => {
    const cn = normalizeText(c.name);
    return cn === name || name.includes(cn) || cn.includes(name);
  }) || null;
}

function isTransferableCurrency(card) {
  if (!card) return false;
  if (TRANSFERABLE_CURRENCIES.has(card.rewardCurrency)) return true;
  if (Array.isArray(card.transferPartners) && card.transferPartners.length > 0) {
    const hasDirectPartner = card.transferPartners.some((p) => !/^pair with|^convert to/i.test(String(p)));
    if (hasDirectPartner) return true;
  }
  return false;
}

function resolvePotentialCpp(card) {
  const catalog = lookupCatalogCard(card);
  if (catalog && catalog.pointValueCents > 1.0) return catalog.pointValueCents;
  if (BENCHMARK_CPP_BY_CURRENCY[card?.rewardCurrency]) {
    return BENCHMARK_CPP_BY_CURRENCY[card.rewardCurrency];
  }
  return Math.max(toNumber(card?.pointValueCents, 1.0), 1.8);
}

function resolveMultiplier(card, category) {
  const mults = card?.multipliers && typeof card.multipliers === 'object' ? card.multipliers : {};
  const baseMultiplier = toNumber(mults.other, 1);
  if (category && mults[category] != null) {
    return { catMultiplier: toNumber(mults[category], baseMultiplier), baseMultiplier, matchedKey: category };
  }
  if ((category === 'flights' || category === 'hotels') && mults.travel != null) {
    return { catMultiplier: toNumber(mults.travel, baseMultiplier), baseMultiplier, matchedKey: 'travel' };
  }
  return { catMultiplier: baseMultiplier, baseMultiplier, matchedKey: 'other' };
}

function getEffectiveCap(card, category, matchedKey) {
  const caps = card?.monthlyCaps && typeof card.monthlyCaps === 'object' ? card.monthlyCaps : {};
  if (category && caps[category] != null && toNumber(caps[category], 0) > 0) {
    return { capAmount: toNumber(caps[category], 0), capKey: category };
  }
  if (matchedKey && caps[matchedKey] != null && toNumber(caps[matchedKey], 0) > 0) {
    return { capAmount: toNumber(caps[matchedKey], 0), capKey: matchedKey };
  }
  return { capAmount: Infinity, capKey: null };
}

function computeMonthlySpendMap(transactions, targetMonth) {
  const spendMap = new Map();
  if (!Array.isArray(transactions)) return spendMap;
  for (const tx of transactions) {
    const amt = toNumber(tx?.amount, 0);
    if (amt <= 0) continue;
    if (monthKey(tx?.date) !== targetMonth) continue;
    const cid = tx.cardId || '';
    const cat = tx.category ? normalizeCategory(tx.category) : inferCategory(tx.merchant);
    const key = `${cid}::${cat}`;
    spendMap.set(key, (spendMap.get(key) || 0) + amt);
    if (cat === 'flights' || cat === 'hotels') {
      const tKey = `${cid}::travel`;
      spendMap.set(tKey, (spendMap.get(tKey) || 0) + amt);
    }
  }
  return spendMap;
}

function isOfferActive(offer, now = new Date()) {
  if (!offer) return false;
  if (offer.status && offer.status !== 'active') return false;
  if (offer.expiresAt) {
    const exp = new Date(offer.expiresAt);
    const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    if (!Number.isNaN(exp.getTime()) && exp < todayStart) return false;
  }
  return true;
}

function doesOfferMatch(offer, merchant, category) {
  const offerMerchant = normalizeText(offer?.merchant);
  const offerCategory = offer?.category ? normalizeCategory(offer.category) : '';
  const normMerchant = normalizeText(merchant);

  if (offerMerchant) {
    if (!normMerchant) return false;
    return normMerchant.includes(offerMerchant) || offerMerchant.includes(normMerchant);
  }
  if (offerCategory && offerCategory !== 'other') {
    if (offerCategory === category) return true;
    if (offerCategory === 'travel' && (category === 'flights' || category === 'hotels')) return true;
    return false;
  }
  return Boolean(offer?.title && !offerMerchant && !offerCategory);
}

function computeOfferCredit(offer, amount, cpp, remainingBudgetOverride = null) {
  const rewardType = normalizeText(offer?.rewardType || 'flat');
  const rewardAmount = toNumber(offer?.rewardAmount, 0);
  const minSpend = toNumber(offer?.minSpend, 0);
  const maxReward = toNumber(offer?.maxReward, 0);
  const usedAmount = toNumber(offer?.usedAmount, 0);

  if (amount < minSpend) return 0;

  if (offer?.kind === 'recurring_credit') {
    const available = remainingBudgetOverride != null
      ? Math.max(0, remainingBudgetOverride)
      : Math.max(0, rewardAmount - usedAmount);
    return round2(Math.min(amount, available));
  }

  // merchant_offer
  if (rewardType === 'percent_back' || rewardType === 'percent' || rewardType === 'percentage' || rewardType === 'pct') {
    const raw = amount * (rewardAmount / 100);
    const cap = maxReward > 0 ? Math.max(0, maxReward - usedAmount) : Infinity;
    const finalCap = remainingBudgetOverride != null ? Math.min(cap, Math.max(0, remainingBudgetOverride)) : cap;
    return round2(Math.min(raw, finalCap));
  }
  if (rewardType === 'bonus_points' || rewardType === 'points') {
    const pts = Math.max(0, rewardAmount - usedAmount);
    const usd = (pts * cpp) / 100;
    const cap = maxReward > 0 ? maxReward : Infinity;
    const finalCap = remainingBudgetOverride != null ? Math.min(cap, Math.max(0, remainingBudgetOverride)) : cap;
    return round2(Math.min(usd, finalCap));
  }
  if (rewardType === 'multiplier' || rewardType === 'bonus_multiplier') {
    const usd = (amount * rewardAmount * cpp) / 100;
    const cap = maxReward > 0 ? Math.max(0, maxReward - usedAmount) : Infinity;
    const finalCap = remainingBudgetOverride != null ? Math.min(cap, Math.max(0, remainingBudgetOverride)) : cap;
    return round2(Math.min(usd, finalCap));
  }

  // Default: flat dollar credit (flat, flat_credit, statement_credit, credit)
  const cap = maxReward > 0 ? Math.min(rewardAmount, maxReward) : rewardAmount;
  const available = remainingBudgetOverride != null
    ? Math.max(0, remainingBudgetOverride)
    : Math.max(0, cap - usedAmount);
  return round2(available);
}

/**
 * Infer a canonical spending category from a merchant name or description.
 */
export function inferCategory(merchant) {
  const norm = normalizeText(merchant);
  if (!norm) return 'other';

  const words = norm.split(/[^a-z0-9+']+/).filter(Boolean);
  for (const w of words) {
    if (EXACT_WORD_RULES.has(w)) {
      // Guard specific multi-word exceptions handled below
      if (w === 'delta' && norm.includes('dental')) continue;
      if (w === 'uber' && norm.includes('uber eats')) return 'dining';
      if (w === 'max' && !/\b(hbo|stream|subscription|max\.com)\b/.test(norm) && words.length > 1) continue;
      if (w === 'united' && /supermarket|grocery|healthcare|health/.test(norm)) continue;
      if (w === 'american' && !/american air/.test(norm)) continue;
      return EXACT_WORD_RULES.get(w);
    }
  }

  const padded = `${norm} `;
  for (const [needle, cat] of MERCHANT_RULES) {
    if (padded.includes(needle)) return cat;
  }
  return 'other';
}

/**
 * Rank wallet cards for a purchase considering multipliers, CPP, monthly caps, offers, credits, and welcome bonuses.
 */
export function recommendCard({
  cards = [],
  offers = [],
  transactions = [],
  merchant = '',
  category = '',
  amount = 50,
  prioritizeWelcomeBonus = false,
  now = new Date(),
  _offerBudgetMap = null,
  _spendMap = null,
} = {}) {
  const safeAmount = Math.max(0, toNumber(amount, 50));
  const explicitCat = category ? normalizeCategory(category) : '';
  const inferredCategory = explicitCat && (CATEGORY_IDS.has(explicitCat) && (explicitCat !== 'other' || !merchant))
    ? explicitCat
    : inferCategory(merchant);

  const currentMonth = now.toISOString().slice(0, 7);
  const spendMap = _spendMap || computeMonthlySpendMap(transactions, currentMonth);
  const activeOffers = Array.isArray(offers) ? offers.filter((o) => isOfferActive(o, now)) : [];

  const recommendations = (Array.isArray(cards) ? cards : []).map((card) => {
    const cardId = getCardId(card);
    const cardName = card.name || 'Unnamed Card';
    const issuer = card.issuer || '';
    const rewardCurrency = card.rewardCurrency || 'Points';
    const pointValueCents = toNumber(card.pointValueCents, 1.0);

    const { catMultiplier, baseMultiplier, matchedKey } = resolveMultiplier(card, inferredCategory);
    const { capAmount, capKey } = getEffectiveCap(card, inferredCategory, matchedKey);
    const usedCapSpend = capKey ? (spendMap.get(`${cardId}::${capKey}`) || 0) : 0;

    let cappedPortion = safeAmount;
    let overflowPortion = 0;
    const warnings = [];
    const reasons = [];

    if (Number.isFinite(capAmount) && catMultiplier > baseMultiplier) {
      const remainingCap = Math.max(0, capAmount - usedCapSpend);
      if (remainingCap <= 0) {
        cappedPortion = 0;
        overflowPortion = safeAmount;
        warnings.push(`Monthly $${capAmount.toLocaleString()} ${capKey.replace('_', ' ')} cap reached; earning ${baseMultiplier}x base rate.`);
      } else if (safeAmount > remainingCap) {
        cappedPortion = remainingCap;
        overflowPortion = safeAmount - remainingCap;
        warnings.push(`Only $${round2(remainingCap)} left under $${capAmount.toLocaleString()}/mo ${capKey.replace('_', ' ')} cap.`);
      } else if (usedCapSpend / capAmount >= 0.8) {
        warnings.push(`${Math.round((usedCapSpend / capAmount) * 100)}% of monthly ${capKey.replace('_', ' ')} cap used ($${round2(usedCapSpend)}/$${capAmount}).`);
      }
    }

    const pointsEarned = round2(cappedPortion * catMultiplier + overflowPortion * baseMultiplier);
    const effectiveMultiplier = safeAmount > 0 ? round2(pointsEarned / safeAmount) : catMultiplier;
    const baseValueUsd = round2((pointsEarned * pointValueCents) / 100);

    if (overflowPortion > 0 && cappedPortion > 0) {
      reasons.push(`${catMultiplier}x on first $${round2(cappedPortion)} then ${baseMultiplier}x (${effectiveMultiplier}x blended) at ${pointValueCents}¢/pt`);
    } else {
      reasons.push(`${effectiveMultiplier}x ${rewardCurrency} valued at ${pointValueCents}¢/pt (${round2(effectiveMultiplier * pointValueCents)}% base return)`);
    }

    if (isTransferableCurrency(card) && card.redemptionMode === 'auto_statement_credit') {
      warnings.push(`Auto-statement-credit is enabled on ${cardName}; turn it off in the issuer portal to unlock higher transfer partner value.`);
    } else if (isTransferableCurrency(card) && pointValueCents <= 1.0) {
      warnings.push(`Valuing ${rewardCurrency} at ${pointValueCents}¢/pt leaves transfer-partner upside on the table.`);
    }

    let offerCreditUsd = 0;
    const matchedOffers = [];
    for (const offer of activeOffers) {
      if ((offer.cardId || '') !== cardId) continue;
      if (!doesOfferMatch(offer, merchant, inferredCategory)) continue;

      const budgetOverride = _offerBudgetMap && offer.id != null && _offerBudgetMap.has(offer.id)
        ? _offerBudgetMap.get(offer.id)
        : null;
      const credit = computeOfferCredit(offer, safeAmount, pointValueCents, budgetOverride);
      if (credit > 0) {
        offerCreditUsd = round2(offerCreditUsd + credit);
        matchedOffers.push({
          id: offer.id || offer.title,
          kind: offer.kind || 'merchant_offer',
          title: offer.title || `${offer.merchant || offer.category} offer`,
          creditUsd: credit,
          expiresAt: offer.expiresAt || null,
        });
        reasons.push(`+$${credit.toFixed(2)} from ${offer.title || offer.kind}`);
      }
    }

    const totalValueUsd = round2(baseValueUsd + offerCreditUsd);
    const effectivePct = safeAmount > 0 ? round2((totalValueUsd / safeAmount) * 100) : round2(effectiveMultiplier * pointValueCents);

    let welcomeBonusBoostUsd = 0;
    const wb = card.welcomeBonus;
    if (prioritizeWelcomeBonus && wb?.active) {
      const target = toNumber(wb.targetSpend, 0);
      const spent = toNumber(wb.spent, 0);
      const bonusValue = toNumber(wb.bonusValueUsd, 0);
      const remaining = Math.max(0, target - spent);
      if (target > 0 && remaining > 0 && bonusValue > 0) {
        const qualifyingSpend = Math.min(safeAmount, remaining);
        welcomeBonusBoostUsd = round2((qualifyingSpend / target) * bonusValue);
        reasons.push(`Advances welcome bonus ($${round2(remaining)} remaining for $${bonusValue} bonus)`);
      }
    }

    const rankScore = round2(totalValueUsd + welcomeBonusBoostUsd);

    return {
      cardId,
      cardName,
      issuer,
      last4: card.last4 || '',
      multiplier: effectiveMultiplier,
      rewardCurrency,
      pointValueCents,
      pointsEarned,
      baseValueUsd,
      offerCreditUsd,
      totalValueUsd,
      effectivePct,
      matchedOffers,
      reasons,
      warnings,
      ...(welcomeBonusBoostUsd > 0 ? { welcomeBonusBoostUsd } : {}),
      _rankScore: rankScore,
    };
  });

  recommendations.sort((a, b) => {
    if (b._rankScore !== a._rankScore) return b._rankScore - a._rankScore;
    if (b.totalValueUsd !== a.totalValueUsd) return b.totalValueUsd - a.totalValueUsd;
    return b.effectivePct - a.effectivePct;
  });

  const cleaned = recommendations.map(({ _rankScore, ...rest }) => rest);

  return {
    inferredCategory,
    amount: safeAmount,
    recommendations: cleaned,
    best: cleaned[0] || null,
  };
}

/**
 * Audit historical transactions for missed rewards, top merchants/categories, and repeated habit leaks.
 */
export function auditTransactions({ cards = [], transactions = [], offers = [] } = {}) {
  const safeCards = Array.isArray(cards) ? cards : [];
  const safeTxs = Array.isArray(transactions) ? transactions : [];
  const safeOffers = Array.isArray(offers) ? offers : [];
  const cardById = new Map(safeCards.map((c) => [getCardId(c), c]));

  // Sort chronologically so monthly caps and one-time offer budgets accumulate honestly
  const indexed = safeTxs.map((tx, idx) => ({ tx, idx }));
  indexed.sort((a, b) => String(a.tx?.date || '').localeCompare(String(b.tx?.date || '')));

  const spendByMonth = new Map();
  const offerBudgetMap = new Map();
  for (const offer of safeOffers) {
    if (!offer?.id) continue;
    const rewardAmount = toNumber(offer.rewardAmount, 0);
    const maxReward = toNumber(offer.maxReward, 0);
    const usedAmount = toNumber(offer.usedAmount, 0);
    if (offer.kind === 'recurring_credit') {
      offerBudgetMap.set(offer.id, Math.max(0, rewardAmount - usedAmount));
    } else if (normalizeText(offer.rewardType).includes('percent') || normalizeText(offer.rewardType).includes('pct')) {
      if (maxReward > 0) offerBudgetMap.set(offer.id, Math.max(0, maxReward - usedAmount));
    } else {
      const cap = maxReward > 0 ? Math.min(rewardAmount, maxReward) : rewardAmount;
      offerBudgetMap.set(offer.id, Math.max(0, cap - usedAmount));
    }
  }

  const auditedByIndex = new Array(safeTxs.length);
  let totalSpentUsd = 0;
  let totalEarnedUsd = 0;
  let totalOptimalUsd = 0;
  let totalMissedUsd = 0;

  let minTime = Infinity;
  let maxTime = -Infinity;

  const merchantAgg = new Map();
  const categoryAgg = new Map();
  const habitAgg = new Map();

  for (const { tx, idx } of indexed) {
    const amount = Math.max(0, toNumber(tx?.amount, 0));
    const txDate = tx?.date || new Date().toISOString().slice(0, 10);
    const parsedTime = new Date(txDate).getTime();
    if (!Number.isNaN(parsedTime)) {
      minTime = Math.min(minTime, parsedTime);
      maxTime = Math.max(maxTime, parsedTime);
    }

    const category = tx?.category ? normalizeCategory(tx.category) : inferCategory(tx?.merchant);
    const merchant = tx?.merchant || 'Unknown Merchant';
    const refDate = Number.isNaN(parsedTime) ? new Date() : new Date(parsedTime);
    const txMonth = monthKey(txDate);
    let monthSpendMap = spendByMonth.get(txMonth);
    if (!monthSpendMap) {
      monthSpendMap = new Map();
      spendByMonth.set(txMonth, monthSpendMap);
    }

    const rec = recommendCard({
      cards: safeCards,
      offers: safeOffers,
      transactions: [],
      merchant,
      category,
      amount,
      now: refDate,
      _offerBudgetMap: offerBudgetMap,
      _spendMap: monthSpendMap,
    });

    const usedCard = cardById.get(tx?.cardId) || null;
    const actualEntry = usedCard
      ? rec.recommendations.find((r) => r.cardId === getCardId(usedCard))
      : null;

    const earnedValueUsd = actualEntry ? actualEntry.totalValueUsd : toNumber(tx?.earnedValueUsd, 0);
    const optimalEntry = rec.best || actualEntry || null;
    const optimalValueUsd = optimalEntry ? Math.max(optimalEntry.totalValueUsd, earnedValueUsd) : earnedValueUsd;
    const missedValueUsd = round2(Math.max(0, optimalValueUsd - earnedValueUsd));

    // Decrement consumed offer budget so one-time offers aren't double-counted
    if (optimalEntry?.matchedOffers?.length) {
      for (const mo of optimalEntry.matchedOffers) {
        if (offerBudgetMap.has(mo.id)) {
          offerBudgetMap.set(mo.id, Math.max(0, offerBudgetMap.get(mo.id) - mo.creditUsd));
        }
      }
    }

    if (amount > 0) {
      const cid = tx?.cardId || '';
      const spendKey = `${cid}::${category}`;
      monthSpendMap.set(spendKey, (monthSpendMap.get(spendKey) || 0) + amount);
      if (category === 'flights' || category === 'hotels') {
        const travelKey = `${cid}::travel`;
        monthSpendMap.set(travelKey, (monthSpendMap.get(travelKey) || 0) + amount);
      }
    }

    totalSpentUsd = round2(totalSpentUsd + amount);
    totalEarnedUsd = round2(totalEarnedUsd + earnedValueUsd);
    totalOptimalUsd = round2(totalOptimalUsd + optimalValueUsd);
    totalMissedUsd = round2(totalMissedUsd + missedValueUsd);

    const usedCardName = usedCard?.name || tx?.cardName || 'Unknown Card';
    const optimalCardId = optimalEntry?.cardId || tx?.cardId || '';
    const optimalCardName = optimalEntry?.cardName || usedCardName;

    auditedByIndex[idx] = {
      ...tx,
      merchant,
      category,
      amount,
      date: txDate,
      cardName: usedCardName,
      earnedValueUsd: round2(earnedValueUsd),
      optimalCardId,
      optimalCardName,
      optimalValueUsd: round2(optimalValueUsd),
      missedValueUsd,
      optimalMultiplier: optimalEntry?.multiplier || 0,
      actualMultiplier: actualEntry?.multiplier || 0,
    };

    if (amount > 0) {
      const mKey = normalizeText(merchant);
      const mEntry = merchantAgg.get(mKey) || {
        merchant,
        category,
        count: 0,
        spentUsd: 0,
        earnedUsd: 0,
        optimalUsd: 0,
        missedUsd: 0,
        optimalCardName,
      };
      mEntry.count += 1;
      mEntry.spentUsd = round2(mEntry.spentUsd + amount);
      mEntry.earnedUsd = round2(mEntry.earnedUsd + earnedValueUsd);
      mEntry.optimalUsd = round2(mEntry.optimalUsd + optimalValueUsd);
      mEntry.missedUsd = round2(mEntry.missedUsd + missedValueUsd);
      merchantAgg.set(mKey, mEntry);

      const cEntry = categoryAgg.get(category) || {
        category,
        count: 0,
        spentUsd: 0,
        earnedUsd: 0,
        optimalUsd: 0,
        missedUsd: 0,
      };
      cEntry.count += 1;
      cEntry.spentUsd = round2(cEntry.spentUsd + amount);
      cEntry.earnedUsd = round2(cEntry.earnedUsd + earnedValueUsd);
      cEntry.optimalUsd = round2(cEntry.optimalUsd + optimalValueUsd);
      cEntry.missedUsd = round2(cEntry.missedUsd + missedValueUsd);
      categoryAgg.set(category, cEntry);

      if (missedValueUsd >= 0.25 && optimalCardId !== (tx?.cardId || '')) {
        const hKey = `${mKey}::${tx?.cardId || 'none'}::${optimalCardId}`;
        const hEntry = habitAgg.get(hKey) || {
          merchant,
          category,
          usedCardId: tx?.cardId || '',
          usedCardName,
          optimalCardId,
          optimalCardName,
          count: 0,
          totalSpentUsd: 0,
          missedUsd: 0,
        };
        hEntry.count += 1;
        hEntry.totalSpentUsd = round2(hEntry.totalSpentUsd + amount);
        hEntry.missedUsd = round2(hEntry.missedUsd + missedValueUsd);
        habitAgg.set(hKey, hEntry);
      }
    }
  }

  const spanDays = Number.isFinite(minTime) && Number.isFinite(maxTime) && maxTime > minTime
    ? Math.max(30, Math.min(365, Math.round((maxTime - minTime) / 86400000) + 1))
    : 30;
  const annualFactor = 365 / spanDays;
  const annualizedMissedUsd = round2(totalMissedUsd * annualFactor);

  const topMerchants = [...merchantAgg.values()]
    .sort((a, b) => b.missedUsd - a.missedUsd || b.spentUsd - a.spentUsd)
    .slice(0, 10);

  const topCategories = [...categoryAgg.values()]
    .sort((a, b) => b.spentUsd - a.spentUsd || b.missedUsd - a.missedUsd);

  const habitLeaks = [...habitAgg.values()]
    .filter((h) => h.count >= 2 || h.missedUsd >= 4)
    .map((h) => ({
      ...h,
      annualizedMissedUsd: round2(h.missedUsd * annualFactor),
      tip: `Switch ${h.merchant} from ${h.usedCardName} to ${h.optimalCardName} to stop leaking ~$${round2(h.missedUsd * annualFactor)}/yr.`,
    }))
    .sort((a, b) => b.missedUsd - a.missedUsd || b.count - a.count);

  return {
    auditedTransactions: auditedByIndex,
    totalSpentUsd,
    totalEarnedUsd,
    totalOptimalUsd,
    totalMissedUsd,
    annualizedMissedUsd,
    topMerchants,
    topCategories,
    habitLeaks,
  };
}

/**
 * Build a prioritized, actionable coaching plan across redemption settings, habits, expiring offers, bonuses, caps, and annual fees.
 */
export function buildCoachingPlan({
  cards = [],
  transactions = [],
  offers = [],
  completedKeys = [],
  now = new Date(),
  precomputedAudit = null,
} = {}) {
  const safeCards = Array.isArray(cards) ? cards : [];
  const safeTxs = Array.isArray(transactions) ? transactions : [];
  const safeOffers = Array.isArray(offers) ? offers : [];
  const doneSet = new Set(Array.isArray(completedKeys) ? completedKeys : []);
  const items = [];

  const audit = precomputedAudit || auditTransactions({ cards: safeCards, transactions: safeTxs, offers: safeOffers });

  // Estimate transaction date span for annualizing card earn
  const txTimes = safeTxs
    .map((t) => new Date(t?.date || '').getTime())
    .filter((t) => !Number.isNaN(t));
  const spanDays = txTimes.length > 1
    ? Math.max(30, Math.min(365, Math.round((Math.max(...txTimes) - Math.min(...txTimes)) / 86400000) + 1))
    : 30;
  const annualFactor = 365 / spanDays;

  // 1. Auto-statement-credit / low-CPP detection on transferable currencies
  for (const card of safeCards) {
    if (!isTransferableCurrency(card)) continue;
    const cardId = getCardId(card);
    const mode = normalizeText(card.redemptionMode);
    const cpp = toNumber(card.pointValueCents, 1.0);
    const isSuboptimalMode = mode === 'auto_statement_credit' || mode === 'manual_cashback' || mode === 'cash_back';
    if (!isSuboptimalMode && cpp > 1.0) continue;

    const potentialCpp = resolvePotentialCpp(card);
    const realizedCpp = mode === 'auto_statement_credit' && /amex/i.test(card.issuer || card.name || '')
      ? Math.min(cpp, 0.6)
      : Math.min(cpp, 1.0);
    const gapCpp = Math.max(0, potentialCpp - realizedCpp);
    if (gapCpp <= 0) continue;

    const pointsBalance = Math.max(0, toNumber(card.pointsBalance, 0));
    const cardTxs = audit.auditedTransactions.filter((t) => t.cardId === cardId);
    const annualPointsEst = cardTxs.reduce((sum, tx) => {
      const { catMultiplier } = resolveMultiplier(card, tx.category);
      const mult = tx.actualMultiplier > 0 ? tx.actualMultiplier : catMultiplier;
      return sum + tx.amount * mult;
    }, 0) * annualFactor;

    const balanceGapUsd = round2((pointsBalance * gapCpp) / 100);
    const annualEarnGapUsd = round2((annualPointsEst * gapCpp) / 100);
    const estimatedAnnualImpactUsd = round2(balanceGapUsd + annualEarnGapUsd);

    const catalog = lookupCatalogCard(card);
    const partners = (Array.isArray(card.transferPartners) && card.transferPartners.length > 0
      ? card.transferPartners
      : catalog?.transferPartners || []).slice(0, 4);

    const ruleKey = `redemption-mode:${cardId}`;
    const isAuto = mode === 'auto_statement_credit';
    items.push({
      ruleKey,
      severity: isAuto ? 'critical' : 'high',
      category: 'redemption',
      title: isAuto
        ? `Turn off auto-statement-credit on ${card.name}`
        : `Stop cashing out ${card.name} at ${realizedCpp}¢/pt`,
      detail: `${card.rewardCurrency} is redeeming at ~${realizedCpp}¢/pt instead of ~${potentialCpp}¢/pt via transfer partners. `
        + (pointsBalance > 0 ? `Your ${pointsBalance.toLocaleString()} pt balance loses ~$${balanceGapUsd.toFixed(0)}` : 'Every future point loses value')
        + (annualEarnGapUsd > 0 ? ` plus ~$${annualEarnGapUsd.toFixed(0)}/yr on ongoing spend.` : '.'),
      actionSteps: [
        `Open your ${card.issuer || 'card issuer'} portal rewards settings and ${isAuto ? 'disable auto-redeem / auto statement credits immediately' : 'stop redeeming for cashback or statement credits'}.`,
        `Switch redemption mode in RewardCoach to "Transfer Partners" and update point value toward ${potentialCpp}¢/pt.`,
        partners.length
          ? `Top high-value transfer partners: ${partners.join(', ')}.`
          : `Transfer ${card.rewardCurrency} to airline or hotel partners for 1.6¢–2.2¢/pt.`,
      ],
      estimatedAnnualImpactUsd,
      cardId,
    });
  }

  // 2. Habit leaks from real transactions
  for (const leak of audit.habitLeaks) {
    const slug = normalizeText(leak.merchant || leak.category).replace(/[^a-z0-9]+/g, '-');
    const ruleKey = `habit-leak:${slug}:${leak.usedCardId}`;
    items.push({
      ruleKey,
      severity: leak.annualizedMissedUsd >= 100 ? 'high' : 'medium',
      category: 'habits',
      title: `Switch ${leak.merchant} from ${leak.usedCardName} to ${leak.optimalCardName}`,
      detail: `Over ${leak.count} purchase${leak.count === 1 ? '' : 's'} ($${leak.totalSpentUsd.toFixed(2)} total), you missed $${leak.missedUsd.toFixed(2)} (~$${leak.annualizedMissedUsd.toFixed(0)}/yr).`,
      actionSteps: [
        `Remove ${leak.usedCardName} as the default payment method saved at ${leak.merchant}.`,
        `Set ${leak.optimalCardName} as the default card for ${leak.category.replace('_', ' ')} purchases.`,
      ],
      estimatedAnnualImpactUsd: leak.annualizedMissedUsd,
      cardId: leak.usedCardId,
    });
  }

  // 3. Expiring merchant offers & unused recurring credits
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  for (const offer of safeOffers) {
    if (!isOfferActive(offer, now)) continue;
    const rewardAmt = toNumber(offer.rewardAmount, 0);
    const maxReward = toNumber(offer.maxReward, 0);
    const used = toNumber(offer.usedAmount, 0);
    const isPct = normalizeText(offer.rewardType).includes('percent') || normalizeText(offer.rewardType).includes('pct');
    const remainingValue = isPct
      ? Math.max(0, (maxReward || rewardAmt) - used)
      : Math.max(0, rewardAmt - used);
    if (remainingValue <= 0) continue;

    if (!offer.expiresAt) continue;
    const expDate = new Date(offer.expiresAt);
    if (Number.isNaN(expDate.getTime())) continue;
    const daysLeft = Math.ceil((expDate.getTime() - todayUtc.getTime()) / 86400000);
    if (daysLeft < 0 || daysLeft > 35) continue;

    const card = safeCards.find((c) => getCardId(c) === offer.cardId);
    const cardName = card?.name || offer.cardName || 'your card';
    const isCredit = offer.kind === 'recurring_credit';
    const annualized = isCredit && offer.cadence === 'monthly' ? remainingValue * 12 : remainingValue;

    items.push({
      ruleKey: `expiring-offer:${offer.id || normalizeText(offer.title).replace(/\s+/g, '-')}`,
      severity: daysLeft <= 14 ? 'high' : 'medium',
      category: isCredit ? 'credits' : 'offers',
      title: `Use "${offer.title}" on ${cardName} (${daysLeft}d left)`,
      detail: `$${round2(remainingValue).toFixed(2)} remaining${offer.minSpend > 0 ? ` (min spend $${offer.minSpend})` : ''} expires on ${String(offer.expiresAt).slice(0, 10)}.`,
      actionSteps: [
        offer.merchant
          ? `Make your planned ${offer.merchant} purchase using ${cardName} before ${String(offer.expiresAt).slice(0, 10)}.`
          : `Use ${cardName} for an eligible ${String(offer.category || 'qualifying').replace('_', ' ')} purchase before expiration.`,
        `Mark the ${isCredit ? 'credit' : 'offer'} as used in RewardCoach once it posts.`,
      ],
      estimatedAnnualImpactUsd: round2(annualized),
      cardId: offer.cardId || '',
    });
  }

  // 4. Welcome bonus pacing alerts
  for (const card of safeCards) {
    const wb = card.welcomeBonus;
    if (!wb?.active) continue;
    const target = toNumber(wb.targetSpend, 0);
    const spent = toNumber(wb.spent, 0);
    const remaining = Math.max(0, target - spent);
    if (target <= 0 || remaining <= 0) continue;

    const bonusValue = toNumber(wb.bonusValueUsd, 0);
    let daysLeft = null;
    if (wb.deadline) {
      const dl = new Date(wb.deadline);
      if (!Number.isNaN(dl.getTime())) {
        daysLeft = Math.ceil((dl.getTime() - todayUtc.getTime()) / 86400000);
      }
    }
    const dailyPace = daysLeft != null && daysLeft > 0 ? round2(remaining / daysLeft) : null;
    const cardId = getCardId(card);

    items.push({
      ruleKey: `welcome-bonus:${cardId}`,
      severity: daysLeft != null && daysLeft <= 30 ? 'high' : 'medium',
      category: 'welcome_bonus',
      title: `Pace ${card.name} welcome bonus ($${round2(remaining)} left)`,
      detail: `You've spent $${round2(spent)} of $${round2(target)} toward a ~$${round2(bonusValue)} welcome bonus`
        + (daysLeft != null ? ` with ${Math.max(0, daysLeft)} days left (~$${dailyPace}/day needed).` : '.'),
      actionSteps: [
        `Toggle "Bonus focus" in Quick Ask & Coach for non-bonus-category bills until $${round2(remaining)} is met.`,
        daysLeft != null && daysLeft <= 30
          ? `Route upcoming recurring bills (utilities, insurance, groceries) onto ${card.name} to hit the deadline.`
          : `Track monthly spend pacing so you don't rush purchases near the deadline.`,
      ],
      estimatedAnnualImpactUsd: round2(bonusValue),
      cardId,
    });
  }

  // 5. Monthly cap utilization (>= 80%)
  const currentMonth = now.toISOString().slice(0, 7);
  const spendMap = computeMonthlySpendMap(safeTxs, currentMonth);
  for (const card of safeCards) {
    const cardId = getCardId(card);
    const caps = card.monthlyCaps && typeof card.monthlyCaps === 'object' ? card.monthlyCaps : {};
    for (const [cat, rawCap] of Object.entries(caps)) {
      const cap = toNumber(rawCap, 0);
      if (cap <= 0) continue;
      const spent = spendMap.get(`${cardId}::${cat}`) || 0;
      const ratio = spent / cap;
      if (ratio < 0.8) continue;

      const { catMultiplier, baseMultiplier } = resolveMultiplier(card, cat);
      const fallbackRec = recommendCard({
        cards: safeCards.filter((c) => getCardId(c) !== cardId),
        offers: safeOffers,
        transactions: safeTxs,
        category: cat,
        amount: 100,
        now,
      });
      const fallback = fallbackRec.best;
      const overflowPenaltyUsd = round2((cap * 0.2 * Math.max(0, catMultiplier - baseMultiplier) * toNumber(card.pointValueCents, 1.0)) / 100 * 12);

      items.push({
        ruleKey: `cap-utilization:${cardId}:${cat}`,
        severity: ratio >= 1.0 ? 'high' : 'medium',
        category: 'caps',
        title: `${card.name} ${cat.replace('_', ' ')} cap at ${Math.round(ratio * 100)}%`,
        detail: `You've spent $${round2(spent)} of $${cap}/mo this month. Spend beyond $${cap} drops from ${catMultiplier}x to ${baseMultiplier}x.`,
        actionSteps: [
          fallback
            ? `Switch remaining ${cat.replace('_', ' ')} spend this month to ${fallback.cardName} (${fallback.effectivePct}% return).`
            : `Switch overflow ${cat.replace('_', ' ')} spend to your highest flat-rate catch-all card.`,
          `Resume using ${card.name} for ${cat.replace('_', ' ')} on the 1st of next month when the cap resets.`,
        ],
        estimatedAnnualImpactUsd: Math.max(overflowPenaltyUsd, 15),
        cardId,
      });
    }
  }

  // 6. Annual fee ROI audit
  for (const card of safeCards) {
    const fee = toNumber(card.annualFee, 0);
    if (fee <= 0) continue;
    const cardId = getCardId(card);

    const cardEarned = audit.auditedTransactions
      .filter((t) => t.cardId === cardId)
      .reduce((sum, t) => sum + t.earnedValueUsd, 0);
    const annualizedRewards = cardEarned * annualFactor;

    const annualCredits = safeOffers
      .filter((o) => o.cardId === cardId && o.kind === 'recurring_credit' && isOfferActive(o, now))
      .reduce((sum, o) => {
        const amt = toNumber(o.rewardAmount, 0);
        const mult = o.cadence === 'monthly' ? 12 : o.cadence === 'quarterly' ? 4 : o.cadence === 'semiannual' ? 2 : 1;
        return sum + amt * mult;
      }, 0);

    const estTotalValue = round2(annualizedRewards + annualCredits);
    // Only flag negative ROI if user has meaningful transaction data or credits clearly fall short
    if (safeTxs.length > 0 && estTotalValue < fee) {
      const gap = round2(fee - estTotalValue);
      items.push({
        ruleKey: `annual-fee-roi:${cardId}`,
        severity: gap >= 150 ? 'high' : 'low',
        category: 'annual_fee',
        title: `Review ${card.name} $${fee} annual fee ROI`,
        detail: `Estimated annual value from rewards (~$${round2(annualizedRewards)}) + active credits (~$${round2(annualCredits)}) is ~$${estTotalValue}, trailing the $${fee} fee by ~$${gap}.`,
        actionSteps: [
          `Audit unused built-in credits on ${card.name} and add them to your Offers & Credits tracker.`,
          `Before your next renewal date, call ${card.issuer || 'the issuer'} for a retention offer or consider downgrading to a no-fee card.`,
        ],
        estimatedAnnualImpactUsd: gap,
        cardId,
      });
    }
  }

  const severityOrder = { critical: 0, high: 1, medium: 2, low: 3 };
  return items
    .filter((item) => !doneSet.has(item.ruleKey))
    .sort((a, b) => {
      const sd = (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9);
      if (sd !== 0) return sd;
      return b.estimatedAnnualImpactUsd - a.estimatedAnnualImpactUsd;
    });
}

function extractAmountFromQuestion(q) {
  const dollarMatch = q.match(/\$\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/);
  if (dollarMatch) return parseFloat(dollarMatch[1].replace(/,/g, ''));
  const spendMatch = q.match(/\b(?:spend(?:ing)?|buy(?:ing)?|pay(?:ing)?|bill(?:ed)?|cost(?:s|ing)?|for)\s+(\d+(?:\.\d{1,2})?)\b/i);
  if (spendMatch) return parseFloat(spendMatch[1]);
  return 50;
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function titleCaseMerchant(str) {
  return str.replace(/\b([a-z])/g, (_, ch) => ch.toUpperCase());
}

function extractMerchantFromQuestion(q) {
  const norm = normalizeText(q);
  // 1. Check known merchant rules first using regex match on original text so punctuation offsets never corrupt slices
  for (const [needle] of MERCHANT_RULES) {
    const clean = needle.trim();
    if (clean.length >= 3 && norm.includes(clean)) {
      const words = clean.split(/\s+/).map(escapeRegex);
      const pattern = new RegExp(words.join("[\\s'’.-]+"), 'i');
      const match = q.match(pattern);
      if (match) {
        return match[0].trim();
      }
      return titleCaseMerchant(clean);
    }
  }
  // 2. Fallback regex "at <merchant>"
  const atMatch = q.match(/\bat\s+([A-Za-z0-9&'. -]{2,35}?)(?:\s+(?:spend|spending|for|buying|paying|with|\$|\d)|\?|$)/i);
  if (atMatch) return atMatch[1].trim();
  return '';
}

function inferCategoryFromQuestion(q) {
  const viaMerchant = inferCategory(q);
  if (viaMerchant !== 'other') return viaMerchant;
  if (/\b(dinner|lunch|breakfast|brunch|restaurant|dining|takeout|cafe|coffee|bistro|bar|pizza|sushi|burger|tacos?|eat(?:ing)? out)\b/i.test(q)) {
    return 'dining';
  }
  if (/\b(grocer(?:y|ies)|supermarket|food shop(?:ping)?)\b/i.test(q)) {
    return 'groceries';
  }
  if (/\b(flights?|airfare|airlines?|plane tickets?)\b/i.test(q)) {
    return 'flights';
  }
  if (/\b(hotels?|lodging|resorts?|airbnb)\b/i.test(q)) {
    return 'hotels';
  }
  if (/\b(travel|vacation|rental cars?)\b/i.test(q)) {
    return 'travel';
  }
  if (/\b(gas|fuel|ev charg(?:ing|er))\b/i.test(q)) {
    return 'gas';
  }
  if (/\b(transit|rideshare|subway|train|commut(?:e|ing)|parking|tolls?)\b/i.test(q)) {
    return 'transit';
  }
  if (/\b(streaming|subscriptions?)\b/i.test(q)) {
    return 'streaming';
  }
  if (/\b(drugstores?|pharmacy|prescriptions?)\b/i.test(q)) {
    return 'drugstores';
  }
  if (/\b(rent|apartment lease)\b/i.test(q)) {
    return 'rent';
  }
  if (/\b(online shopping|electronics|apparel|clothes)\b/i.test(q)) {
    return 'online_shopping';
  }
  return 'other';
}

/**
 * Zero-token deterministic Q&A router answering quick wallet, credit, redemption, and audit questions.
 */
export function answerQuickQuestion({
  question = '',
  cards = [],
  transactions = [],
  offers = [],
  precomputedAudit = null,
  precomputedPlan = null,
} = {}) {
  const q = String(question || '').trim();
  const plan = precomputedPlan || buildCoachingPlan({ cards, transactions, offers, precomputedAudit });
  const coachingHighlights = plan.slice(0, 3);

  const isRedemptionAuditQuery = /auto[- ]?(redeem|statement|credit)|statement credit|losing (?:money|value)|transfer partner|cpp/i.test(q);
  const isCashBackQuery = /\bcash\s*back\b|\bpoint value\b/i.test(q);
  const isExplicitCardPick = /\b(which card|what card|best card|should i use|swipe|pay(?:ing)? (?:at|for)|spend(?:ing)?\s+\$?\d)/i.test(q);

  if (isRedemptionAuditQuery || (isCashBackQuery && !isExplicitCardPick)) {
    const redemptionItems = plan.filter((i) => i.category === 'redemption');
    const answer = redemptionItems.length
      ? `I found ${redemptionItems.length} redemption optimization${redemptionItems.length === 1 ? '' : 's'}: ${redemptionItems.map((i) => `${i.title} (~$${i.estimatedAnnualImpactUsd.toFixed(0)} impact)`).join('; ')}. ${redemptionItems[0].detail}`
      : 'None of your transferable-currency cards are currently flagged for auto-statement-credit or low-CPP cash-out. Keep redeeming through airline/hotel transfer partners to preserve upside.';
    return {
      intent: 'redemption_audit',
      answer,
      recommendation: null,
      coachingHighlights: redemptionItems.length ? redemptionItems.slice(0, 3) : coachingHighlights,
    };
  }

  if (!isExplicitCardPick && /credit|offer|expir|perk|coupon|unused/i.test(q)) {
    const offerItems = plan.filter((i) => i.category === 'offers' || i.category === 'credits');
    const answer = offerItems.length
      ? `You have ${offerItems.length} expiring offer${offerItems.length === 1 ? '' : 's'}/credit${offerItems.length === 1 ? '' : 's'} to use soon: ${offerItems.slice(0, 3).map((i) => `${i.title} (${i.detail})`).join(' ')}`
      : 'No active unused credits or merchant offers are expiring in the next 35 days.';
    return {
      intent: 'credits_offers',
      answer,
      recommendation: null,
      coachingHighlights: offerItems.length ? offerItems.slice(0, 3) : coachingHighlights,
    };
  }

  if (!isExplicitCardPick && /audit|missed|habit|leak|summary|spend(ing)? report|how am i doing|annual fee|coach|plan/i.test(q)) {
    const audit = precomputedAudit || auditTransactions({ cards, transactions, offers });
    const topLeak = audit.habitLeaks[0];
    const answer = `Across $${audit.totalSpentUsd.toFixed(2)} of tracked spend, you earned $${audit.totalEarnedUsd.toFixed(2)} vs $${audit.totalOptimalUsd.toFixed(2)} optimal ($${audit.totalMissedUsd.toFixed(2)} missed, ~$${audit.annualizedMissedUsd.toFixed(0)}/yr annualized).`
      + (topLeak ? ` Top leak: ${topLeak.tip}` : ' Your card selection habits look solid.');
    return {
      intent: 'behavior_audit',
      answer,
      recommendation: null,
      coachingHighlights,
    };
  }

  // Default: card recommendation query
  const amount = extractAmountFromQuestion(q);
  const merchant = extractMerchantFromQuestion(q);
  const inferredFromQ = !merchant ? inferCategoryFromQuestion(q) : 'other';
  const category = !merchant && inferredFromQ !== 'other' ? inferredFromQ : undefined;
  const prioritizeWelcomeBonus = /welcome|bonus|sub|minimum spend/i.test(q);
  const rec = recommendCard({ cards, offers, transactions, merchant, category, amount, prioritizeWelcomeBonus });
  const best = rec.best;

  const answer = best
    ? `Use **${best.cardName}**${merchant ? ` at ${merchant}` : ''} for $${amount.toFixed(2)} (${rec.inferredCategory.replace('_', ' ')}): earns **${best.effectivePct}%** (~$${best.totalValueUsd.toFixed(2)} total value${best.offerCreditUsd > 0 ? `, incl. $${best.offerCreditUsd.toFixed(2)} offer/credit` : ''}). ${best.reasons[0] || ''}`
      + (best.warnings.length ? ` Note: ${best.warnings[0]}` : '')
    : 'Add at least one card to your wallet to get personalized card recommendations.';

  return {
    intent: 'recommend',
    answer,
    recommendation: rec,
    coachingHighlights,
  };
}

/**
 * Parse RFC-4180 CSV rows safely supporting quoted commas and escaped double quotes.
 */
function parseCsvRows(text) {
  const cleaned = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r') {
      if (cleaned[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

function normalizeCsvDate(raw) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (slash) {
    const mm = slash[1].padStart(2, '0');
    const dd = slash[2].padStart(2, '0');
    const yyyy = slash[3].length === 2 ? `20${slash[3]}` : slash[3];
    return `${yyyy}-${mm}-${dd}`;
  }
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function parseMoney(raw) {
  const s = String(raw || '').trim().replace(/[$,\s]/g, '');
  if (!s) return NaN;
  if (/^\((.+)\)$/.test(s)) return -parseFloat(s.slice(1, -1));
  return parseFloat(s);
}

function stableHash(input) {
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 = ((h2 << 5) + h2) ^ code;
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function isBillPayment(merchant, typeVal = '') {
  const m = normalizeText(merchant);
  const t = normalizeText(typeVal);
  if (/\b(payment|autopay|ach|return|refund|credit)\b/.test(t) && !/sale|purchase|debit/.test(t)) {
    return true;
  }
  return /payment\s*[-–]?\s*thank\s*you|automatic\s+payment|autopay|online\s+payment|mobile\s+payment|payment\s+received|credit\s+card\s+payment|bill\s+pay|ach\s+payment|epayment/.test(m);
}

/**
 * Parse Chase, Amex, Capital One, Citi, Discover, Apple Card, and generic bank CSV exports.
 * Normalizes charge amounts to positive numbers and skips credit card bill payments.
 */
export function parseBankCsv(csvText) {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => normalizeText(h));
  const findCol = (...patterns) => {
    for (const p of patterns) {
      const idx = headers.findIndex((h) => p.test(h));
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const dateCol = findCol(/^transaction\s*date$/, /^trans\.?\s*date$/, /^date$/, /post.*date/);
  const descCol = findCol(/^merchant$/, /^description$/, /^name$/, /^payee$/);
  const fallbackDescCol = findCol(/^description$/);
  const catCol = findCol(/^category$/);
  const typeCol = findCol(/^type$/, /^status$/);
  const amountCol = findCol(/^amount(\s*\(usd\))?$/);
  const debitCol = findCol(/^debit$/, /^charge/);
  const creditCol = findCol(/^credit$/);

  if (dateCol < 0 || (descCol < 0 && fallbackDescCol < 0) || (amountCol < 0 && debitCol < 0)) {
    return [];
  }

  const body = rows.slice(1);

  // Detect whether single-column Amount exports represent purchases as negative values (e.g., Chase)
  let negativePurchases = false;
  if (amountCol >= 0 && debitCol < 0) {
    let posCount = 0;
    let negCount = 0;
    for (const r of body) {
      const m = r[descCol >= 0 ? descCol : fallbackDescCol] || '';
      const t = typeCol >= 0 ? (r[typeCol] || '') : '';
      if (isBillPayment(m, t)) continue;
      const val = parseMoney(r[amountCol]);
      if (!Number.isFinite(val) || val === 0) continue;
      if (val < 0) negCount += 1;
      else posCount += 1;
    }
    negativePurchases = negCount > posCount;
  }

  const seenCounts = new Map();
  const results = [];

  for (const r of body) {
    const rawDate = r[dateCol];
    const rawMerchant = (descCol >= 0 ? r[descCol] : '') || (fallbackDescCol >= 0 ? r[fallbackDescCol] : '');
    const rawCat = catCol >= 0 ? r[catCol] : '';
    const rawType = typeCol >= 0 ? r[typeCol] : '';

    if (!rawDate || !rawMerchant) continue;
    if (isBillPayment(rawMerchant, rawType)) continue;

    let amount = NaN;
    if (debitCol >= 0 && amountCol < 0) {
      const debitVal = parseMoney(r[debitCol]);
      const creditVal = creditCol >= 0 ? parseMoney(r[creditCol]) : NaN;
      if (Number.isFinite(debitVal) && debitVal !== 0) {
        amount = Math.abs(debitVal);
      } else if (Number.isFinite(creditVal) && creditVal !== 0) {
        // Payment/credit row
        continue;
      }
    } else {
      const rawVal = parseMoney(r[amountCol]);
      if (!Number.isFinite(rawVal) || rawVal === 0) continue;
      if (negativePurchases) {
        if (rawVal > 0) continue; // Payment or refund in negative-charge export
        amount = Math.abs(rawVal);
      } else {
        if (rawVal < 0) continue; // Payment or refund in positive-charge export
        amount = rawVal;
      }
    }

    if (!Number.isFinite(amount) || amount <= 0) continue;

    const date = normalizeCsvDate(rawDate);
    const merchant = rawMerchant.replace(/\s+/g, ' ').trim();
    const mappedCat = rawCat ? normalizeCategory(rawCat) : 'other';
    const category = mappedCat !== 'other' ? mappedCat : inferCategory(merchant);
    const roundedAmount = round2(amount);

    const baseKey = `csv|${date}|${roundedAmount.toFixed(2)}|${normalizeText(merchant)}`;
    const occ = (seenCounts.get(baseKey) || 0) + 1;
    seenCounts.set(baseKey, occ);
    const externalId = `csv_${stableHash(`${baseKey}|${occ}`)}`;

    results.push({ date, merchant, category, amount: roundedAmount, externalId });
  }

  return results;
}

const MONTH_MAP = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

const STATEMENT_SKIP_RE = /\b(previous\s+balance|new\s+balance|total\s+balance|statement\s+balance|minimum\s+payment|interest\s+charged|finance\s+charge|credit\s+limit|available\s+credit|cash\s+advance\s+limit|opening\s+date|closing\s+date|statement\s+date|payment\s+due|late\s+fee|annual\s+percentage|apr|subtotal|total\s+fees|total\s+interest|total\s+payments|total\s+credits|page\s+\d+\s+of|account\s+number|card\s+ending)\b/i;

const UI_CHROME_TX_RE = /^(pending|posted|processing|completed|date|transaction\s*date|trans\.?\s*date|description|merchant|category|amount|status|type|balance|actions|view\s+details|show\s+more|load\s+more|see\s+details|rewards|card|all\s+transactions|recent\s+activity|activity|debit|credit)$/i;

const OFFER_CHROME_RE = /^(add\s+to\s+card|added|added\s+to\s+card|activate|activated|view\s+details|offer\s+details|details|terms|terms\s+apply|terms\s+and\s+conditions|online|in-?store|online\s*(&|and)\s*in-?store|all\s+offers|expiring\s+soon|saved|learn\s+more|eligible\s+cards|new|featured|redeem|shop\s+now|see\s+offer|expires\s+soon|recommended|for\s+you)$/i;

function resolveShortYear(yy) {
  const s = String(yy || '').trim();
  if (s.length === 4) return s;
  if (s.length === 2) return `20${s}`;
  return String(new Date().getUTCFullYear());
}

function detectStatementYear(rawText, now = new Date()) {
  const headerSample = String(rawText || '').slice(0, 1200);
  const labeled = headerSample.match(/(?:statement|closing|billing|period|due\s+date|activity)[^0-9]{0,30}(20\d{2})\b/i);
  if (labeled) return labeled[1];
  const anyYear = headerSample.match(/\b(202[0-9]|203[0-5])\b/);
  if (anyYear) return anyYear[1];
  return String(now.getUTCFullYear());
}

function parseFlexibleDate(raw, defaultYear) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);

  const ymd = s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (ymd) return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;

  const slashFull = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (slashFull) {
    return `${resolveShortYear(slashFull[3])}-${slashFull[1].padStart(2, '0')}-${slashFull[2].padStart(2, '0')}`;
  }

  const slashShort = s.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (slashShort) {
    const mm = Number(slashShort[1]);
    const dd = Number(slashShort[2]);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${defaultYear}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }

  const monMatch = s.match(/^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:,?\s*(\d{2,4}))?$/i);
  if (monMatch) {
    const mm = MONTH_MAP[monMatch[1].toLowerCase().replace(/\.$/, '')];
    const dd = Number(monMatch[2]);
    if (mm && dd >= 1 && dd <= 31) {
      const yyyy = monMatch[3] ? resolveShortYear(monMatch[3]) : defaultYear;
      return `${yyyy}-${mm}-${String(dd).padStart(2, '0')}`;
    }
  }

  return null;
}

function finalizeParsedRows(rawRows, prefix = 'imp') {
  const seenCounts = new Map();
  const out = [];
  for (const row of rawRows) {
    const merchant = String(row.merchant || '').replace(/\s+/g, ' ').trim();
    const amount = round2(row.amount);
    if (!merchant || !Number.isFinite(amount) || amount <= 0 || amount > 1000000) continue;
    if (isBillPayment(merchant, row.type || '')) continue;
    const category = row.category && row.category !== 'other'
      ? normalizeCategory(row.category)
      : inferCategory(merchant);
    const date = row.date || new Date().toISOString().slice(0, 10);
    const baseKey = row.externalIdSeed || `${prefix}|${date}|${amount.toFixed(2)}|${normalizeText(merchant)}`;
    const occ = (seenCounts.get(baseKey) || 0) + 1;
    seenCounts.set(baseKey, occ);
    out.push({
      date,
      merchant: merchant.slice(0, 160),
      category,
      amount,
      externalId: `${prefix}_${stableHash(`${baseKey}|${occ}`)}`,
    });
  }
  return out;
}

function parseOfxTransactions(rawText, now = new Date()) {
  const text = String(rawText || '');
  if (!/<STMTTRN>/i.test(text)) return [];
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  const rows = [];
  const readTag = (block, tag) => {
    const re = new RegExp(`<${tag}>\\s*([^<\\r\\n]+)`, 'i');
    const m = block.match(re);
    return m ? m[1].trim() : '';
  };

  for (const block of blocks) {
    const trnType = readTag(block, 'TRNTYPE');
    const dtPosted = readTag(block, 'DTPOSTED');
    const trnAmt = parseMoney(readTag(block, 'TRNAMT'));
    const name = readTag(block, 'NAME');
    const memo = readTag(block, 'MEMO');
    const fitId = readTag(block, 'FITID');

    const merchant = (name || memo || '').replace(/\s+/g, ' ').trim();
    if (!merchant || !Number.isFinite(trnAmt) || trnAmt === 0) continue;
    // In OFX credit/bank exports, purchases are negative debits; positive amounts are payments/credits.
    if (trnAmt > 0) continue;
    if (/^(PAYMENT|CREDIT|DEP|DIRECTDEP)$/i.test(trnType)) continue;
    if (isBillPayment(merchant, trnType)) continue;

    const date = parseFlexibleDate(dtPosted, String(now.getUTCFullYear())) || now.toISOString().slice(0, 10);
    rows.push({
      date,
      merchant,
      category: inferCategory(merchant),
      amount: Math.abs(trnAmt),
      type: trnType,
      externalIdSeed: fitId ? `ofx_fit_${fitId}` : '',
    });
  }

  return finalizeParsedRows(rows, 'ofx');
}

function parseTabTableTransactions(rawText, defaultYear) {
  const lines = String(rawText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const tabLines = lines.filter((l) => l.includes('\t'));
  if (tabLines.length < 2) return [];

  const parsedCandidates = [];
  let posCount = 0;
  let negCount = 0;

  for (const line of tabLines) {
    const cols = line.split('\t').map((c) => c.trim()).filter((c) => c !== '');
    if (cols.length < 2) continue;
    if (STATEMENT_SKIP_RE.test(line)) continue;

    let date = null;
    let amountRaw = null;
    let merchant = '';
    let category = 'other';

    for (const col of cols) {
      if (!date) {
        const d = parseFlexibleDate(col, defaultYear);
        if (d) {
          date = d;
          continue;
        }
      }
      if (/^[+-]?\(?\$?\s*\d{1,3}(?:,\d{3})*(?:\.\d{2})\)?$/.test(col) || /^[+-]?\$\d+(?:\.\d{1,2})?$/.test(col)) {
        const m = parseMoney(col);
        if (Number.isFinite(m) && m !== 0 && amountRaw === null) {
          amountRaw = m;
          continue;
        }
      }
      if (UI_CHROME_TX_RE.test(col)) continue;
      if (CATEGORY_IDS.has(normalizeCategory(col)) && col.length <= 24 && merchant) {
        category = normalizeCategory(col);
        continue;
      }
      if (!merchant && /[a-zA-Z]{2,}/.test(col)) {
        merchant = col;
      }
    }

    if (!date || !merchant || amountRaw === null) continue;
    if (isBillPayment(merchant)) continue;
    if (amountRaw < 0) negCount += 1;
    else posCount += 1;
    parsedCandidates.push({ date, merchant, category, amountRaw });
  }

  if (parsedCandidates.length === 0) return [];
  const negativePurchases = negCount > posCount;
  const rows = [];
  for (const c of parsedCandidates) {
    if (negativePurchases) {
      if (c.amountRaw > 0) continue;
      rows.push({ date: c.date, merchant: c.merchant, category: c.category, amount: Math.abs(c.amountRaw) });
    } else {
      if (c.amountRaw < 0) continue;
      rows.push({ date: c.date, merchant: c.merchant, category: c.category, amount: c.amountRaw });
    }
  }
  return finalizeParsedRows(rows, 'tbl');
}

function parseStatementAndWebPaste(rawText, now = new Date()) {
  const defaultYear = detectStatementYear(rawText, now);
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  // Pass A: Single-line statement entries (e.g., "12/28/2026 TRADER JOE'S #142 $84.12" or "Dec 28 Uber Trip 24.50")
  const singleLineCandidates = [];
  let posCount = 0;
  let negCount = 0;

  const dateLeadRe = /^(?:(\d{4}-\d{2}-\d{2})|(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)|((?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,?\s*\d{2,4})?))\s+/i;
  const trailingAmtRe = /\s+([+-]?\(?\$?\s*\d{1,3}(?:,\d{3})*\.\d{2}\)?(?:\s*CR)?|[+-]?\$\d+(?:,\d{3})*(?:\.\d{1,2})?(?:\s*CR)?)$/i;

  for (const line of lines) {
    if (STATEMENT_SKIP_RE.test(line)) continue;
    const dm = line.match(dateLeadRe);
    if (!dm) continue;
    const rawDate = dm[1] || dm[2] || dm[3];
    const date = parseFlexibleDate(rawDate, defaultYear);
    if (!date) continue;

    let rest = line.slice(dm[0].length).trim();
    // Strip optional second posting date (common on Chase/Citi PDF statements: "12/28 12/29 MERCHANT 45.00")
    const secondDate = rest.match(dateLeadRe);
    if (secondDate) rest = rest.slice(secondDate[0].length).trim();

    const am = rest.match(trailingAmtRe);
    if (!am) continue;
    const rawAmtStr = am[1].trim();
    if (/\bCR$/i.test(rawAmtStr)) continue; // Credit / payment indicator on statements

    const merchant = rest.slice(0, am.index).replace(/\s*[-|•]\s*$/, '').trim();
    if (!merchant || !/[a-zA-Z]{2,}/.test(merchant) || isBillPayment(merchant)) continue;
    if (/\b(refund|return|credit\s+applied|statement\s+credit|reward\s+credit)\b/i.test(merchant)) continue;

    const val = parseMoney(rawAmtStr);
    if (!Number.isFinite(val) || val === 0) continue;
    if (val < 0) negCount += 1;
    else posCount += 1;
    singleLineCandidates.push({ date, merchant, rawAmt: val });
  }

  if (singleLineCandidates.length >= 1) {
    const negativePurchases = negCount > posCount;
    const rows = singleLineCandidates
      .filter((c) => (negativePurchases ? c.rawAmt < 0 : c.rawAmt > 0))
      .map((c) => ({
        date: c.date,
        merchant: c.merchant,
        category: inferCategory(c.merchant),
        amount: Math.abs(c.rawAmt),
      }));
    if (rows.length > 0) return finalizeParsedRows(rows, 'stmt');
  }

  // Pass B: Multi-line webpage copy-paste (Chase/Amex/Capital One activity cards)
  const dateOnlyRe = /^(?:(\d{4}-\d{2}-\d{2})|(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)|((?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,?\s*\d{2,4})?))$/i;
  const amtOnlyRe = /^([+-]?\s*\$?\s*\d{1,3}(?:,\d{3})*\.\d{2}|[+-]\s*\$\d+(?:,\d{3})*(?:\.\d{1,2})?|\$\d+(?:,\d{3})*(?:\.\d{1,2})?)$/;

  const multiCandidates = [];
  let currentDate = null;
  let merchantLines = [];
  let mPos = 0;
  let mNeg = 0;

  for (const line of lines) {
    if (STATEMENT_SKIP_RE.test(line)) {
      merchantLines = [];
      continue;
    }
    const dm = line.match(dateOnlyRe);
    if (dm) {
      currentDate = parseFlexibleDate(dm[1] || dm[2] || dm[3], defaultYear);
      merchantLines = [];
      continue;
    }
    if (UI_CHROME_TX_RE.test(line)) continue;

    const am = line.match(amtOnlyRe);
    if (am && currentDate && merchantLines.length > 0) {
      const cleanedAmt = am[1].replace(/\s+/g, '');
      const isExplicitCredit = /^\+/.test(cleanedAmt);
      const val = parseMoney(cleanedAmt);
      const merchant = merchantLines[0].trim();
      merchantLines = [];
      if (!Number.isFinite(val) || val === 0 || isExplicitCredit) continue;
      if (!/[a-zA-Z]{2,}/.test(merchant) || isBillPayment(merchant)) continue;
      if (/\b(refund|statement\s+credit|autopay)\b/i.test(merchant)) continue;
      if (val < 0) mNeg += 1;
      else mPos += 1;
      multiCandidates.push({ date: currentDate, merchant, rawAmt: val });
      continue;
    }

    if (currentDate && /[a-zA-Z]{2,}/.test(line) && line.length <= 120) {
      merchantLines.push(line);
      if (merchantLines.length > 3) merchantLines = merchantLines.slice(-2);
    }
  }

  if (multiCandidates.length > 0) {
    const negativePurchases = mNeg > mPos;
    const rows = multiCandidates
      .filter((c) => (negativePurchases ? c.rawAmt < 0 : c.rawAmt > 0))
      .map((c) => ({
        date: c.date,
        merchant: c.merchant,
        category: inferCategory(c.merchant),
        amount: Math.abs(c.rawAmt),
      }));
    return finalizeParsedRows(rows, 'paste');
  }

  return [];
}

function parseQuickTransactionList(rawText, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const chunks = String(rawText || '')
    .split(/\r?\n|;\s*|,\s+(?=[A-Za-z])/)
    .map((c) => c.trim())
    .filter(Boolean);

  const rows = [];
  for (const chunk of chunks) {
    if (STATEMENT_SKIP_RE.test(chunk) || UI_CHROME_TX_RE.test(chunk)) continue;
    const m = chunk.match(/^(.+?)\s+(?:[-:]\s*)?\$?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)$/);
    if (!m) continue;
    const merchant = m[1].replace(/[-–:|,]+$/, '').trim();
    const amount = parseMoney(m[2]);
    if (!merchant || merchant.length > 120 || !/[a-zA-Z]{2,}/.test(merchant)) continue;
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) continue;
    if (isBillPayment(merchant)) continue;
    rows.push({
      date: today,
      merchant,
      category: inferCategory(merchant),
      amount,
    });
  }
  return finalizeParsedRows(rows, 'quick');
}

/**
 * Auto-detect and parse purchases from OFX/QFX, CSV, tab-separated tables,
 * PDF/statement lines, multi-line bank webpage paste, or quick plain-text lines.
 * Returns { format, rows }.
 */
export function parseSmartTransactions(rawText, { now = new Date() } = {}) {
  const text = String(rawText || '').trim();
  if (!text) return { format: 'empty', rows: [] };

  const ofxRows = parseOfxTransactions(text, now);
  if (ofxRows.length > 0) return { format: 'ofx', rows: ofxRows };

  const csvRows = parseBankCsv(text);
  if (csvRows.length > 0) return { format: 'csv', rows: csvRows };

  const defaultYear = detectStatementYear(text, now);
  const tableRows = parseTabTableTransactions(text, defaultYear);
  if (tableRows.length > 0) return { format: 'table', rows: tableRows };

  const stmtRows = parseStatementAndWebPaste(text, now);
  if (stmtRows.length > 0) return { format: 'statement', rows: stmtRows };

  const quickRows = parseQuickTransactionList(text, now);
  if (quickRows.length > 0) return { format: 'quick', rows: quickRows };

  return { format: 'unknown', rows: [] };
}

function parseOfferExpiry(text, now = new Date()) {
  const s = String(text || '');
  const rel = s.match(/(\d+)\s+days?\s+(?:left|remaining)/i);
  if (rel) {
    const days = Math.min(3650, Math.max(0, Number(rel[1]) || 0));
    return isoDateDaysOffset(days, now);
  }
  const abs = s.match(/(?:exp(?:ires?)?|valid\s+(?:through|thru|until)|ends?)[:\s]+((?:\d{4}-\d{2}-\d{2})|(?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)|(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,?\s*\d{2,4})?))/i);
  if (abs) {
    return parseFlexibleDate(abs[1], String(now.getUTCFullYear())) || '';
  }
  return '';
}

function extractOfferFromText(merchantHint, detailText, now) {
  const combined = String(detailText || '').trim();
  if (!combined) return null;

  const pctMatch = combined.match(/(\d+(?:\.\d+)?)\s*%\s*(?:cash\s*)?(?:back|off)/i);
  const ptsMatch = combined.match(/(?:get|earn|\+)\s*([\d,]+)\s*(?:bonus\s*)?(?:membership\s+rewards\s+|ultimate\s+rewards\s+)?(?:points|pts|miles)\b/i);
  const spendBackMatch = combined.match(/spend\s+\$?([\d,]+(?:\.\d{1,2})?)[^$]{0,45}?(?:get|earn|back)\s+\$?([\d,]+(?:\.\d{1,2})?)/i);
  const backOnMatch = combined.match(/\$?([\d,]+(?:\.\d{1,2})?)\s*(?:cash\s*)?(?:back|off|statement\s+credit)\s+(?:on|when\s+you\s+spend|with)\s+\$?([\d,]+(?:\.\d{1,2})?)/i);
  const flatMatch = combined.match(/(?:get|earn|\+)\s*\$([\d,]+(?:\.\d{1,2})?)\s*(?:cash\s*)?(?:back|statement\s+credit|off)?/i)
    || combined.match(/\$([\d,]+(?:\.\d{1,2})?)\s*(?:cash\s*)?(?:back|statement\s+credit)/i);
  const maxMatch = combined.match(/(?:up\s+to|max(?:imum)?(?:\s+of)?)\s+\$([\d,]+(?:\.\d{1,2})?)/i);
  const minOnlyMatch = combined.match(/(?:spend|purchases?\s+of|on)\s+\$?([\d,]+(?:\.\d{1,2})?)(?:\+|\s+or\s+more)?/i);

  let rewardType = null;
  let rewardAmount = 0;
  let minSpend = 0;
  let maxReward = 0;

  if (ptsMatch) {
    rewardType = 'bonus_points';
    rewardAmount = Number(ptsMatch[1].replace(/,/g, '')) || 0;
    if (minOnlyMatch) minSpend = Number(minOnlyMatch[1].replace(/,/g, '')) || 0;
    maxReward = 0;
  } else if (pctMatch) {
    rewardType = 'percent_back';
    rewardAmount = Number(pctMatch[1]) || 0;
    if (maxMatch) maxReward = Number(maxMatch[1].replace(/,/g, '')) || 0;
    if (minOnlyMatch) minSpend = Number(minOnlyMatch[1].replace(/,/g, '')) || 0;
  } else if (spendBackMatch) {
    rewardType = 'flat_credit';
    minSpend = Number(spendBackMatch[1].replace(/,/g, '')) || 0;
    rewardAmount = Number(spendBackMatch[2].replace(/,/g, '')) || 0;
    maxReward = rewardAmount;
  } else if (backOnMatch) {
    rewardType = 'flat_credit';
    rewardAmount = Number(backOnMatch[1].replace(/,/g, '')) || 0;
    minSpend = Number(backOnMatch[2].replace(/,/g, '')) || 0;
    maxReward = rewardAmount;
  } else if (flatMatch) {
    rewardType = 'flat_credit';
    rewardAmount = Number(flatMatch[1].replace(/,/g, '')) || 0;
    maxReward = rewardAmount;
    if (minOnlyMatch) minSpend = Number(minOnlyMatch[1].replace(/,/g, '')) || 0;
  }

  if (!rewardType || rewardAmount <= 0) return null;

  const merchant = String(merchantHint || '')
    .replace(/\s*[-–:|•]+\s*$/, '')
    .replace(/^\s*[-–:|•]+\s*/, '')
    .trim()
    .slice(0, 120);
  if (!merchant || !/[a-zA-Z]{2,}/.test(merchant)) return null;

  const expiresAt = parseOfferExpiry(combined, now);
  const summary =
    rewardType === 'percent_back'
      ? `${rewardAmount}% back${maxReward > 0 ? ` (up to $${maxReward})` : ''}`
      : rewardType === 'bonus_points'
        ? `+${rewardAmount.toLocaleString()} pts${minSpend > 0 ? ` on $${minSpend}+` : ''}`
        : `$${rewardAmount} back${minSpend > 0 ? ` on $${minSpend}+` : ''}`;

  return {
    title: `${merchant} — ${summary}`.slice(0, 140),
    merchant,
    category: inferCategory(merchant),
    rewardType,
    rewardAmount: Math.min(100000, Math.max(0, rewardAmount)),
    minSpend: Math.min(1000000, Math.max(0, minSpend)),
    maxReward: Math.min(100000, Math.max(0, maxReward)),
    cadence: 'once',
    expiresAt: String(expiresAt || '').slice(0, 25),
  };
}

/**
 * Parse copied Amex Offers, Chase Offers, Capital One Offers, Citi Offers,
 * or quick plain-text coupon lines into structured offer drafts.
 */
export function parseBankOffersText(rawText, { now = new Date() } = {}) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l && !OFFER_CHROME_RE.test(l));

  if (lines.length === 0) return [];

  const offers = [];
  const seen = new Set();
  const pushUnique = (item) => {
    if (!item) return;
    const key = `${normalizeText(item.merchant)}::${normalizeText(item.title)}`;
    if (seen.has(key)) return;
    seen.add(key);
    offers.push(item);
  };

  let pendingMerchant = '';
  let pendingDetails = [];

  const flushPending = () => {
    if (pendingMerchant && pendingDetails.length > 0) {
      pushUnique(extractOfferFromText(pendingMerchant, pendingDetails.join(' '), now));
    }
    pendingMerchant = '';
    pendingDetails = [];
  };

  const isDetailLine = (line) =>
    /(?:\d+(?:\.\d+)?%\s*(?:cash\s*)?(?:back|off)|spend\s+\$?[\d,]+|\$[\d,]+\s*(?:cash\s*)?(?:back|off|statement\s+credit)|get\s+\$?[\d,]+|earn\s+\$?[\d,]+|bonus\s+points|\bpoints\b|\bexp(?:ires?)?[:\s]|\d+\s+days?\s+left)/i.test(line);

  for (const line of lines) {
    // Single-line form: "Starbucks - 10% back up to $5, expires 01/31/2027"
    const sepMatch = line.match(/^([^:$–—]+?)\s*(?:[:–—-]|\s+(?=spend\s|\d+(?:\.\d+)?%|\$[\d,]+\s*(?:cash\s*)?back))/i);
    if (
      isDetailLine(line)
      && sepMatch
      && /[a-zA-Z]{2,}/.test(sepMatch[1])
      && sepMatch[1].length <= 60
      && !/^(earn|get|spend|save|receive|enjoy|use|up\s+to|when\s+you)\b/i.test(sepMatch[1].trim())
    ) {
      const parsed = extractOfferFromText(sepMatch[1], line.slice(sepMatch[1].length), now);
      if (parsed) {
        flushPending();
        pushUnique(parsed);
        continue;
      }
    }

    if (isDetailLine(line)) {
      if (pendingMerchant) {
        pendingDetails.push(line);
      } else if (offers.length > 0 && (/\bexp(?:ires?)?[:\s]|\d+\s+days?\s+left/i.test(line))) {
        const exp = parseOfferExpiry(line, now);
        if (exp && !offers[offers.length - 1].expiresAt) {
          offers[offers.length - 1].expiresAt = exp;
        }
      }
      continue;
    }

    // Looks like a merchant heading line
    if (line.length <= 70 && /[a-zA-Z]{2,}/.test(line)) {
      if (pendingDetails.length > 0) flushPending();
      pendingMerchant = line;
    }
  }
  flushPending();

  return offers;
}

function buildSamplePreviewData() {
  const now = new Date();
  const daysAgo = (n) => isoDateDaysOffset(-n, now);
  const daysAhead = (n) => isoDateDaysOffset(n, now);
  const csp = CARD_CATALOG.find((c) => c.catalogId === 'chase-sapphire-preferred');
  const gold = CARD_CATALOG.find((c) => c.catalogId === 'amex-gold');
  const vx = CARD_CATALOG.find((c) => c.catalogId === 'capital-one-venture-x');
  const dc = CARD_CATALOG.find((c) => c.catalogId === 'citi-double-cash');
  const cc = CARD_CATALOG.find((c) => c.catalogId === 'citi-custom-cash');

  const cards = [
    {
      id: 'preview-card-1',
      catalogId: csp.catalogId,
      name: csp.name,
      issuer: csp.issuer,
      network: csp.network,
      last4: '4821',
      annualFee: csp.annualFee,
      rewardCurrency: csp.rewardCurrency,
      pointValueCents: 1.0,
      pointsBalance: 48500,
      redemptionMode: 'auto_statement_credit',
      multipliers: { ...csp.multipliers },
      monthlyCaps: { ...csp.monthlyCaps },
      transferPartners: [...csp.transferPartners],
      welcomeBonus: { active: false, targetSpend: 4000, spent: 4000, bonusValueUsd: 750, deadline: null },
      notes: 'Auto-statement-credit accidentally left ON after initial signup.',
    },
    {
      id: 'preview-card-2',
      catalogId: gold.catalogId,
      name: gold.name,
      issuer: gold.issuer,
      network: gold.network,
      last4: '1008',
      annualFee: gold.annualFee,
      rewardCurrency: gold.rewardCurrency,
      pointValueCents: gold.pointValueCents,
      pointsBalance: 62000,
      redemptionMode: 'transfer_partners',
      multipliers: { ...gold.multipliers },
      monthlyCaps: { ...gold.monthlyCaps },
      transferPartners: [...gold.transferPartners],
      welcomeBonus: { active: true, targetSpend: 6000, spent: 3850, bonusValueUsd: 1200, deadline: daysAhead(28) },
      notes: 'Primary dining & groceries earner.',
    },
    {
      id: 'preview-card-3',
      catalogId: vx.catalogId,
      name: vx.name,
      issuer: vx.issuer,
      network: vx.network,
      last4: '7734',
      annualFee: vx.annualFee,
      rewardCurrency: vx.rewardCurrency,
      pointValueCents: vx.pointValueCents,
      pointsBalance: 34200,
      redemptionMode: 'transfer_partners',
      multipliers: { ...vx.multipliers },
      monthlyCaps: { ...vx.monthlyCaps },
      transferPartners: [...vx.transferPartners],
      welcomeBonus: { active: false, targetSpend: 4000, spent: 4000, bonusValueUsd: 1380, deadline: null },
      notes: 'Catch-all 2x Visa and portal travel card.',
    },
    {
      id: 'preview-card-4',
      catalogId: dc.catalogId,
      name: dc.name,
      issuer: dc.issuer,
      network: dc.network,
      last4: '9042',
      annualFee: dc.annualFee,
      rewardCurrency: dc.rewardCurrency,
      pointValueCents: 1.0,
      pointsBalance: 0,
      redemptionMode: 'manual_cashback',
      multipliers: { ...dc.multipliers },
      monthlyCaps: { ...dc.monthlyCaps },
      transferPartners: [...dc.transferPartners],
      welcomeBonus: { active: false, targetSpend: 0, spent: 0, bonusValueUsd: 0, deadline: null },
      notes: 'Backup no-fee 2% cash back card.',
    },
    {
      id: 'preview-card-5',
      catalogId: cc.catalogId,
      name: cc.name,
      issuer: cc.issuer,
      network: cc.network,
      last4: '3319',
      annualFee: cc.annualFee,
      rewardCurrency: cc.rewardCurrency,
      pointValueCents: 1.0,
      pointsBalance: 14500,
      redemptionMode: 'manual_cashback',
      multipliers: { ...cc.multipliers },
      monthlyCaps: { ...cc.monthlyCaps },
      transferPartners: [...cc.transferPartners],
      welcomeBonus: { active: false, targetSpend: 0, spent: 0, bonusValueUsd: 0, deadline: null },
      notes: '5% groceries up to $500/mo.',
    },
  ];

  const offers = [
    {
      id: 'preview-offer-1',
      cardId: 'preview-card-1',
      cardName: csp.name,
      kind: 'merchant_offer',
      title: 'Whole Foods $15 back on $75+',
      merchant: 'Whole Foods',
      category: 'groceries',
      rewardType: 'flat_credit',
      rewardAmount: 15,
      minSpend: 75,
      maxReward: 15,
      usedAmount: 0,
      cadence: 'once',
      expiresAt: daysAhead(10),
      status: 'active',
    },
    {
      id: 'preview-offer-2',
      cardId: 'preview-card-2',
      cardName: gold.name,
      kind: 'merchant_offer',
      title: 'Marriott $50 back on $250+',
      merchant: 'Marriott',
      category: 'hotels',
      rewardType: 'flat_credit',
      rewardAmount: 50,
      minSpend: 250,
      maxReward: 50,
      usedAmount: 0,
      cadence: 'once',
      expiresAt: daysAhead(21),
      status: 'active',
    },
    {
      id: 'preview-offer-3',
      cardId: 'preview-card-3',
      cardName: vx.name,
      kind: 'merchant_offer',
      title: 'Starbucks 10% back (up to $10)',
      merchant: 'Starbucks',
      category: 'dining',
      rewardType: 'percent_back',
      rewardAmount: 10,
      minSpend: 0,
      maxReward: 10,
      usedAmount: 0,
      cadence: 'once',
      expiresAt: daysAhead(7),
      status: 'active',
    },
    {
      id: 'preview-offer-4',
      cardId: 'preview-card-2',
      cardName: gold.name,
      kind: 'recurring_credit',
      title: 'Amex Gold $10 Monthly Dining Credit',
      merchant: '',
      category: 'dining',
      rewardType: 'flat_credit',
      rewardAmount: 10,
      minSpend: 0,
      maxReward: 10,
      usedAmount: 0,
      cadence: 'monthly',
      expiresAt: daysAhead(5),
      status: 'active',
    },
    {
      id: 'preview-offer-5',
      cardId: 'preview-card-2',
      cardName: gold.name,
      kind: 'recurring_credit',
      title: 'Amex Gold $10 Monthly Uber Cash',
      merchant: 'Uber',
      category: 'transit',
      rewardType: 'flat_credit',
      rewardAmount: 10,
      minSpend: 0,
      maxReward: 10,
      usedAmount: 0,
      cadence: 'monthly',
      expiresAt: daysAhead(5),
      status: 'active',
    },
    {
      id: 'preview-offer-6',
      cardId: 'preview-card-1',
      cardName: csp.name,
      kind: 'recurring_credit',
      title: 'CSP $50 Annual Hotel Credit',
      merchant: 'Chase Travel',
      category: 'hotels',
      rewardType: 'flat_credit',
      rewardAmount: 50,
      minSpend: 50,
      maxReward: 50,
      usedAmount: 0,
      cadence: 'annual',
      expiresAt: daysAhead(45),
      status: 'active',
    },
  ];

  // Intentional suboptimal swipes mixed with optimal ones so audit + habit leaks shine immediately
  const rawTxs = [
    { id: 'preview-tx-1', cardId: 'preview-card-1', merchant: 'Trader Joe\'s', category: 'groceries', amount: 112.4, date: daysAgo(1) },
    { id: 'preview-tx-2', cardId: 'preview-card-1', merchant: 'Trader Joe\'s', category: 'groceries', amount: 94.2, date: daysAgo(8) },
    { id: 'preview-tx-3', cardId: 'preview-card-4', merchant: 'Sweetgreen', category: 'dining', amount: 21.85, date: daysAgo(2) },
    { id: 'preview-tx-4', cardId: 'preview-card-4', merchant: 'Sweetgreen', category: 'dining', amount: 24.5, date: daysAgo(9) },
    { id: 'preview-tx-5', cardId: 'preview-card-4', merchant: 'Delta Air Lines', category: 'flights', amount: 420.0, date: daysAgo(4) },
    { id: 'preview-tx-6', cardId: 'preview-card-5', merchant: 'Whole Foods', category: 'groceries', amount: 165.0, date: daysAgo(3) },
    { id: 'preview-tx-7', cardId: 'preview-card-5', merchant: 'Whole Foods', category: 'groceries', amount: 278.0, date: daysAgo(10) },
    { id: 'preview-tx-8', cardId: 'preview-card-2', merchant: 'Chipotle', category: 'dining', amount: 18.6, date: daysAgo(5) },
    { id: 'preview-tx-9', cardId: 'preview-card-1', merchant: 'Amazon', category: 'online_shopping', amount: 138.9, date: daysAgo(6) },
    { id: 'preview-tx-10', cardId: 'preview-card-1', merchant: 'Shell', category: 'gas', amount: 54.0, date: daysAgo(7) },
    { id: 'preview-tx-11', cardId: 'preview-card-3', merchant: 'Netflix', category: 'streaming', amount: 17.99, date: daysAgo(11) },
    { id: 'preview-tx-12', cardId: 'preview-card-4', merchant: 'Uber Eats', category: 'dining', amount: 46.75, date: daysAgo(12) },
    { id: 'preview-tx-13', cardId: 'preview-card-3', merchant: 'Marriott', category: 'hotels', amount: 310.0, date: daysAgo(14) },
    { id: 'preview-tx-14', cardId: 'preview-card-2', merchant: 'Starbucks', category: 'dining', amount: 9.45, date: daysAgo(15) },
    { id: 'preview-tx-15', cardId: 'preview-card-1', merchant: 'CVS Pharmacy', category: 'drugstores', amount: 36.2, date: daysAgo(18) },
    { id: 'preview-tx-16', cardId: 'preview-card-2', merchant: 'Blue Bottle Coffee', category: 'dining', amount: 14.8, date: daysAgo(20) },
  ];

  const cardNameMap = new Map(cards.map((c) => [c.id, c.name]));
  const transactions = rawTxs.map((tx) => ({
    ...tx,
    cardName: cardNameMap.get(tx.cardId) || '',
    source: 'preview',
    externalId: tx.id,
  }));

  return { cards, transactions, offers };
}

export const SAMPLE_PREVIEW_DATA = buildSamplePreviewData();
