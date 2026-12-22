import { describe, expect, it } from 'vite-plus/test'
import { calculateAchievement, calculateToleranceBudget, evaluateBudget, judgementLoss } from '../tolerance'

// Base score 500·500 + 50·1000 + 50·1500 + 20·2500 = 425,000; one TAP GREAT loses 100 / 425,000 = 0.0235294%
const counts = { tap: 500, hold: 50, slide: 50, touch: 0, break: 20 }
const byJudgement = (budget: ReturnType<typeof calculateToleranceBudget>, type: string, judgement: string) =>
  budget.rows.find((row) => row.type === type)!.judgements.find((j) => j.judgement === judgement)!

describe('tolerance budget', () => {
  const budget = calculateToleranceBudget(counts, 100.5)

  it('states the margin once, in % and in TAP GREATs', () => {
    expect(budget.allowedLoss).toBeCloseTo(0.5, 10)
    expect(budget.tapGreatLoss).toBeCloseTo((100 / 425000) * 100, 10)
    expect(budget.inTapGreats).toBeCloseTo(21.25, 10)
  })

  it('prices regular judgements with the DX weights (TAP/TOUCH 1, HOLD 2, SLIDE 3; GREAT 20%, GOOD 50%, MISS 100%)', () => {
    expect(byJudgement(budget, 'tap', 'great').inTapGreats).toBeCloseTo(1)
    expect(byJudgement(budget, 'tap', 'good').inTapGreats).toBeCloseTo(2.5)
    expect(byJudgement(budget, 'tap', 'miss').inTapGreats).toBeCloseTo(5)
    expect(byJudgement(budget, 'hold', 'great').inTapGreats).toBeCloseTo(2)
    expect(byJudgement(budget, 'hold', 'miss').inTapGreats).toBeCloseTo(10)
    expect(byJudgement(budget, 'slide', 'good').inTapGreats).toBeCloseTo(7.5)
    expect(byJudgement(budget, 'slide', 'miss').inTapGreats).toBeCloseTo(15)
    expect(judgementLoss({ ...counts, touch: 10 }, 'touch', 'great')).toBeCloseTo(
      judgementLoss({ ...counts, touch: 10 }, 'tap', 'great'),
    )
  })

  it('prices BREAK judgements as base score plus their share of the 1% bonus', () => {
    // 50落: only a quarter of one BREAK's bonus share (1% / 20 BREAKs)
    expect(byJudgement(budget, 'break', 'perfect50').loss).toBeCloseTo(0.25 / 20, 10)
    expect(byJudgement(budget, 'break', 'perfect100').loss).toBeCloseTo(0.5 / 20, 10)
    // GREAT at its lowest tier: 1250 of 2500 base, 40% bonus kept
    expect(byJudgement(budget, 'break', 'great').loss).toBeCloseTo((1250 / 425000) * 100 + 0.6 / 20, 10)
    expect(byJudgement(budget, 'break', 'good').loss).toBeCloseTo((1500 / 425000) * 100 + 0.7 / 20, 10)
    expect(byJudgement(budget, 'break', 'miss').loss).toBeCloseTo((2500 / 425000) * 100 + 1 / 20, 10)
  })

  it('gives each "only this judgement" cap, and flags when the cap is every note', () => {
    expect(byJudgement(budget, 'tap', 'great')).toMatchObject({ soloMax: 21, soloAll: false })
    expect(byJudgement(budget, 'hold', 'great')).toMatchObject({ soloMax: 10, soloAll: false })
    expect(byJudgement(budget, 'slide', 'miss')).toMatchObject({ soloMax: 1, soloAll: false })
    expect(byJudgement(budget, 'break', 'great')).toMatchObject({ soloMax: 1, soloAll: false })
    expect(byJudgement(budget, 'break', 'miss')).toMatchObject({ soloMax: 0, soloAll: false })
    // Every BREAK can be a 50落 or a 100落 and 100.5% still holds: 20 × 0.025% = 0.5% exactly
    expect(byJudgement(budget, 'break', 'perfect50')).toMatchObject({ soloMax: 20, soloAll: true })
    expect(byJudgement(budget, 'break', 'perfect100')).toMatchObject({ soloMax: 20, soloAll: true })
  })

  it('agrees with the game at each solo cap and one past it', () => {
    const cells = budget.rows.flatMap((row) => row.judgements.map((j) => ({ type: row.type, ...j })))
    for (const { type, judgement, soloMax } of cells) {
      expect(evaluateBudget(counts, 100.5, { [type]: { [judgement]: soloMax } }).pass, `${type} ${judgement}`).toBe(
        true,
      )
    }
    const capped = cells.filter((cell) => !cell.soloAll)
    expect(capped.length).toBeGreaterThan(0)
    for (const { type, judgement, soloMax } of capped) {
      expect(evaluateBudget(counts, 100.5, { [type]: { [judgement]: soloMax + 1 } }).pass, `${type} ${judgement}`).toBe(
        false,
      )
    }
  })

  it('never overstates a result whose BREAK PERFECTs are all entered as 100落, the tier the result screen hides', () => {
    const achievementOf = (perfect50: number, perfect100: number) =>
      evaluateBudget(counts, 100.5, { tap: { great: 10 }, break: { perfect50, perfect100 } }).achievement
    const perfects = 8
    const worst = achievementOf(0, perfects)
    const splits = Array.from({ length: perfects + 1 }, (_, perfect50) =>
      achievementOf(perfect50, perfects - perfect50),
    )
    expect(Math.min(...splits)).toBe(worst)
    expect(Math.max(...splits)).toBeGreaterThan(worst)
  })

  it('leaves the verdict open while the grades the result screen hides could still reach the target', () => {
    // 20 TAP GREATs leave 0.0294%: two 100落 cost 0.05%, two 50落 0.025%
    const unsplit = evaluateBudget(counts, 100.5, { tap: { great: 20 }, break: { perfect100: 2 } })
    expect(unsplit.pass).toBe(false)
    expect(unsplit.achievementAtBest).toBe(
      calculateAchievement(counts, { great: { tap: 20 }, break: { perfect50: 2 } }),
    )
    expect(unsplit.achievementAtBest).toBeGreaterThanOrEqual(100.5)

    // One BREAK GREAT costs 0.3241% at 1250 and 0.1476% at 2000
    expect(evaluateBudget(counts, 100.5, { tap: { great: 10 }, break: { great: 1 } }).achievementAtBest).toBe(
      calculateAchievement(counts, { great: { tap: 10 }, break: { great: 1 } }),
    )
  })

  it('gives a certain verdict when the split is known or no grade could change it', () => {
    const atBest = (picks: Parameters<typeof evaluateBudget>[2]) =>
      evaluateBudget(counts, 100.5, picks).achievementAtBest
    // The player entered both tiers, so the 100落 are 100落
    expect(atBest({ tap: { great: 20 }, break: { perfect50: 1, perfect100: 1 } })).toBeNull()
    expect(atBest({ tap: { great: 22 } })).toBeNull()
    expect(atBest({ tap: { great: 40 }, break: { perfect100: 2 } })).toBeNull()
    expect(atBest({ tap: { great: 1 }, break: { perfect100: 1 } })).toBeNull()
  })

  it('evaluates a mixed combination (hand-checked in the PR that added the budget)', () => {
    // 10 TAP GREAT + 1 HOLD GOOD + 4 BREAK 50落
    const result = evaluateBudget(counts, 100.5, { tap: { great: 10 }, hold: { good: 1 }, break: { perfect50: 4 } })
    // Base kept: 425,000 - 10·100 - 500 = 423,500 → 99.6470588%; bonus kept: 1 - 4·0.25/20 = 0.95%
    expect(result.achievement).toBe(100.597)
    expect(result.usedLoss).toBeCloseTo(10 * (100 / 4250) + 500 / 4250 + 4 * 0.0125, 10)
    expect(result.remainingLoss).toBeCloseTo(0.5 - result.usedLoss, 10)
    expect(result.pass).toBe(true)
    expect(calculateAchievement(counts, { great: { tap: 10 }, good: { hold: 1 }, break: { perfect50: 4 } })).toBe(
      100.597,
    )
  })

  it('fails a combination that each judgement alone would pass', () => {
    // 21 TAP GREAT alone passes; adding one 100落 tips it over
    expect(evaluateBudget(counts, 100.5, { tap: { great: 21 } }).pass).toBe(true)
    const both = evaluateBudget(counts, 100.5, { tap: { great: 21 }, break: { perfect100: 1 } })
    expect(both.pass).toBe(false)
    expect(both.remainingLoss).toBeLessThan(0)
  })

  it('handles a chart without BREAKs and the 101% target', () => {
    const noBreak = calculateToleranceBudget({ ...counts, break: 0 }, 100.5)
    expect(noBreak.rows.some((row) => row.type === 'break')).toBe(false)
    const perfect = calculateToleranceBudget(counts, 101)
    expect(perfect.inTapGreats).toBe(0)
    expect(byJudgement(perfect, 'break', 'perfect50')).toMatchObject({ soloMax: 0, soloAll: false })
  })

  it('hand-checked: 10 TAP GREAT + 1 HOLD GOOD + 4 BREAK 50落 clears 100.5%, a second HOLD GOOD does not', () => {
    // Lost base 10·100 + 1·500 = 1,500 → 0.352941%; lost bonus 4 · 0.25 / 20 = 0.05%
    // 101 − 0.352941 − 0.05 = 100.597058 → the game shows 100.5970%, 0.097058% (4.12 TAP GREATs) left
    const pass = evaluateBudget(counts, 100.5, { tap: { great: 10 }, hold: { good: 1 }, break: { perfect50: 4 } })
    expect(pass.achievement).toBe(100.597)
    expect(pass.pass).toBe(true)
    expect(pass.remainingLoss / judgementLoss(counts, 'tap', 'great')).toBeCloseTo(4.125, 3)
    expect(evaluateBudget(counts, 100.5, { tap: { great: 14 }, hold: { good: 1 }, break: { perfect50: 4 } }).pass).toBe(
      true,
    )
    expect(evaluateBudget(counts, 100.5, { tap: { great: 15 }, hold: { good: 1 }, break: { perfect50: 4 } }).pass).toBe(
      false,
    )
    const fail = evaluateBudget(counts, 100.5, { tap: { great: 10 }, hold: { good: 2 }, break: { perfect50: 4 } })
    expect(fail.achievement).toBe(100.4794)
    expect(fail.pass).toBe(false)
  })
})