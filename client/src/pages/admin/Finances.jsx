import React from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import EncaissementsPage from './EncaissementsPage';
import BilanPage from './BilanPage';
import ComparaisonPage from './ComparaisonPage';
import MonthlyClosurePage from './MonthlyClosurePage';
import DebtsPage from './DebtsPage';
import TeachersPayrollPage from './TeachersPayrollPage';
import AdmReports from './Reports';
import { useAuth } from '../../auth/AuthContext';
import { useI18n } from '../../i18n/LanguageContext';

const TABS = [
  { id: 'encaissements', labelKey: 'finances.collections' },
  { id: 'bilan', label: 'Bilan' },
  { id: 'comparaison', label: 'Comparaison' },
  { id: 'cloture', labelKey: 'finances.closure' },
  { id: 'dettes', labelKey: 'finances.debts' },
  { id: 'paie-prof', labelKey: 'finances.payroll' },
  { id: 'rapports', labelKey: 'finances.reports' },
];

const SUBTITLES = {
  encaissements: 'Encaissements mensuels par classe et historique.',
  bilan: 'Recettes cours, frais d’inscription séparés, salaires, charges et net du centre.',
  comparaison: 'Évolution des mois côte à côte.',
  cloture: 'Figez les montants du mois et contrôlez les corrections.',
  dettes: 'Dettes détaillées mois par mois, sans fusion des montants.',
  'paie-prof': 'Rémunérations dues et versements aux professeurs.',
  rapports: 'Exports et rapports imprimables.',
};

export default function AdmFinances() {
  const { t } = useI18n();
  const { user } = useAuth();
  const readOnly = user?.role === 'ASSOCIE';
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'encaissements';
  if (tab === 'charges') return <Navigate to="/adm/charges" replace />;

  return (
    <div>
      <div className="topbar">
        <div>
          <h2 style={{ margin: 0 }}>{t('nav.finances')}</h2>
          <p className="muted page-subtitle">{SUBTITLES[tab] || SUBTITLES.encaissements}</p>
        </div>
      </div>

      <div className="tab-bar">
        {TABS.filter((tabDef) => !readOnly || tabDef.id !== 'cloture').map((tabDef) => (
          <button
            key={tabDef.id}
            type="button"
            className={`tab-btn ${tab === tabDef.id ? 'active' : ''}`}
            onClick={() => setParams({ tab: tabDef.id })}
          >
            {tabDef.label || t(tabDef.labelKey)}
          </button>
        ))}
      </div>

      <div className="tab-panel">
        {tab === 'encaissements' && <EncaissementsPage />}
        {tab === 'bilan' && <BilanPage />}
        {tab === 'comparaison' && <ComparaisonPage />}
        {tab === 'cloture' && <MonthlyClosurePage />}
        {tab === 'dettes' && <DebtsPage />}
        {tab === 'paie-prof' && <TeachersPayrollPage defaultView="all" embedded />}
        {tab === 'rapports' && <AdmReports embedded />}
      </div>
    </div>
  );
}
