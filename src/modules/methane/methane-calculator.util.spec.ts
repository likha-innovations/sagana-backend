import {
  calculateMethaneAvoided,
  getMethaneFactors,
} from './methane-calculator.util';

describe('methane-calculator.util', () => {
  it('returns IPCC Tier 1 managed landfill factors by default', () => {
    const factors = getMethaneFactors();

    expect(factors).toEqual({
      doc: 0.15,
      docf: 0.5,
      mcf: 1,
      f: 0.5,
      molecularWeightRatio: 1.3333,
      ox: 0.1,
      efLandfill: 0.045,
      efCompost: 0.004,
      netCh4Factor: 0.041,
      gwp100: 27.2,
      netCo2eFactor: 1.1152,
    });
  });

  it('returns unmanaged dumpsite factors when requested', () => {
    const factors = getMethaneFactors('unmanaged_dumpsite');

    expect(factors.mcf).toBe(0.8);
    expect(factors.ox).toBe(0);
    expect(factors.efLandfill).toBe(0.04);
    expect(factors.netCh4Factor).toBe(0.036);
    expect(factors.netCo2eFactor).toBe(0.9792);
  });

  it('matches the IPCC worked example for 50 kg greens (managed landfill)', () => {
    expect(calculateMethaneAvoided(50, 'managed_landfill')).toEqual({
      greensWeightKg: 50,
      avoidedCh4Kg: 2.05,
      avoidedCo2eKg: 55.76,
    });
  });

  it('calculates 50 kg greens under unmanaged dumpsite baseline', () => {
    expect(calculateMethaneAvoided(50, 'unmanaged_dumpsite')).toEqual({
      greensWeightKg: 50,
      avoidedCh4Kg: 1.8,
      avoidedCo2eKg: 48.96,
    });
  });

  it('clamps zero, negative, and non-finite inputs to 0', () => {
    expect(calculateMethaneAvoided(0)).toEqual({
      greensWeightKg: 0,
      avoidedCh4Kg: 0,
      avoidedCo2eKg: 0,
    });
    expect(calculateMethaneAvoided(-12.5)).toEqual({
      greensWeightKg: 0,
      avoidedCh4Kg: 0,
      avoidedCo2eKg: 0,
    });
    expect(calculateMethaneAvoided(Number.NaN)).toEqual({
      greensWeightKg: 0,
      avoidedCh4Kg: 0,
      avoidedCo2eKg: 0,
    });
  });
});
