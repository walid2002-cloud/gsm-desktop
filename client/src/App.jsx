import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import Login from './pages/Login';
import ForceChangePassword from './pages/ForceChangePassword';
import Shell from './layouts/Shell';
import SecDashboard from './pages/secretary/Dashboard';
import SecStudents from './pages/secretary/Students';
import SecPayments from './pages/secretary/Payments';
import SecAlerts from './pages/secretary/Alerts';
import SecCallList from './pages/secretary/CallListPage';
import SecReceipts from './pages/secretary/Receipts';
import AdmDashboard from './pages/admin/Dashboard';
import AdmTeachers from './pages/admin/Teachers';
import AdmStudents from './pages/admin/Students';
import AdmClassAnalytics from './pages/admin/ClassAnalytics';
import AdmSettings from './pages/admin/Settings';
import AdmFinances from './pages/admin/Finances';
import AdmLateStudents from './pages/admin/LateStudents';
import AdmTeachersPayrollPage from './pages/admin/TeachersPayrollPage';
import SalairesPage from './pages/admin/SalairesPage';
import ChargesPage from './pages/shared/ChargesPage';
import ProfsSuiviPage from './pages/shared/ProfsSuiviPage';
import CaissePage from './pages/shared/CaissePage';
import AbsencesPage from './pages/shared/AbsencesPage';
import { useI18n } from './i18n/LanguageContext';

function homeFor(role) {
  return role === 'SECRETAIRE' ? '/sec' : '/adm';
}

function Private({ role, children }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="login-wrap">Chargement…</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (user.must_change_password) return <Navigate to="/change-password" replace />;
  const allowed = role ? (Array.isArray(role) ? role : [role]) : null;
  if (allowed && !allowed.includes(user.role)) return <Navigate to={homeFor(user.role)} replace />;
  return children;
}

export default function App() {
  const { t } = useI18n();
  const { user } = useAuth();
  const associate = user?.role === 'ASSOCIE';
  const secLinks = [
    { to: '/sec', label: t('nav.home') },
    { to: '/sec/eleves', label: t('nav.students') },
    { to: '/sec/paiements', label: t('nav.payments') },
    { to: '/sec/profs', label: t('nav.profs') },
    { to: '/sec/alertes', label: t('nav.alerts'), badge: true },
    { to: '/sec/a-appeler', label: t('nav.toCall') },
    { to: '/sec/recus', label: t('nav.receipts') },
    { to: '/sec/caisse', label: t('nav.caisse') },
    { to: '/sec/charges', label: t('nav.charges') },
    { to: '/sec/absences', label: t('nav.absences') },
  ];
  const admLinks = associate
    ? [
        { to: '/adm', label: t('nav.home') },
        { to: '/adm/eleves', label: t('nav.students') },
        { to: '/adm/profs-suivi', label: t('nav.profs') },
        { to: '/adm/finances', label: t('nav.finances') },
        { to: '/adm/salaires', label: t('nav.salaries') },
        { to: '/adm/caisse', label: t('nav.caisse') },
      ]
    : [
        { to: '/adm', label: t('nav.home') },
        { to: '/adm/eleves', label: t('nav.students') },
        { to: '/adm/profs-suivi', label: t('nav.profs') },
        { to: '/adm/profs', label: t('nav.teachers') },
        { to: '/adm/classes', label: t('nav.classes') },
        { to: '/adm/salaires', label: t('nav.salaries') },
        { to: '/adm/finances', label: t('nav.finances') },
        { to: '/adm/caisse', label: t('nav.caisse') },
        { to: '/adm/charges', label: t('nav.charges') },
        { to: '/adm/absences', label: t('nav.absences') },
        { to: '/adm/parametres', label: t('nav.settings') },
      ];

  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/change-password" element={<ForceChangePassword />} />
      <Route
        path="/sec"
        element={
          <Private role="SECRETAIRE">
            <Shell
              title={t('secTitle')}
              subtitle={t('secSubtitle')}
              variant="secretary"
              links={secLinks}
            />
          </Private>
        }
      >
        <Route index element={<SecDashboard />} />
        <Route path="eleves" element={<SecStudents />} />
        <Route path="inscriptions" element={<Navigate to="/sec/eleves" replace />} />
        <Route path="paiements" element={<SecPayments />} />
        <Route path="profs" element={<ProfsSuiviPage />} />
        <Route path="alertes" element={<SecAlerts />} />
        <Route path="a-appeler" element={<SecCallList />} />
        <Route path="recus" element={<SecReceipts />} />
        <Route path="caisse" element={<CaissePage />} />
        <Route path="charges" element={<ChargesPage />} />
        <Route path="absences" element={<AbsencesPage />} />
      </Route>
      <Route
        path="/adm"
        element={
          <Private role={['ADMIN', 'ASSOCIE']}>
            <Shell title={t('adminTitle')} subtitle={t('adminSubtitle')} links={admLinks} />
          </Private>
        }
      >
        <Route index element={<AdmDashboard />} />
        <Route path="eleves-en-retard" element={<AdmLateStudents />} />
        <Route path="profs-a-regler" element={<AdmTeachersPayrollPage defaultView="remaining" />} />
        <Route path="profs-payes" element={<AdmTeachersPayrollPage defaultView="paid" />} />
        <Route path="paie-profs" element={<AdmTeachersPayrollPage defaultView="all" />} />
        <Route path="salaires" element={<SalairesPage />} />
        <Route path="eleves" element={<AdmStudents />} />
        <Route path="profs-suivi" element={<ProfsSuiviPage />} />
        <Route path="profs" element={<AdmTeachers />} />
        <Route path="classes" element={<AdmClassAnalytics />} />
        <Route path="finances" element={<AdmFinances />} />
        <Route path="caisse" element={<CaissePage />} />
        <Route path="charges" element={<ChargesPage />} />
        <Route path="absences" element={<AbsencesPage />} />
        <Route path="parametres" element={<AdmSettings />} />
        <Route path="paiements" element={<Navigate to="/adm/finances?tab=encaissements" replace />} />
        <Route path="finances/charges" element={<Navigate to="/adm/charges" replace />} />
        <Route path="paiement-profs" element={<Navigate to="/adm/profs?tab=paie" replace />} />
        <Route path="rapports" element={<Navigate to="/adm/finances?tab=rapports" replace />} />
        <Route path="matieres" element={<Navigate to="/adm/parametres?tab=classes" replace />} />
        <Route path="comptes" element={<Navigate to="/adm/parametres?tab=users" replace />} />
        <Route path="historique" element={<Navigate to="/adm/parametres?tab=journal" replace />} />
        <Route path="alertes" element={<Navigate to="/adm/finances?tab=encaissements" replace />} />
        <Route path="opportunites" element={<Navigate to="/adm/eleves" replace />} />
      </Route>
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  );
}
