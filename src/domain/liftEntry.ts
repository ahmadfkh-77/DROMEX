import {
  concreteMatrixVariance, concreteNeededM3, concreteReferenceM3, describeConcreteVariance, liftConcreteVariance, parseQuantityM3,
  rocksOverLiftIssue, rocksRecorded, rocksUsedM3, validateRocksAgainstLift,
  type ConcreteCalculationMethod, type ConcreteVariance, type ConstructionLift, type LiftReconciliation, type VolumeSnapshot,
} from './wallConstructionLift';
import {formatCubicMetres} from './walls';

/**
 * DEC-602. What the lift screens show, worked out in one place without any React Native in it, so the
 * live sums, the lifts list and the totals can be tested with the numbers the Owner types.
 */

/** The Stone screen as it stands while typing. `calculatedM3` is null until the calculator has a complete result. */
export function stoneEntry(netLiftVolumeM3: number, quantityText: string, calculatedM3: number | null) {
  const typed = parseQuantityM3(quantityText, 'Final Stone quantity');
  const nothingEntered = typed.value == null && calculatedM3 == null;
  const rocksM3 = typed.issue || nothingEntered ? null : rocksUsedM3({actualStoneQuantityM3: typed.value, calculatedStoneVolumeM3: calculatedM3 ?? 0});
  return {quantityM3: typed.value, issue: typed.issue, rocksM3, tooMuchRock: rocksM3 != null && validateRocksAgainstLift(netLiftVolumeM3, rocksM3).length > 0};
}

/** The Concrete screen as it stands while typing. `independent` is null until its dimensions are complete. */
export function concreteEntry(lift: Pick<ConstructionLift, 'netLiftVolumeM3' | 'stonePhase'>, calculationMethod: ConcreteCalculationMethod, independent: VolumeSnapshot | null, quantityText: string) {
  const typed = parseQuantityM3(quantityText, 'Final Ready Mix quantity');
  const neededM3 = concreteNeededM3(lift);
  const halfTyped = calculationMethod === 'independent' && !independent;
  const referenceM3 = halfTyped ? null : concreteReferenceM3({...lift, concretePhase: {calculationMethod, independentCalculation: independent}});
  return {
    quantityM3: typed.value, issue: typed.issue, neededM3, referenceM3,
    // Six decimals is finer than any pour and never turns into a form like "3e-7" that the field cannot read back.
    useEstimatedText: String(Number(neededM3.toFixed(6))),
    variance: referenceM3 == null || typed.value == null ? null : concreteMatrixVariance(referenceM3, typed.value),
    tooMuchRock: rocksOverLiftIssue(lift) != null,
  };
}

/** One lift's Stone and concrete lines, the same in the lifts list and in the summary. */
export function liftMaterialText(lift: ConstructionLift): {stone: string; concrete: string; issue: string | null; variance: ConcreteVariance | null} {
  const {stonePhase, concretePhase} = lift;
  if (!rocksRecorded(stonePhase)) return {stone: 'Stone not recorded yet', concrete: 'Concrete not started', issue: null, variance: null};
  const actual = concretePhase?.actualReadyMixQuantityM3, neededM3 = concreteReferenceM3(lift);
  const independent = concretePhase?.calculationMethod === 'independent' && concretePhase.independentCalculation != null;
  const recorded = !concretePhase ? 'not started' : actual == null ? 'Ready Mix not recorded' : `Ready Mix ${formatCubicMetres(actual)}`;
  const calculator = stonePhase.actualStoneQuantityM3 != null && stonePhase.calculationSnapshot ? ` · calculator ${formatCubicMetres(stonePhase.calculatedStoneVolumeM3)}` : '';
  return {
    stone: `Stone ${formatCubicMetres(rocksUsedM3(stonePhase))}${calculator}`,
    concrete: neededM3 == null ? `Concrete ${recorded}` : `Concrete needed ${formatCubicMetres(neededM3)}${independent ? ' (calculated independently)' : ''} · ${recorded}`,
    issue: rocksOverLiftIssue(lift), variance: liftConcreteVariance(lift),
  };
}

const liftCount = (count: number) => `${count} lift${count === 1 ? '' : 's'}`;

/** The sentences under a foundation's or wall's totals. Pours over and under are kept apart, so two wrong pours never cancel into "Matches". */
export function liftTotalsText(totals: LiftReconciliation): {stillToPour: string | null; poured: string | null; withoutRocks: string | null; tooMuchRock: string | null} {
  const more = describeConcreteVariance({varianceM3: totals.pouredMoreM3, direction: 'over'}), less = describeConcreteVariance({varianceM3: -totals.pouredLessM3, direction: 'under'});
  const difference = totals.liftsPouredMore && totals.liftsPouredLess ? `${more} on ${liftCount(totals.liftsPouredMore)}, ${less} on ${liftCount(totals.liftsPouredLess)}`
    : totals.liftsPouredMore ? more : totals.liftsPouredLess ? less : 'Matches';
  const one = totals.liftsWithTooMuchRock === 1;
  return {
    stillToPour: totals.totalStillToPourM3 > 0 ? `Still to pour: ${formatCubicMetres(totals.totalStillToPourM3)}` : null,
    poured: totals.liftsCompared ? `Poured lifts: ${difference}` : null,
    withoutRocks: totals.liftsWithoutRocks ? `${liftCount(totals.liftsWithoutRocks)} with no Stone recorded ${totals.liftsWithoutRocks === 1 ? 'is' : 'are'} not included in the concrete needed.` : null,
    tooMuchRock: totals.liftsWithTooMuchRock ? `${liftCount(totals.liftsWithTooMuchRock)} ${one ? 'holds more Stone than its own volume and is' : 'hold more Stone than their own volume and are'} not included in the concrete needed. Correct the Stone or the lift volume.` : null,
  };
}

/** Why some lifts are missing from a printed "concrete needed" total; empty when every lift is in it. */
export const liftsLeftOut = (totals: LiftReconciliation): string[] => { const {withoutRocks, tooMuchRock} = liftTotalsText(totals); return [withoutRocks, tooMuchRock].flatMap(note => note ?? []); };
