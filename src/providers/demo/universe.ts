/**
 * The demo universe.
 *
 * Reference data (ticker, company name, sector, industry) is factual. Every
 * *number* generated against it — price, history, revenue, margin, multiple —
 * is synthetic, deterministic, and tagged `demo` in its provenance so it can
 * never be mistaken for a market figure.
 *
 * Each company is given a stable "character" derived from its symbol: a
 * growth rate, a margin profile, a volatility, a valuation. That character
 * then drives price history, financial statements and screening results
 * consistently, which is what makes the demo data hang together across panels
 * instead of contradicting itself.
 */

import type { Instrument } from '../../domain/types.ts'
import { hashSeed, lerpFrom, rng } from './random.ts'

export interface SectorProfile {
  key: string
  name: string
  /** Index weight, 0..1. Approximate large-cap market structure. */
  weight: number
  /** Annualised volatility band. */
  vol: [number, number]
  /** Sensitivity to the broad market. */
  beta: [number, number]
  /** Gross margin band, in percent. */
  grossMargin: [number, number]
  /** Operating margin band, in percent. */
  operatingMargin: [number, number]
  /** Revenue growth band, in percent. */
  growth: [number, number]
  /** Trailing P/E band. */
  pe: [number, number]
  /** Dividend payout band, in percent of earnings. 0 means typically none. */
  payout: [number, number]
  /** Capital intensity: capex as a percent of revenue. */
  capex: [number, number]
  /** Sensitivity to a 100bp rise in the 10-year yield, in percent. */
  rateBeta: number
  /** Sensitivity to a 10% rise in crude, in percent. */
  oilBeta: number
  /** How cyclical the earnings stream is, 0..1. */
  cyclicality: number
}

export const SECTORS: readonly SectorProfile[] = [
  {
    key: 'tech',
    name: 'Information Technology',
    weight: 0.32,
    vol: [0.22, 0.38],
    beta: [1.05, 1.45],
    grossMargin: [52, 78],
    operatingMargin: [22, 44],
    growth: [6, 26],
    pe: [24, 42],
    payout: [0, 25],
    capex: [3, 11],
    rateBeta: -3.4,
    oilBeta: -0.3,
    cyclicality: 0.55,
  },
  {
    key: 'financials',
    name: 'Financials',
    weight: 0.13,
    vol: [0.18, 0.3],
    beta: [0.95, 1.3],
    grossMargin: [55, 72],
    operatingMargin: [28, 42],
    growth: [2, 11],
    pe: [10, 17],
    payout: [25, 45],
    capex: [1, 3],
    rateBeta: 2.6,
    oilBeta: 0.2,
    cyclicality: 0.7,
  },
  {
    key: 'healthcare',
    name: 'Health Care',
    weight: 0.12,
    vol: [0.16, 0.28],
    beta: [0.62, 0.95],
    grossMargin: [45, 76],
    operatingMargin: [16, 34],
    growth: [3, 13],
    pe: [15, 26],
    payout: [15, 45],
    capex: [3, 8],
    rateBeta: -1.1,
    oilBeta: -0.1,
    cyclicality: 0.25,
  },
  {
    key: 'discretionary',
    name: 'Consumer Discretionary',
    weight: 0.105,
    vol: [0.22, 0.36],
    beta: [1.0, 1.4],
    grossMargin: [30, 52],
    operatingMargin: [8, 22],
    growth: [2, 16],
    pe: [17, 30],
    payout: [0, 30],
    capex: [3, 9],
    rateBeta: -2.4,
    oilBeta: -0.6,
    cyclicality: 0.8,
  },
  {
    key: 'industrials',
    name: 'Industrials',
    weight: 0.085,
    vol: [0.18, 0.3],
    beta: [0.95, 1.25],
    grossMargin: [26, 42],
    operatingMargin: [11, 22],
    growth: [1, 12],
    pe: [15, 24],
    payout: [20, 40],
    capex: [3, 8],
    rateBeta: -0.9,
    oilBeta: -0.4,
    cyclicality: 0.85,
  },
  {
    key: 'communication',
    name: 'Communication Services',
    weight: 0.085,
    vol: [0.2, 0.36],
    beta: [0.95, 1.3],
    grossMargin: [42, 62],
    operatingMargin: [16, 34],
    growth: [2, 17],
    pe: [15, 27],
    payout: [0, 25],
    capex: [8, 18],
    rateBeta: -2.1,
    oilBeta: -0.2,
    cyclicality: 0.5,
  },
  {
    key: 'staples',
    name: 'Consumer Staples',
    weight: 0.06,
    vol: [0.12, 0.2],
    beta: [0.45, 0.75],
    grossMargin: [32, 52],
    operatingMargin: [12, 24],
    growth: [1, 7],
    pe: [17, 26],
    payout: [45, 70],
    capex: [3, 6],
    rateBeta: -1.6,
    oilBeta: -0.3,
    cyclicality: 0.12,
  },
  {
    key: 'energy',
    name: 'Energy',
    weight: 0.04,
    vol: [0.24, 0.4],
    beta: [0.85, 1.3],
    grossMargin: [18, 38],
    operatingMargin: [10, 26],
    growth: [-6, 14],
    pe: [8, 15],
    payout: [25, 50],
    capex: [8, 18],
    rateBeta: 0.6,
    oilBeta: 5.8,
    cyclicality: 0.9,
  },
  {
    key: 'utilities',
    name: 'Utilities',
    weight: 0.025,
    vol: [0.13, 0.22],
    beta: [0.38, 0.68],
    grossMargin: [28, 46],
    operatingMargin: [16, 28],
    growth: [1, 6],
    pe: [15, 21],
    payout: [55, 78],
    capex: [16, 28],
    rateBeta: -4.2,
    oilBeta: 0.1,
    cyclicality: 0.1,
  },
  {
    key: 'realestate',
    name: 'Real Estate',
    weight: 0.023,
    vol: [0.17, 0.3],
    beta: [0.75, 1.1],
    grossMargin: [42, 68],
    operatingMargin: [22, 40],
    growth: [0, 8],
    pe: [16, 30],
    payout: [60, 85],
    capex: [10, 22],
    rateBeta: -5.1,
    oilBeta: 0,
    cyclicality: 0.45,
  },
  {
    key: 'materials',
    name: 'Materials',
    weight: 0.022,
    vol: [0.2, 0.32],
    beta: [0.95, 1.25],
    grossMargin: [20, 36],
    operatingMargin: [9, 20],
    growth: [-4, 11],
    pe: [12, 20],
    payout: [25, 45],
    capex: [5, 12],
    rateBeta: -0.5,
    oilBeta: 1.9,
    cyclicality: 0.88,
  },
]

export const SECTOR_BY_KEY = new Map(SECTORS.map((s) => [s.key, s]))

interface CompanySeed {
  symbol: string
  name: string
  sector: string
  industry: string
  /** Relative size within the universe, used to weight the index and heat map. */
  size: number
}

/**
 * Reference universe. Names, sectors and industries are factual company
 * reference data; everything numeric about them in this application is
 * generated.
 */
const COMPANIES: readonly CompanySeed[] = [
  // Information Technology
  {
    symbol: 'AAPL',
    name: 'Apple Inc.',
    sector: 'tech',
    industry: 'Consumer Electronics',
    size: 100,
  },
  {
    symbol: 'MSFT',
    name: 'Microsoft Corporation',
    sector: 'tech',
    industry: 'Software — Infrastructure',
    size: 100,
  },
  {
    symbol: 'NVDA',
    name: 'NVIDIA Corporation',
    sector: 'tech',
    industry: 'Semiconductors',
    size: 98,
  },
  { symbol: 'AVGO', name: 'Broadcom Inc.', sector: 'tech', industry: 'Semiconductors', size: 62 },
  {
    symbol: 'ORCL',
    name: 'Oracle Corporation',
    sector: 'tech',
    industry: 'Software — Infrastructure',
    size: 46,
  },
  {
    symbol: 'CRM',
    name: 'Salesforce, Inc.',
    sector: 'tech',
    industry: 'Software — Application',
    size: 32,
  },
  {
    symbol: 'AMD',
    name: 'Advanced Micro Devices, Inc.',
    sector: 'tech',
    industry: 'Semiconductors',
    size: 30,
  },
  {
    symbol: 'ADBE',
    name: 'Adobe Inc.',
    sector: 'tech',
    industry: 'Software — Application',
    size: 26,
  },
  {
    symbol: 'TXN',
    name: 'Texas Instruments Incorporated',
    sector: 'tech',
    industry: 'Semiconductors',
    size: 22,
  },
  {
    symbol: 'INTC',
    name: 'Intel Corporation',
    sector: 'tech',
    industry: 'Semiconductors',
    size: 14,
  },
  {
    symbol: 'AMAT',
    name: 'Applied Materials, Inc.',
    sector: 'tech',
    industry: 'Semiconductor Equipment',
    size: 20,
  },
  {
    symbol: 'NOW',
    name: 'ServiceNow, Inc.',
    sector: 'tech',
    industry: 'Software — Application',
    size: 24,
  },

  // Financials
  {
    symbol: 'BRK.B',
    name: 'Berkshire Hathaway Inc.',
    sector: 'financials',
    industry: 'Diversified Holdings',
    size: 72,
  },
  {
    symbol: 'JPM',
    name: 'JPMorgan Chase & Co.',
    sector: 'financials',
    industry: 'Diversified Banks',
    size: 58,
  },
  { symbol: 'V', name: 'Visa Inc.', sector: 'financials', industry: 'Payment Networks', size: 52 },
  {
    symbol: 'MA',
    name: 'Mastercard Incorporated',
    sector: 'financials',
    industry: 'Payment Networks',
    size: 44,
  },
  {
    symbol: 'BAC',
    name: 'Bank of America Corporation',
    sector: 'financials',
    industry: 'Diversified Banks',
    size: 30,
  },
  {
    symbol: 'GS',
    name: 'The Goldman Sachs Group, Inc.',
    sector: 'financials',
    industry: 'Investment Banking',
    size: 18,
  },
  {
    symbol: 'SCHW',
    name: 'The Charles Schwab Corporation',
    sector: 'financials',
    industry: 'Brokerage',
    size: 15,
  },
  {
    symbol: 'BLK',
    name: 'BlackRock, Inc.',
    sector: 'financials',
    industry: 'Asset Management',
    size: 16,
  },

  // Health Care
  {
    symbol: 'LLY',
    name: 'Eli Lilly and Company',
    sector: 'healthcare',
    industry: 'Pharmaceuticals',
    size: 70,
  },
  {
    symbol: 'UNH',
    name: 'UnitedHealth Group Incorporated',
    sector: 'healthcare',
    industry: 'Managed Care',
    size: 46,
  },
  {
    symbol: 'JNJ',
    name: 'Johnson & Johnson',
    sector: 'healthcare',
    industry: 'Pharmaceuticals',
    size: 38,
  },
  {
    symbol: 'ABBV',
    name: 'AbbVie Inc.',
    sector: 'healthcare',
    industry: 'Biotechnology',
    size: 34,
  },
  {
    symbol: 'MRK',
    name: 'Merck & Co., Inc.',
    sector: 'healthcare',
    industry: 'Pharmaceuticals',
    size: 26,
  },
  {
    symbol: 'TMO',
    name: 'Thermo Fisher Scientific Inc.',
    sector: 'healthcare',
    industry: 'Life Sciences Tools',
    size: 22,
  },
  {
    symbol: 'ISRG',
    name: 'Intuitive Surgical, Inc.',
    sector: 'healthcare',
    industry: 'Medical Devices',
    size: 19,
  },
  {
    symbol: 'PFE',
    name: 'Pfizer Inc.',
    sector: 'healthcare',
    industry: 'Pharmaceuticals',
    size: 15,
  },

  // Consumer Discretionary
  {
    symbol: 'AMZN',
    name: 'Amazon.com, Inc.',
    sector: 'discretionary',
    industry: 'Internet Retail',
    size: 92,
  },
  {
    symbol: 'TSLA',
    name: 'Tesla, Inc.',
    sector: 'discretionary',
    industry: 'Automobiles',
    size: 56,
  },
  {
    symbol: 'HD',
    name: 'The Home Depot, Inc.',
    sector: 'discretionary',
    industry: 'Home Improvement Retail',
    size: 34,
  },
  {
    symbol: 'MCD',
    name: "McDonald's Corporation",
    sector: 'discretionary',
    industry: 'Restaurants',
    size: 22,
  },
  {
    symbol: 'BKNG',
    name: 'Booking Holdings Inc.',
    sector: 'discretionary',
    industry: 'Travel Services',
    size: 17,
  },
  {
    symbol: 'NKE',
    name: 'NIKE, Inc.',
    sector: 'discretionary',
    industry: 'Apparel & Footwear',
    size: 13,
  },
  {
    symbol: 'LOW',
    name: "Lowe's Companies, Inc.",
    sector: 'discretionary',
    industry: 'Home Improvement Retail',
    size: 14,
  },

  // Industrials
  {
    symbol: 'CAT',
    name: 'Caterpillar Inc.',
    sector: 'industrials',
    industry: 'Construction Machinery',
    size: 20,
  },
  {
    symbol: 'DE',
    name: 'Deere & Company',
    sector: 'industrials',
    industry: 'Agricultural Machinery',
    size: 14,
  },
  {
    symbol: 'PCAR',
    name: 'PACCAR Inc',
    sector: 'industrials',
    industry: 'Commercial Vehicles',
    size: 8,
  },
  {
    symbol: 'GE',
    name: 'GE Aerospace',
    sector: 'industrials',
    industry: 'Aerospace & Defense',
    size: 22,
  },
  {
    symbol: 'HON',
    name: 'Honeywell International Inc.',
    sector: 'industrials',
    industry: 'Diversified Industrials',
    size: 15,
  },
  {
    symbol: 'UNP',
    name: 'Union Pacific Corporation',
    sector: 'industrials',
    industry: 'Railroads',
    size: 14,
  },
  {
    symbol: 'ETN',
    name: 'Eaton Corporation plc',
    sector: 'industrials',
    industry: 'Electrical Equipment',
    size: 14,
  },
  {
    symbol: 'RTX',
    name: 'RTX Corporation',
    sector: 'industrials',
    industry: 'Aerospace & Defense',
    size: 16,
  },
  {
    symbol: 'EMR',
    name: 'Emerson Electric Co.',
    sector: 'industrials',
    industry: 'Automation Equipment',
    size: 7,
  },

  // Communication Services
  {
    symbol: 'GOOGL',
    name: 'Alphabet Inc.',
    sector: 'communication',
    industry: 'Interactive Media',
    size: 88,
  },
  {
    symbol: 'META',
    name: 'Meta Platforms, Inc.',
    sector: 'communication',
    industry: 'Interactive Media',
    size: 68,
  },
  {
    symbol: 'NFLX',
    name: 'Netflix, Inc.',
    sector: 'communication',
    industry: 'Entertainment',
    size: 26,
  },
  {
    symbol: 'DIS',
    name: 'The Walt Disney Company',
    sector: 'communication',
    industry: 'Entertainment',
    size: 14,
  },
  {
    symbol: 'TMUS',
    name: 'T-Mobile US, Inc.',
    sector: 'communication',
    industry: 'Wireless Telecom',
    size: 19,
  },
  {
    symbol: 'VZ',
    name: 'Verizon Communications Inc.',
    sector: 'communication',
    industry: 'Integrated Telecom',
    size: 13,
  },

  // Consumer Staples
  {
    symbol: 'WMT',
    name: 'Walmart Inc.',
    sector: 'staples',
    industry: 'Consumer Staples Retail',
    size: 44,
  },
  {
    symbol: 'COST',
    name: 'Costco Wholesale Corporation',
    sector: 'staples',
    industry: 'Consumer Staples Retail',
    size: 34,
  },
  {
    symbol: 'PG',
    name: 'The Procter & Gamble Company',
    sector: 'staples',
    industry: 'Household Products',
    size: 32,
  },
  {
    symbol: 'KO',
    name: 'The Coca-Cola Company',
    sector: 'staples',
    industry: 'Soft Drinks',
    size: 24,
  },
  {
    symbol: 'PEP',
    name: 'PepsiCo, Inc.',
    sector: 'staples',
    industry: 'Soft Drinks & Snacks',
    size: 20,
  },
  {
    symbol: 'PM',
    name: 'Philip Morris International Inc.',
    sector: 'staples',
    industry: 'Tobacco',
    size: 18,
  },

  // Energy
  {
    symbol: 'XOM',
    name: 'Exxon Mobil Corporation',
    sector: 'energy',
    industry: 'Integrated Oil & Gas',
    size: 42,
  },
  {
    symbol: 'CVX',
    name: 'Chevron Corporation',
    sector: 'energy',
    industry: 'Integrated Oil & Gas',
    size: 26,
  },
  {
    symbol: 'COP',
    name: 'ConocoPhillips',
    sector: 'energy',
    industry: 'Exploration & Production',
    size: 13,
  },
  {
    symbol: 'SLB',
    name: 'Schlumberger Limited',
    sector: 'energy',
    industry: 'Oil Services',
    size: 6,
  },
  {
    symbol: 'EOG',
    name: 'EOG Resources, Inc.',
    sector: 'energy',
    industry: 'Exploration & Production',
    size: 7,
  },

  // Utilities
  {
    symbol: 'NEE',
    name: 'NextEra Energy, Inc.',
    sector: 'utilities',
    industry: 'Electric Utilities',
    size: 15,
  },
  {
    symbol: 'DUK',
    name: 'Duke Energy Corporation',
    sector: 'utilities',
    industry: 'Electric Utilities',
    size: 9,
  },
  {
    symbol: 'SO',
    name: 'The Southern Company',
    sector: 'utilities',
    industry: 'Electric Utilities',
    size: 9,
  },

  // Real Estate
  {
    symbol: 'PLD',
    name: 'Prologis, Inc.',
    sector: 'realestate',
    industry: 'Industrial REITs',
    size: 10,
  },
  {
    symbol: 'AMT',
    name: 'American Tower Corporation',
    sector: 'realestate',
    industry: 'Infrastructure REITs',
    size: 9,
  },
  {
    symbol: 'SPG',
    name: 'Simon Property Group, Inc.',
    sector: 'realestate',
    industry: 'Retail REITs',
    size: 5,
  },

  // Materials
  { symbol: 'LIN', name: 'Linde plc', sector: 'materials', industry: 'Industrial Gases', size: 20 },
  {
    symbol: 'SHW',
    name: 'The Sherwin-Williams Company',
    sector: 'materials',
    industry: 'Specialty Chemicals',
    size: 8,
  },
  { symbol: 'NUE', name: 'Nucor Corporation', sector: 'materials', industry: 'Steel', size: 6 },
  {
    symbol: 'FCX',
    name: 'Freeport-McMoRan Inc.',
    sector: 'materials',
    industry: 'Copper',
    size: 6,
  },
]

/** Stable, derived personality for a company. */
export interface CompanyCharacter {
  symbol: string
  name: string
  sector: SectorProfile
  industry: string
  size: number
  /** Annualised drift of the price process, in percent. */
  drift: number
  /** Annualised volatility, as a fraction. */
  vol: number
  beta: number
  /** Revenue growth, in percent. */
  revenueGrowth: number
  grossMargin: number
  operatingMargin: number
  /** Trailing P/E used to derive share count from earnings. */
  targetPe: number
  payoutRatio: number
  capexIntensity: number
  /** Base revenue in dollars for the most recent fiscal year. */
  baseRevenue: number
  /** Long-run margin direction, in percentage points per year. */
  marginTrend: number
  /** Net-debt-to-EBITDA target. */
  leverage: number
  /** Annual share count change, in percent (negative = buybacks). */
  shareChange: number
  /** 0..1 — how much of this company's story is an AI-capex story. */
  aiExposure: number
}

const characterCache = new Map<string, CompanyCharacter>()

export function characterOf(symbol: string): CompanyCharacter | null {
  const key = symbol.toUpperCase()
  const cached = characterCache.get(key)
  if (cached) return cached

  const seed = COMPANIES.find((c) => c.symbol === key)
  if (!seed) return null

  const sector = SECTOR_BY_KEY.get(seed.sector)
  if (!sector) return null

  const r = rng(`character:${key}`)
  const u = () => r.next()

  const grossMargin = lerpFrom(u(), sector.grossMargin[0], sector.grossMargin[1])
  const operatingMargin = Math.min(
    grossMargin - 4,
    lerpFrom(u(), sector.operatingMargin[0], sector.operatingMargin[1]),
  )
  const revenueGrowth = lerpFrom(u(), sector.growth[0], sector.growth[1])
  const vol = lerpFrom(u(), sector.vol[0], sector.vol[1])
  const beta = lerpFrom(u(), sector.beta[0], sector.beta[1])
  const targetPe = lerpFrom(u(), sector.pe[0], sector.pe[1])
  const payoutRatio = lerpFrom(u(), sector.payout[0], sector.payout[1])
  const capexIntensity = lerpFrom(u(), sector.capex[0], sector.capex[1])

  // Revenue scales with the seed's size but not linearly — larger companies
  // carry more revenue per unit of market value in low-multiple sectors.
  const baseRevenue = seed.size * 1e9 * lerpFrom(u(), 0.5, 2.2) * (35 / targetPe)

  const character: CompanyCharacter = {
    symbol: key,
    name: seed.name,
    sector,
    industry: seed.industry,
    size: seed.size,
    drift: revenueGrowth * 0.55 + lerpFrom(u(), -6, 8),
    vol,
    beta,
    revenueGrowth,
    grossMargin,
    operatingMargin,
    targetPe,
    payoutRatio,
    capexIntensity,
    baseRevenue,
    marginTrend: lerpFrom(u(), -1.4, 1.6),
    leverage: lerpFrom(u(), -0.6, 3.2),
    shareChange: lerpFrom(u(), -3.2, 1.4),
    aiExposure:
      seed.sector === 'tech'
        ? lerpFrom(u(), 0.3, 1)
        : seed.sector === 'utilities'
          ? lerpFrom(u(), 0.1, 0.5)
          : lerpFrom(u(), 0, 0.25),
  }

  characterCache.set(key, character)
  return character
}

export function allSymbols(): string[] {
  return COMPANIES.map((c) => c.symbol)
}

export function allCharacters(): CompanyCharacter[] {
  return COMPANIES.map((c) => characterOf(c.symbol)).filter(
    (c): c is CompanyCharacter => c !== null,
  )
}

export function instrumentOf(symbol: string): Instrument | null {
  const character = characterOf(symbol)
  if (character) {
    return {
      symbol: character.symbol,
      name: character.name,
      assetClass: 'equity',
      exchange: 'XNAS/XNYS',
      currency: 'USD',
      sector: character.sector.name,
      industry: character.industry,
      country: 'US',
    }
  }
  return NON_EQUITY.get(symbol.toUpperCase()) ?? null
}

// -----------------------------------------------------------------------------
// Indices, rates, commodities and currencies shown on the market strip
// -----------------------------------------------------------------------------

export interface BenchmarkSeed {
  symbol: string
  name: string
  shortName: string
  assetClass: Instrument['assetClass']
  /** Level around which the synthetic series oscillates. */
  base: number
  vol: number
  /** Correlation with the equity market factor, −1..1. */
  marketBeta: number
  decimals: number
  /** Rendered with a currency prefix. */
  currency?: string
  unit?: string
}

export const BENCHMARKS: readonly BenchmarkSeed[] = [
  {
    symbol: 'SPX',
    name: 'S&P 500 Index',
    shortName: 'S&P 500',
    assetClass: 'index',
    base: 5840,
    vol: 0.14,
    marketBeta: 1,
    decimals: 2,
  },
  {
    symbol: 'NDX',
    name: 'Nasdaq-100 Index',
    shortName: 'Nasdaq 100',
    assetClass: 'index',
    base: 20450,
    vol: 0.19,
    marketBeta: 1.22,
    decimals: 2,
  },
  {
    symbol: 'RUT',
    name: 'Russell 2000 Index',
    shortName: 'Russell 2000',
    assetClass: 'index',
    base: 2265,
    vol: 0.21,
    marketBeta: 1.14,
    decimals: 2,
  },
  {
    symbol: 'DJI',
    name: 'Dow Jones Industrial Average',
    shortName: 'Dow Jones',
    assetClass: 'index',
    base: 42980,
    vol: 0.12,
    marketBeta: 0.86,
    decimals: 2,
  },
  {
    symbol: 'US10Y',
    name: 'U.S. 10-Year Treasury Par Yield',
    shortName: '10Y Treasury',
    assetClass: 'rate',
    base: 4.18,
    vol: 0.16,
    marketBeta: 0.35,
    decimals: 3,
    unit: '%',
  },
  {
    symbol: 'VIX',
    name: 'CBOE Volatility Index',
    shortName: 'VIX',
    assetClass: 'index',
    base: 15.4,
    vol: 0.85,
    marketBeta: -3.2,
    decimals: 2,
  },
  {
    symbol: 'CL',
    name: 'WTI Crude Oil — Cushing spot',
    shortName: 'WTI Crude',
    assetClass: 'commodity',
    base: 71.4,
    vol: 0.32,
    marketBeta: 0.45,
    decimals: 2,
    currency: '$',
  },
  {
    symbol: 'GC',
    name: 'Gold — LBMA PM auction price',
    shortName: 'Gold',
    assetClass: 'commodity',
    base: 2648,
    vol: 0.15,
    marketBeta: -0.18,
    decimals: 2,
    currency: '$',
  },
  {
    symbol: 'DXY',
    name: 'ICE U.S. Dollar Index',
    shortName: 'Dollar (DXY)',
    assetClass: 'currency',
    base: 103.6,
    vol: 0.08,
    marketBeta: -0.22,
    decimals: 2,
  },
  {
    symbol: 'DTWEXBGS',
    name: 'Nominal Broad U.S. Dollar Index',
    shortName: 'Broad Dollar',
    assetClass: 'currency',
    base: 121.4,
    vol: 0.07,
    marketBeta: -0.2,
    decimals: 2,
  },
]

export const BENCHMARK_BY_SYMBOL = new Map(BENCHMARKS.map((b) => [b.symbol, b]))

/*
 * These names are kept identical to `src/domain/instruments.ts` by a test.
 * A reader switching between demo and live data must not see an instrument
 * quietly rename itself — and the two files exist for different reasons, so
 * nothing but a test stops them drifting apart.
 */

/** The market strip, in display order. */
export const STRIP_SYMBOLS: readonly string[] = BENCHMARKS.map((b) => b.symbol)

/**
 * How many companies this application actually follows.
 *
 * Exported so the interface can name the universe rather than implying a
 * bigger one. "The biggest gainer among 90 names we happen to track" and "the
 * day's top gainer" are different claims, and only one of them is true here.
 */
export const TRACKED_COMPANY_COUNT: number = COMPANIES.length

/** The equity index table on the home page. */
export const INDEX_SYMBOLS: readonly string[] = ['SPX', 'NDX', 'DJI', 'RUT', 'VIX']

const NON_EQUITY = new Map<string, Instrument>(
  BENCHMARKS.map((b) => [
    b.symbol,
    {
      symbol: b.symbol,
      name: b.name,
      assetClass: b.assetClass,
      currency: b.currency ? 'USD' : undefined,
    } as Instrument,
  ]),
)

/** Deterministic index weight for a company within the demo S&P proxy. */
export function indexWeight(character: CompanyCharacter): number {
  return character.size
}

/** Total universe size, used to normalise weights. */
export function totalSize(): number {
  return COMPANIES.reduce((acc, c) => acc + c.size, 0)
}

/** Stable per-day seed so the whole world moves together. */
export function daySeed(date: Date): number {
  return hashSeed(`session:${date.toISOString().slice(0, 10)}`)
}
