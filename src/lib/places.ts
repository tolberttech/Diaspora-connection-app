export const COUNTIES = [
  'Bomi', 'Bong', 'Gbarpolu', 'Grand Bassa', 'Grand Cape Mount', 'Grand Gedeh', 'Grand Kru', 'Lofa',
  'Margibi', 'Maryland', 'Montserrado', 'Nimba', 'River Cess', 'River Gee', 'Sinoe',
] as const

/** Liberia first, then where large Liberian communities live, then a catch-all. */
export const COUNTRIES = [
  'Liberia', 'United States', 'Ghana', 'Sierra Leone', "Côte d'Ivoire", 'Guinea', 'Nigeria', 'Canada',
  'United Kingdom', 'Australia', 'Netherlands', 'Germany', 'Sweden', 'Norway', 'Denmark', 'Belgium',
  'France', 'Italy', 'Spain', 'Switzerland', 'Ireland', 'Finland', 'Gambia', 'Senegal', 'Mali', 'Kenya',
  'Rwanda', 'South Africa', 'China', 'India', 'Turkey', 'United Arab Emirates', 'Other country',
] as const

export const TIMEZONES: [string, string][] = [
  ['Africa/Monrovia', 'Liberia, Ghana, Sierra Leone (GMT)'],
  ['America/New_York', 'US & Canada Eastern'],
  ['America/Chicago', 'US & Canada Central'],
  ['America/Denver', 'US & Canada Mountain'],
  ['America/Phoenix', 'Arizona'],
  ['America/Los_Angeles', 'US & Canada Pacific'],
  ['Europe/London', 'United Kingdom, Ireland'],
  ['Europe/Berlin', 'Central Europe'],
  ['Europe/Helsinki', 'Eastern Europe'],
  ['Africa/Lagos', 'Nigeria, West Central Africa'],
  ['Africa/Johannesburg', 'South Africa, Rwanda'],
  ['Africa/Nairobi', 'Kenya, East Africa'],
  ['Asia/Dubai', 'United Arab Emirates'],
  ['Asia/Kolkata', 'India'],
  ['Asia/Shanghai', 'China'],
  ['Australia/Perth', 'Western Australia'],
  ['Australia/Sydney', 'Eastern Australia'],
]

const ZONE_FOR: Record<string, string> = {
  'United States': 'America/New_York', Canada: 'America/New_York', 'United Kingdom': 'Europe/London', Ireland: 'Europe/London',
  Australia: 'Australia/Sydney', Netherlands: 'Europe/Berlin', Germany: 'Europe/Berlin', Sweden: 'Europe/Berlin',
  Norway: 'Europe/Berlin', Denmark: 'Europe/Berlin', Belgium: 'Europe/Berlin', France: 'Europe/Berlin', Italy: 'Europe/Berlin',
  Spain: 'Europe/Berlin', Switzerland: 'Europe/Berlin', Finland: 'Europe/Helsinki', Nigeria: 'Africa/Lagos',
  Kenya: 'Africa/Nairobi', Rwanda: 'Africa/Johannesburg', 'South Africa': 'Africa/Johannesburg', China: 'Asia/Shanghai',
  India: 'Asia/Kolkata', Turkey: 'Africa/Nairobi', 'United Arab Emirates': 'Asia/Dubai',
}
export const zoneFor = (country: string) => ZONE_FOR[country] ?? 'Africa/Monrovia'

export const BUSINESS_CATEGORIES = [
  'Food & restaurants', 'Farming & agriculture', 'Shops & trading', 'Fashion & beauty', 'Building & real estate',
  'Shipping & transport', 'Money & insurance', 'Health', 'Education & training', 'Technology & media',
  'Events & entertainment', 'Legal & professional', 'Other services',
] as const
