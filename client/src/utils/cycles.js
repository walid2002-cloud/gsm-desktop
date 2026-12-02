export const SCHOOL_CYCLES = ['primaire', 'college', 'lycee'];
export const INDEPENDENT_CYCLE = 'independant';
export const CYCLE_ORDER = ['lycee', 'college', 'primaire', INDEPENDENT_CYCLE];

export const CYCLE_LABELS = {
  primaire: 'Primaire',
  college: 'Collège',
  lycee: 'Lycée',
  independant: 'Cours indépendants',
};

export function isIndependentLevel(level) {
  if (!level) return false;
  return level.cycle === INDEPENDENT_CYCLE || level.name === 'Communication';
}

export function displayCycle(level) {
  if (!level) return '';
  if (isIndependentLevel(level)) return INDEPENDENT_CYCLE;
  return level.cycle;
}

export function cycleLabel(cycle) {
  return CYCLE_LABELS[cycle] || cycle || '—';
}

export function groupLevelsByCycle(levels) {
  const map = { lycee: [], college: [], primaire: [], independant: [] };
  for (const l of levels || []) {
    const cycle = displayCycle(l);
    if (!map[cycle]) map[cycle] = [];
    map[cycle].push(l);
  }
  return map;
}

export function levelsGroupedForSelect(levels) {
  const grouped = groupLevelsByCycle(levels);
  return CYCLE_ORDER.map((cycle) => ({
    cycle,
    label: CYCLE_LABELS[cycle],
    levels: grouped[cycle] || [],
  })).filter((g) => g.levels.length);
}

export function formatCycleLevel(level) {
  if (!level) return '';
  return `${cycleLabel(displayCycle(level))} — ${level.name}`;
}
