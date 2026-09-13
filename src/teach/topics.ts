/**
 * Teach Me content.
 *
 * Three levels per topic, and the levels are genuinely different explanations
 * rather than the same explanation at three lengths:
 *
 *   Level 1 — plain English. What it is and why anyone mentions it.
 *   Level 2 — how a finance professional actually uses it, including the
 *             failure modes and the arguments about it.
 *   Level 3 — the mechanics. Where the number comes from, what breaks it, and
 *             the second-order effects that only matter if you are relying
 *             on it.
 *
 * Written for a reader who does not need condescension at level 1 and does not
 * need hand-holding at level 3.
 */

import type { TeachTopic } from '../domain/types.ts'

export const TOPICS: readonly TeachTopic[] = [
  {
    id: 'us10y',
    title: '10-Year Treasury Yield',
    oneLine:
      'The annual return an investor earns holding a ten-year US government bond to maturity, and the reference rate against which nearly every other asset is valued.',
    levels: {
      1: [
        'The US government borrows money by issuing bonds. The ten-year note is the most watched of them. Its yield is what a buyer earns per year if they hold it to maturity.',
        'It moves for two broad reasons: expectations about growth and inflation, and how much compensation investors demand for locking money up for a decade.',
        'It matters to you even if you never buy a Treasury, because it sets the floor for mortgage rates, corporate borrowing costs, and what any other investment has to beat to be worth the risk.',
      ],
      2: [
        'Decompose the nominal yield into a real yield and a breakeven inflation rate. The ten-year TIPS yield gives you the real component directly; the difference between nominal and TIPS is the market’s ten-year inflation expectation. A move in nominal yields means very different things depending on which component moved.',
        'A rise in real yields with stable breakevens is a growth or term-premium story. A rise in breakevens with stable real yields is an inflation story. The equity market reacts differently to each: the first is often tolerable for cyclicals, the second compresses multiples broadly.',
        'Duration is the mechanical link to equities. A ten-year zero has roughly ten years of duration; a long-duration growth equity, whose cash flows sit far in the future, has an effective duration that behaves similarly. That is why a 30 basis point move in the ten-year hits unprofitable technology harder than it hits a tobacco company.',
        'Watch the yield against its own recent range, not in isolation. A move to 4.20% means something quite different arriving from 3.80% than from 4.60%.',
      ],
      3: [
        'The quoted yield is a par yield derived from the Treasury’s constant-maturity series: an interpolation from the on-the-run curve onto a standardised ten-year point. It is not the yield of any single traded security, which is why the quoted yield and a specific bond’s yield can differ by a basis point or two.',
        'Term premium — the compensation for duration risk beyond expected future short rates — is not directly observable. Model estimates (ACM, Kim–Wright) decompose the yield into an expectations component and a term premium, and they disagree, sometimes by 50 basis points. Any statement that a move was "term premium" is a model output, not a measurement.',
        'Convexity means the relationship between price and yield is not linear. For a long-duration bond, a fall in yields produces a larger price gain than the price loss from an equivalent rise. Mortgage hedgers are structurally short convexity: when yields rise, the effective duration of the mortgage universe extends, forcing hedgers to sell duration, which pushes yields higher still. This is a real mechanical amplifier in sharp selloffs.',
        'Supply matters at the margin. Auction sizes, the Treasury’s quarterly refunding composition (bills versus coupons), and the Federal Reserve’s balance-sheet runoff all change the net supply of duration the private market must absorb. Weak auction statistics — a high tail, low indirect bidder participation — routinely move the ten-year several basis points within minutes.',
        'Foreign official demand is a large, price-insensitive, and slow-moving buyer base. Changes in reserve accumulation or in FX-hedging costs (which determine what a Japanese or European investor actually earns on a hedged Treasury) can shift demand materially without any change in the US outlook.',
      ],
    },
    whyYouCare: [
      'It is the discount rate in every valuation you look at, whether or not the model says so explicitly.',
      'It determines whether a given equity multiple is cheap or expensive relative to the alternative of holding a risk-free bond.',
      'Its direction, combined with the direction of equities, tells you whether the market is repricing growth or repricing inflation — two situations that call for different responses.',
    ],
    relatedTopics: ['yield-curve', '2s10s', 'real-yields'],
    relatedSeries: ['DGS10', 'DGS2', 'FEDFUNDS'],
  },

  {
    id: 'yield-curve',
    title: 'The Treasury Yield Curve',
    oneLine:
      'The yield on government debt plotted against time to maturity. Its shape encodes what the market expects policy and growth to do.',
    levels: {
      1: [
        'Plot the yield of every Treasury maturity — one month out to thirty years — and you get the yield curve.',
        'Normally longer maturities pay more, because lending for longer carries more risk. That produces an upward-sloping curve.',
        'When short maturities pay more than long ones, the curve is "inverted". That has historically preceded recessions, which is why it gets attention.',
      ],
      2: [
        'Read the curve as three separate things that move independently: level (all yields up or down), slope (the difference between long and short), and curvature (whether the middle sits above or below a straight line between the ends).',
        'The front end, out to about two years, is essentially a forecast of the policy rate. If the two-year is well below the funds rate, the market is pricing cuts. The long end is growth expectations plus term premium, and is far less about the Federal Reserve than commentary usually implies.',
        'Inversion is not a mechanism, it is a symptom. The causal story runs through bank lending: banks borrow short and lend long, so an inverted curve compresses the incentive to extend credit. Credit contraction is what does the damage, and it arrives with a long and variable lag.',
        'The re-steepening out of inversion has historically been closer to the onset of trouble than the inversion itself. A bull steepening — the front end falling faster than the long end — means the market has moved to pricing cuts, and the market usually prices cuts because something is breaking.',
      ],
      3: [
        'The par curve the Treasury publishes is fitted, not observed: a monotone convex spline through on-the-run yields. Bootstrapping a zero-coupon curve from it, and then forward rates from that, is what tells you what the market implies about rates between any two future dates. A "one-year rate, one year forward" is the cleanest read on near-term policy expectations available.',
        'Forward rates are not forecasts. They are the rates at which you can lock in borrowing today, and they embed risk premia. Systematically, forwards have over-predicted rate rises, which is the term premium showing up as a measurement bias.',
        'Segmentation is real. Money-market funds dominate bills, pensions and insurers dominate the long end for liability-matching reasons that are largely insensitive to value, and the belly is where most active duration risk is expressed. That is why the curve can twist in ways no single macro story explains.',
        'Balance-sheet policy acts on the curve non-uniformly. Quantitative tightening removes a buyer of duration, which should steepen; changes in the Treasury’s bill-versus-coupon mix shift where that supply lands. The 2023 experience, where heavy bill issuance drained reverse-repo balances rather than bank reserves, is a good example of the plumbing mattering more than the headline.',
        'Two spreads are conventionally watched: 2s10s, which is the market’s standard, and 10Y minus 3-month, which the Federal Reserve’s own research (Estrella and Mishkin, and later work) found to have better recession-forecasting properties. They can and do disagree.',
      ],
    },
    whyYouCare: [
      'The shape tells you what the market expects from policy without anyone having to say it.',
      'Curve steepness feeds directly into bank net interest margins and therefore into financial-sector earnings.',
      'Comparing today’s curve to a month ago separates a parallel shift — everything repriced — from a twist, which is a change in the expected path.',
    ],
    relatedTopics: ['us10y', '2s10s'],
    relatedSeries: ['DGS10', 'DGS2', 'SOFR', 'FEDFUNDS'],
  },

  {
    id: '2s10s',
    title: '2s10s Spread',
    oneLine: 'The ten-year yield minus the two-year yield — the standard measure of curve slope.',
    levels: {
      1: [
        'Subtract the two-year Treasury yield from the ten-year. A positive number means longer bonds pay more, which is normal. A negative number means the curve is inverted.',
        'It is quoted in basis points. One basis point is one hundredth of a percentage point.',
      ],
      2: [
        'The two-year is a policy-expectations instrument; the ten-year is growth plus term premium. So 2s10s is, roughly, the market’s view of long-run growth relative to where policy is now.',
        'Direction matters more than level, and the *way* it moves matters more than either. A bull steepening (two-year falling faster) is the market pricing cuts. A bear steepening (ten-year rising faster) is usually growth or supply. These have opposite implications for equities despite both being "steepening".',
        'For financials specifically, the spread is a decent proxy for the profitability of maturity transformation, though deposit betas and hedging programmes now intermediate that relationship far more than they did twenty years ago.',
      ],
      3: [
        'The spread conflates two separate risk premia. Decomposing both legs into expectations and term premium — the ten-year term premium is the larger and more volatile component — shows that most of the variation in 2s10s at cycle turning points comes from the two-year expectations component, not from term premium.',
        'As a recession signal it has a poor false-positive record on a short horizon and a decent one at twelve to eighteen months. The 2022–24 inversion, the longest on record, was followed by no recession on the historical timetable, which is a live argument that the relationship has weakened — plausibly because term premium was unusually compressed by a decade of balance-sheet expansion.',
        'Beware the sample size. There have been roughly eight clean observations since 1970. Any confident statistical claim about inversion is being made on single-digit degrees of freedom.',
      ],
    },
    whyYouCare: [
      'It is the fastest read on whether the market thinks policy is too tight.',
      'It moves bank and insurer earnings expectations directly.',
      'The transition from inverted to positive has historically been a more informative moment than the inversion itself.',
    ],
    relatedTopics: ['yield-curve', 'us10y'],
    relatedSeries: ['DGS10', 'DGS2'],
  },

  {
    id: 'free-cash-flow',
    title: 'Free Cash Flow',
    oneLine:
      'Cash from operations less the capital expenditure needed to sustain the business — what is actually available to owners and creditors.',
    levels: {
      1: [
        'A company reports profit, but profit includes accounting judgements. Free cash flow tries to get at the cash that is genuinely left over.',
        'Take the cash generated by operations, subtract what was spent on property, plant and equipment. What remains can pay dividends, buy back shares, repay debt, or fund acquisitions.',
        'A company can report profit for years without generating free cash flow. That is usually the more important fact.',
      ],
      2: [
        'The standard definition — operating cash flow less capital expenditure — makes no distinction between maintenance and growth capex. A business spending heavily to expand can show poor free cash flow while being in excellent health, and a business under-investing can flatter it. The filings do not split the two, so this is a judgement you make, not a number you look up.',
        'Working capital is the usual source of distortion. A quarter in which receivables and inventory fall releases cash and inflates free cash flow; the reverse consumes it. Look at free cash flow over a full cycle, or at least on a trailing twelve-month basis, before drawing conclusions.',
        'Stock-based compensation is added back in operating cash flow because it is non-cash. It is nonetheless a real cost to existing shareholders. Free cash flow before deducting it overstates what accrues to you, which is why buyback yield should be read net of dilution rather than gross.',
        'Compare free cash flow to net income. Persistent conversion far below 100% means earnings are accrual-heavy and deserve scrutiny. Persistent conversion far above it usually means large non-cash charges — often amortisation of acquired intangibles — and is worth understanding rather than celebrating.',
      ],
      3: [
        'For a leveraged company, distinguish free cash flow to the firm from free cash flow to equity. FCFF is unlevered — it is what the whole capital structure earns, and it is what you discount at WACC to get enterprise value. FCFE is after interest and net borrowing, and is discounted at the cost of equity. Mixing them is the most common valuation error there is.',
        'Capitalised software development, capitalised interest and capitalised content costs all move spending from the income statement to the cash-flow statement’s investing section. Each is defensible under the standards and each flatters operating cash flow relative to a company that expenses the same activity. Cross-company comparisons of operating cash flow are not reliable without checking this.',
        'Operating leases moved onto the balance sheet under ASC 842 and IFRS 16, but the cash-flow classification differs between the two regimes, which makes operating cash flow non-comparable across a US and an IFRS filer in lease-heavy industries. Retailers and airlines are the obvious cases.',
        'Acquisitions are the largest gap in the standard definition. A company that grows entirely by acquisition shows those payments in investing rather than in capex, so its free cash flow looks like that of an organic compounder. Adding acquisition spend to capex, at least for serial acquirers, is a more honest picture of what capital the business consumes.',
      ],
    },
    whyYouCare: [
      'It is the number that funds dividends, buybacks and debt repayment. Earnings are not.',
      'Its relationship to net income is the single most useful quality-of-earnings check available.',
      'Free cash flow yield is comparable across sectors in a way that P/E is not.',
    ],
    relatedTopics: ['fcf-yield', 'roic', 'accruals'],
  },

  {
    id: 'roic',
    title: 'Return on Invested Capital',
    oneLine:
      'After-tax operating profit divided by the capital the business employs — the cleanest measure of whether a company creates value.',
    levels: {
      1: [
        'A business takes in capital — from shareholders and lenders — and puts it to work. ROIC measures what it earns on that capital.',
        'If ROIC is above the cost of that capital, growth creates value. If it is below, growth destroys value. That is the whole idea.',
        'Consistently high ROIC usually indicates some durable advantage: a brand, a network, a cost position, a regulatory moat.',
      ],
      2: [
        'ROIC is NOPAT divided by invested capital. NOPAT is operating income after tax, which deliberately excludes interest — you want the return on all capital, not just equity, so the measure is not distorted by how the company is financed. That separation from ROE is the point.',
        'Invested capital is total debt plus equity less cash. Excluding excess cash matters: a company sitting on a large idle balance would otherwise show a depressed return on capital it is not actually using.',
        'Compare ROIC against the weighted average cost of capital, not against other companies’ ROIC. The spread is what tells you whether value is being created. A 12% ROIC business with an 8% WACC is creating more value than an 18% ROIC business with a 17% WACC.',
        'The trend matters at least as much as the level. Deteriorating ROIC in a high-return business is often the first sign that a competitive position is eroding, and it shows up before it reaches revenue.',
      ],
      3: [
        'Goodwill is the main definitional fork. ROIC including goodwill tells you what the company earned on all capital deployed, acquisitions included — the right measure for judging management’s capital allocation. ROIC excluding goodwill tells you the economics of the underlying operating business — the right measure for judging competitive position. Serial acquirers look very different under the two, and reporting one without saying which is a common way to mislead.',
        'Operating lease capitalisation materially changes invested capital in lease-heavy sectors. Post-IFRS 16 and ASC 842, right-of-use assets sit on the balance sheet, which raises invested capital and lowers reported ROIC relative to historical figures. Any long time series spanning 2019 has a discontinuity in it.',
        'Intangible-heavy businesses are systematically misrepresented. R&D and brand-building are expensed, so the asset they create never enters invested capital while the return it generates does enter NOPAT. A software company’s reported ROIC is therefore overstated relative to a manufacturer’s in a way that is an accounting artefact, not an economic fact. Capitalising and amortising R&D over its useful life produces a more comparable figure, and changes the ranking substantially.',
        'Use average invested capital across the period rather than the closing balance, particularly for a company that made a large acquisition mid-year — otherwise you divide a full year of profit by a balance sheet that only carried the assets for part of it.',
      ],
    },
    whyYouCare: [
      'It separates businesses that compound capital from businesses that merely consume it.',
      'ROIC above WACC is the precondition for growth being worth anything at all.',
      'Its trend is an early indicator of competitive erosion.',
    ],
    relatedTopics: ['free-cash-flow', 'net-debt-ebitda'],
  },

  {
    id: 'ev-ebitda',
    title: 'EV / EBITDA',
    oneLine:
      'Enterprise value divided by earnings before interest, tax, depreciation and amortisation — a capital-structure-neutral valuation multiple.',
    levels: {
      1: [
        'Enterprise value is what it would cost to buy the whole business: the equity plus the debt, less the cash that comes with it.',
        'EBITDA is a rough measure of operating cash generation before financing and accounting charges.',
        'The ratio says how many years of that cash generation you are paying for. Lower is cheaper, all else equal.',
      ],
      2: [
        'Its advantage over P/E is that it ignores capital structure. Two identical businesses with different debt loads have very different P/E ratios and similar EV/EBITDA, which makes it the right tool for comparing across a sector with varied balance sheets, and the standard in M&A and leveraged finance.',
        'Its weakness is that EBITDA ignores the capital the business must spend to keep operating. For a capital-intensive business — utilities, telecoms, semiconductor manufacturing — depreciation approximates a real ongoing cost, and excluding it flatters the multiple. EV/EBIT or EV/(EBITDA − capex) is more honest in those cases.',
        'Be careful what goes into enterprise value. Minority interests, preferred stock, pension deficits and operating-lease liabilities are all claims on the business. Omitting them understates EV and makes the multiple look cheaper than it is.',
        'Adjusted EBITDA deserves specific suspicion. Every add-back is management telling you which costs they consider unrepresentative. Recurring "one-off" restructuring charges, and stock compensation added back year after year, are the two to check first.',
      ],
      3: [
        'The multiple is a compressed DCF. For a stable business, EV/EBITDA is approximately (1 − tax) × (1 − capex/EBITDA) ÷ (WACC − g). Which shows what actually drives it: reinvestment intensity, cost of capital and growth. Two businesses trading at different multiples are usually differing on one of those three, not being mispriced.',
        'Cross-border comparison requires care. Differing tax regimes hit EBITDA-to-cash conversion differently, and EV/EBITDA does not adjust for tax at all, so it systematically favours high-tax-jurisdiction companies relative to a post-tax measure.',
        'For companies with large lease obligations, the post-IFRS 16 EBITDA includes the lease expense only as depreciation and interest, which raises EBITDA and lowers the multiple relative to pre-2019 figures — while the capitalised lease liability raises EV. The net effect differs by company, so historical comparisons across that boundary need restating.',
        'In a leveraged situation the multiple is also a solvency measure, not only a valuation one: debt covenants are typically written against net debt to EBITDA, so the same denominator is doing double duty and management has an incentive to define it generously.',
      ],
    },
    whyYouCare: [
      'It is the multiple an acquirer uses, so it is the one that matters for takeout value.',
      'It lets you compare companies with different leverage without adjusting anything.',
      'Its weaknesses tell you which sectors need a different multiple entirely.',
    ],
    relatedTopics: ['fcf-yield', 'net-debt-ebitda'],
  },

  {
    id: 'fcf-yield',
    title: 'Free Cash Flow Yield',
    oneLine:
      'Free cash flow divided by market capitalisation — the cash return on the price you pay.',
    levels: {
      1: [
        'If you bought the whole company at today’s price, this is the percentage of your purchase price it would generate in cash each year.',
        'It is directly comparable to a bond yield, which makes it one of the few equity metrics that means something against the alternative of just holding Treasuries.',
      ],
      2: [
        'Compare it to the ten-year Treasury yield. The difference is, crudely, the equity risk premium you are being paid for accepting business risk instead of government credit.',
        'On market cap it is a return to equity holders; on enterprise value it is the unlevered cash return on the whole business. The second is the right one for comparing across different balance sheets, and the one that does not flatter a heavily indebted company.',
        'A high yield is ambiguous. It can mean cheap, or it can mean the market expects the cash flow to fall. Cyclicals at the top of a cycle routinely show their highest free cash flow yields immediately before earnings collapse, which is the classic value trap.',
      ],
      3: [
        'Normalise before concluding anything. Use mid-cycle free cash flow for a cyclical, and strip working-capital swings and one-off tax settlements. A single year’s yield is close to meaningless for anything with an order book.',
        'For a growth company, reported free cash flow yield understates economics if growth capex and expensed customer acquisition are being funded out of current cash flow. Separating maintenance from growth spending changes the answer materially, and there is no disclosure that lets you do it precisely.',
        'Compare the yield to the company’s own history rather than to a peer. A business at the wide end of its ten-year range is a more defensible observation than one that screens cheap against a sector median composed of different business models.',
      ],
    },
    whyYouCare: [
      'It is the most direct comparison between an equity and a bond that exists.',
      'It sidesteps the accounting judgement embedded in earnings-based multiples.',
      'Its distance from its own history is a better cheapness signal than its absolute level.',
    ],
    relatedTopics: ['free-cash-flow', 'ev-ebitda', 'us10y'],
  },

  {
    id: 'accruals',
    title: 'Accrual Ratio and Earnings Quality',
    oneLine:
      'The gap between reported profit and cash generated, scaled by assets — a measure of how much of earnings is estimate rather than cash.',
    levels: {
      1: [
        'Accounting profit is not cash. The difference is accruals: revenue recognised before cash arrives, costs recognised before they are paid, and estimates of things like bad debts.',
        'Accruals are a normal and necessary part of accounting. Large and growing accruals are a signal to look closer.',
      ],
      2: [
        'The standard measure is net income less operating cash flow, divided by average total assets. Above roughly 5% is elevated; above 10% warrants a specific explanation.',
        'Sloan (1996) documented that firms with high accruals subsequently underperformed those with low accruals — the market appeared to weight the accrual component of earnings as heavily as the cash component, despite accruals being less persistent. The effect has weakened since publication, as documented anomalies tend to.',
        'Read it alongside the components. Receivables growing faster than revenue, inventory building ahead of sales, and capitalisation of costs a peer expenses are the three that most often explain a high ratio. Each has an innocent explanation and a worrying one, and the filing usually tells you which.',
      ],
      3: [
        'There are two constructions. The balance-sheet approach — the change in net operating assets — and the cash-flow approach, net income less operating cash flow less investing cash flow. They diverge in the presence of acquisitions and divestitures, because acquired working capital shows up as an accrual in the balance-sheet version without any earnings management having occurred. Hribar and Collins (2002) is the reference on why that matters.',
        'Discretionary accruals — the part not explained by normal business activity — are what the academic literature actually tests, via modified Jones-type models regressing total accruals on revenue change and gross PP&E. The residual is the estimate. The models have low power at the individual-firm level, and treating a single firm’s residual as evidence of manipulation is not supportable.',
        'In practice, use the ratio as a trigger for reading, not as a score. The useful sequence is: elevated accrual ratio, then which balance-sheet line absorbed it, then what management says about that line, then whether the explanation is consistent with what the same management said last year.',
      ],
    },
    whyYouCare: [
      'It is the fastest quantitative screen for earnings that are drifting away from cash.',
      'It points you at the specific balance-sheet line worth reading.',
      'Deterioration is usually visible in this ratio before it is visible in reported results.',
    ],
    relatedTopics: ['free-cash-flow'],
  },

  {
    id: 'net-debt-ebitda',
    title: 'Net Debt / EBITDA',
    oneLine:
      'Borrowings net of cash, divided by operating earnings — how many years of earnings it would take to repay the debt.',
    levels: {
      1: [
        'Add up the company’s debt, subtract its cash, and divide by annual operating earnings.',
        'A result of 2x means roughly two years of earnings would clear the borrowings. Lower is safer.',
        'What counts as high depends entirely on the industry: a utility with contracted revenue can carry far more than a semiconductor company.',
      ],
      2: [
        'This is the covenant metric. Credit agreements are typically written against it, so the level relative to the covenant threshold determines financial flexibility — and a company approaching its covenant loses the ability to act long before it loses the ability to pay.',
        'Use it with interest coverage. Leverage tells you the size of the obligation; coverage tells you whether current earnings service it. A company at 4x leverage with fixed-rate debt maturing in 2031 is in a different position from one at 3x with floating-rate debt maturing next year.',
        'The maturity wall is the thing that actually causes distress. Leverage is a stock measure and says nothing about timing. Always look at the maturity schedule alongside it.',
      ],
      3: [
        'Covenant definitions of EBITDA are negotiated, not GAAP. Credit agreements routinely permit add-backs for "run-rate synergies" and pro-forma adjustments that can add a full turn of headroom. Covenant leverage and reported leverage can differ substantially, and in a stressed situation it is the covenant definition that binds.',
        'Rating agencies adjust: capitalising operating leases, adding unfunded pension obligations, treating hybrid securities as part debt and part equity, and haircutting cash held in jurisdictions where repatriation is costly. Agency-adjusted leverage typically runs meaningfully above reported for industrials with defined-benefit schemes.',
        'Net-of-cash is a convention with a real weakness: it assumes cash is available to repay debt. Cash committed to working capital, trapped overseas, or required by regulation is not. For financials the ratio is not meaningful at all — leverage there is measured by regulatory capital ratios, because debt is an input to the business rather than a financing choice.',
      ],
    },
    whyYouCare: [
      'It determines financial flexibility, which determines what management can do in a downturn.',
      'It is the metric lenders actually enforce.',
      'Read with the maturity schedule, it tells you when a balance sheet becomes a problem.',
    ],
    relatedTopics: ['roic', 'ev-ebitda'],
  },

  {
    id: 'vix',
    title: 'VIX',
    oneLine:
      'The market’s expectation of S&P 500 volatility over the next thirty days, implied from index option prices and quoted in annualised percentage points.',
    levels: {
      1: [
        'The VIX is derived from what investors are paying for S&P 500 options. When they pay more for protection, the VIX rises.',
        'It is often called the fear gauge. It rises sharply when equities fall and drifts lower when they grind higher.',
        'A level around 13–15 is calm, above 20 is unsettled, above 30 is genuine stress.',
      ],
      2: [
        'It is an annualised number. To get the market’s implied move over the next month, divide by the square root of twelve — a VIX of 17 implies roughly a 4.9% one-standard-deviation move over thirty days.',
        'Implied volatility trades persistently above subsequent realised volatility. That variance risk premium is compensation for selling insurance, and it is why systematic volatility-selling strategies make money most of the time and lose catastrophically occasionally.',
        'The VIX is not tradable. Futures and ETPs on it track a rolling exposure, and in the usual upward-sloping term structure that roll costs money continuously. The tracking error between a long-VIX product and the index over any extended period is enormous, and is a feature of the instrument rather than a flaw in its construction.',
      ],
      3: [
        'The calculation is a variance swap replication: a weighted strip of out-of-the-money SPX puts and calls across two expiries, interpolated to a constant thirty days. It is model-free in the sense that it assumes no particular option-pricing model, but it does assume a continuum of strikes, and the discreteness of the strike grid introduces error that grows in fast markets.',
        'Because the strip is weighted by the inverse square of strike, deep out-of-the-money puts carry disproportionate weight. A bid for tail protection can lift the VIX materially with little change in at-the-money implied volatility. The index level and the skew are therefore telling you different things.',
        'The futures term structure is the more informative object. Contango is the normal state and reflects the variance risk premium; backwardation — front months above later ones — indicates immediate stress being priced rather than a general rise in expected volatility. The spread between the front two futures is a cleaner stress signal than the spot index.',
        'Dealer gamma positioning modulates realised volatility mechanically. When dealers are long gamma they hedge against the move, dampening realised volatility; short gamma forces them to trade with the move, amplifying it. This is why volatility can stay suppressed for extended periods and then gap.',
      ],
    },
    whyYouCare: [
      'It prices the cost of protecting a portfolio, which determines whether hedging is worth doing.',
      'Its term structure distinguishes acute stress from a general rise in expected volatility.',
      'Very low readings indicate cheap hedging, not absent risk.',
    ],
    relatedTopics: ['us10y'],
  },

  {
    id: 'core-pce',
    title: 'Core PCE',
    oneLine:
      'The personal consumption expenditures price index excluding food and energy — the inflation measure the FOMC targets.',
    levels: {
      1: [
        'It measures how fast prices are rising for the things households actually buy, leaving out food and energy because those are volatile and swamp the underlying trend.',
        'The Federal Reserve’s 2% target is defined on PCE, not CPI. That is why this series, rather than the more widely reported CPI, determines policy.',
      ],
      2: [
        'PCE typically runs a few tenths below CPI, for structural reasons rather than noise. Three differences: PCE uses a chained index that allows for substitution between goods as relative prices change; PCE has broader scope, including spending made on households’ behalf such as employer-paid healthcare; and the weights differ substantially, with shelter carrying roughly a third of CPI but under a fifth of PCE.',
        'Shelter is the largest single source of lag. Both indices measure rents using a survey that captures existing leases, so market rent turning points show up in the official data roughly nine to twelve months later. Reading current shelter inflation as current information is a common error.',
        'Supercore — core services excluding housing — is the series Federal Reserve officials have pointed to specifically, on the argument that it is the component most tied to wage costs and therefore most responsive to labour-market slack.',
      ],
      3: [
        'PCE is a Fisher ideal chained index; CPI is a modified Laspeyres with fixed weights updated periodically. The chaining accounts for most of the persistent wedge between them, conventionally about 0.3 percentage points a year.',
        'A substantial share of PCE is imputed rather than transacted. Owners’ equivalent rent is the largest example: the price homeowners are deemed to pay themselves, estimated from market rents. Financial services furnished without payment is another. These components are estimates of prices nobody paid, and they carry genuine measurement uncertainty.',
        'Revisions matter more than for CPI. PCE is constructed partly from CPI components and partly from producer price data, and is revised as source data arrives, including annual and comprehensive revisions that can change the recent trend by a couple of tenths. A first print is a provisional estimate.',
        'Trimmed-mean measures — the Dallas Fed’s trimmed-mean PCE and the Cleveland Fed’s median CPI — discard extreme components rather than fixed categories. They are usually better at identifying the persistent component than exclusion-based core, because the volatile category is not always food and energy.',
      ],
    },
    whyYouCare: [
      'It is the series the FOMC forecasts, so it determines the policy rate more directly than CPI does.',
      'Its gap to CPI is structural, not noise, and confusing them leads to wrong conclusions about policy.',
      'The shelter lag means the headline number describes the past more than the present.',
    ],
    relatedTopics: ['us10y'],
    relatedSeries: ['PCEPILFE', 'PCEPI', 'CPILFESL', 'CPIAUCSL'],
  },

  {
    id: 'dxy',
    title: 'The Dollar Index',
    oneLine:
      'The dollar measured against a basket of major currencies — a summary of global financial conditions.',
    levels: {
      1: [
        'The DXY tracks the dollar against six currencies, dominated by the euro. When it rises, the dollar is strengthening.',
        'A stronger dollar makes American exports less competitive and reduces the dollar value of overseas earnings for US multinationals.',
      ],
      2: [
        'Roughly 40% of S&P 500 revenue is earned abroad, so dollar strength is a mechanical translation headwind to reported revenue and earnings that has nothing to do with underlying demand. Companies guide in constant currency for this reason, and the gap between reported and constant-currency growth is worth tracking.',
        'The dollar is the funding currency for a large stock of emerging-market debt. Dollar strength tightens financial conditions globally without any central bank doing anything, which is why dollar rallies and EM stress arrive together.',
        'The DXY is euro-heavy and does not reflect US trade patterns. The Federal Reserve’s broad trade-weighted index is the better measure of economic effect; DXY is the better measure of what markets are quoting.',
      ],
      3: [
        'The mechanism runs through covered interest parity and its breakdown. Cross-currency basis — the deviation from CIP — widens under dollar funding stress, making hedged dollar assets more expensive for foreign investors and reducing foreign demand for Treasuries at the margin. Basis swap spreads are a cleaner stress indicator than the spot rate.',
        'Dollar strength is usually a symptom of rate differentials and relative growth rather than an independent force, and the direction of causation reverses depending on regime. In a risk-off episode the dollar strengthens as a safe haven; in a US-growth-outperformance episode it strengthens on rate differentials. The equity implications are opposite.',
        'Positioning is measurable and matters. CFTC Commitments of Traders data gives speculative positioning in dollar futures; extremes have historically preceded reversals, though with the usual caveats about a signal that everyone watches.',
      ],
    },
    whyYouCare: [
      'It translates directly into reported earnings for any company with overseas revenue.',
      'It is a global financial-conditions variable, not only an exchange rate.',
      'Its direction changes the relative attractiveness of domestic versus international exposure.',
    ],
    relatedSeries: ['DTWEXBGS', 'DXY'],
  },
]

export const TOPIC_BY_ID = new Map(TOPICS.map((t) => [t.id, t]))

/** Map a displayed metric or series onto its Teach Me topic. */
export const TOPIC_FOR_KEY: Record<string, string> = {
  US10Y: 'us10y',
  DGS10: 'us10y',
  DGS2: '2s10s',
  VIX: 'vix',
  DXY: 'dxy',
  PCEPILFE: 'core-pce',
  PCEPI: 'core-pce',
  CPILFESL: 'core-pce',
  CPIAUCSL: 'core-pce',
  '2s10s': '2s10s',
  '10y3m': 'yield-curve',
  '30y10y': 'yield-curve',
  curve: 'yield-curve',
  fcf: 'free-cash-flow',
  freeCashFlow: 'free-cash-flow',
  fcfYield: 'fcf-yield',
  roic: 'roic',
  evEbitda: 'ev-ebitda',
  netDebtEbitda: 'net-debt-ebitda',
  accrualRatio: 'accruals',
}
