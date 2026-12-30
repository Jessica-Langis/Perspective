// What kind of spending sits inside a broad category, read from the payee. A tag
// the household has put on the entry always wins, so nothing needs tagging by hand.
const BY: Record<string, [string, RegExp][]> = {
  housing: [['Rent or mortgage', /\b(rent|mortgage|hoa)\b/], ['Utilities', /comcast|xfinity|verizon|t-?mobile|at&t|ziply|centurylink|avista|pg&e|\bpud\b|water|electric|sewer|garbage|disposal|city of/],
    ['Maintenance and furnishings', /home ?depot|lowe'?s|hardware|sherwin|nursery|ikea|wayfair/], ['Home insurance', /insurance|\bins\b/]],
  transport: [['Vehicle payments', /(car|auto|truck|boat|rv) (loan|payment|lease)/], ['Fuel', /shell|chevron|exxon|arco|conoco|sinclair|cenex|texaco|valero|maverik|fuel|gas station/], ['Insurance', /geico|state farm|progressive|prog direct|allstate|insurance/],
    ['Repairs and upkeep', /jiffy|tires?\b|auto ?zone|o'?reilly|napa|repair|body|car ?wash/], ['Fees and parking', /\bdmv\b|licensing|parking|toll/], ['Rides', /uber|lyft/]],
  shopping: [['Clothing', /\bross\b|old navy|macy|nordstrom|kohl|thredup|rudis|marshalls|t ?j ?maxx/], ['Online shopping', /amazon|amzn|\bebay\b|etsy|temu|shein/],
    ['Entertainment', /netflix|hulu|disney|spotify|youtube|paramount|ufc|cinema|theat|museum|ticketmaster|steam|playstation|xbox|nintendo/], ['Hobbies and sport', /hobby|michaels|sporting|cabela|\brei\b/]],
  children: [['School and care', /school|tuition|pta|preschool|day ?care/], ['Sports and activities', /sport|league|dance|swim|camp|music|soccer|wrestl/]],
  travel: [['Lodging', /hotel|\binn\b|airbnb|vrbo|marriott|hilton|hyatt/], ['Flights', /airline|alaska air|delta|southwest/]],
  pets: [['Vet', /veterinar|\bvet\b|animal (clinic|hospital)/], ['Food and supplies', /chewy|petco|pet ?smart/]],
  dining: [['Coffee', /starbucks|coffee|espresso|cafe|dutch bros|dunkin/], ['Delivery', /uber ?eats|door ?dash|grubhub/]],
}

export function detailOf(categoryId: string, description: string, tags: string[] = []): string {
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
  if (tags.some((t) => t.startsWith('loan '))) return 'Loan payments'
  if (tags.length) return cap(tags[0])
  return BY[categoryId]?.find(([, re]) => re.test(description.toLowerCase()))?.[0] ?? 'Other'
}
