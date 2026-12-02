/** Cycles scolaires + cours indépendants (Communication). */

const SCHOOL_CYCLES = ['primaire', 'college', 'lycee'];
const INDEPENDENT_CYCLE = 'independant';
const CYCLE_ORDER = ['lycee', 'college', 'primaire', INDEPENDENT_CYCLE];

const CYCLE_LABELS = {
  primaire: 'Primaire',
  college: 'Collège',
  lycee: 'Lycée',
  independant: 'Cours indépendants',
};

const INDEPENDENT_LEVEL_NAMES = ['Communication'];

function isIndependentLevelName(name) {
  return INDEPENDENT_LEVEL_NAMES.includes(String(name || '').trim());
}

function isIndependentLevel(level) {
  if (!level) return false;
  return level.cycle === INDEPENDENT_CYCLE || isIndependentLevelName(level.name);
}

function displayCycle(level) {
  if (!level) return '';
  if (isIndependentLevel(level)) return INDEPENDENT_CYCLE;
  return level.cycle;
}

function cycleLabel(cycle) {
  return CYCLE_LABELS[cycle] || cycle || '—';
}

function emptyCycleBuckets() {
  return { primaire: [], college: [], lycee: [], independant: [] };
}

module.exports = {
  SCHOOL_CYCLES,
  INDEPENDENT_CYCLE,
  CYCLE_ORDER,
  CYCLE_LABELS,
  INDEPENDENT_LEVEL_NAMES,
  isIndependentLevelName,
  isIndependentLevel,
  displayCycle,
  cycleLabel,
  emptyCycleBuckets,
};
