export type DisposalBaseline = 'managed_landfill' | 'unmanaged_dumpsite';

export const IPCC_DEFAULTS = {
  doc: 0.15,
  docf: 0.5,
  f: 0.5,
  molecularWeightRatio: 16 / 12,
  efCompost: 0.004,
  gwp100: 27.2,
} as const;

export const DISPOSAL_BASELINES = {
  managed_landfill: { mcf: 1.0, ox: 0.1 },
  unmanaged_dumpsite: { mcf: 0.8, ox: 0 },
} as const;

export interface MethaneFactors {
  doc: number;
  docf: number;
  mcf: number;
  f: number;
  molecularWeightRatio: number;
  ox: number;
  efLandfill: number;
  efCompost: number;
  netCh4Factor: number;
  gwp100: number;
  netCo2eFactor: number;
}

export interface MethaneAvoidedResult {
  greensWeightKg: number;
  avoidedCh4Kg: number;
  avoidedCo2eKg: number;
}

export function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function getMethaneFactors(
  baseline: DisposalBaseline = 'managed_landfill',
): MethaneFactors {
  const { mcf, ox } = DISPOSAL_BASELINES[baseline];
  const { doc, docf, f, molecularWeightRatio, efCompost, gwp100 } =
    IPCC_DEFAULTS;

  const efLandfill = roundTo(
    doc * docf * mcf * f * molecularWeightRatio * (1 - ox),
    6,
  );
  const netCh4Factor = roundTo(efLandfill - efCompost, 6);
  const netCo2eFactor = roundTo(netCh4Factor * gwp100, 6);

  return {
    doc,
    docf,
    mcf,
    f,
    molecularWeightRatio: roundTo(molecularWeightRatio, 4),
    ox,
    efLandfill,
    efCompost,
    netCh4Factor,
    gwp100,
    netCo2eFactor,
  };
}

export function calculateMethaneAvoided(
  greensWeightKg: number,
  baseline: DisposalBaseline = 'managed_landfill',
): MethaneAvoidedResult {
  const safeGreensKg =
    Number.isFinite(greensWeightKg) && greensWeightKg > 0 ? greensWeightKg : 0;
  const factors = getMethaneFactors(baseline);

  return {
    greensWeightKg: roundTo(safeGreensKg, 4),
    avoidedCh4Kg: roundTo(safeGreensKg * factors.netCh4Factor, 4),
    avoidedCo2eKg: roundTo(safeGreensKg * factors.netCo2eFactor, 4),
  };
}
