
/* Pages chargées à la demande (le premier affichage télécharge moins de code). */
export const pageLoaders = {
  SecStudents: () => import('./pages/secretary/Students'),
  SecPayments: () => import('./pages/secretary/Payments'),
  SecAlerts: () => import('./pages/secretary/Alerts'),
  SecCallList: () => import('./pages/secretary/CallListPage'),
  SecReceipts: () => import('./pages/secretary/Receipts'),
  AdmTeachers: () => import('./pages/admin/Teachers'),
  AdmStudents: () => import('./pages/admin/Students'),
  AdmClassAnalytics: () => import('./pages/admin/ClassAnalytics'),
  AdmSettings: () => import('./pages/admin/Settings'),
  AdmFinances: () => import('./pages/admin/Finances'),
  AdmLateStudents: () => import('./pages/admin/LateStudents'),
  AdmTeachersPayrollPage: () => import('./pages/admin/TeachersPayrollPage'),
  SalairesPage: () => import('./pages/admin/SalairesPage'),
  ChargesPage: () => import('./pages/shared/ChargesPage'),
  ProfsSuiviPage: () => import('./pages/shared/ProfsSuiviPage'),
  AbsencesPage: () => import('./pages/shared/AbsencesPage'),
};

/** Une fois l'appli affichée, on précharge les autres pages en tâche de fond : la navigation reste instantanée. */
export function prefetchPages() {
  const run = () => Object.values(pageLoaders).forEach((load) => load().catch(() => {}));
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 4000 });
  else setTimeout(run, 2500);
}
