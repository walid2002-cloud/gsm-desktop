import React from 'react';
import Modal from '../shared/Modal';
import BackButton from '../shared/BackButton';
import { PAY_LABEL, badgeClassForPayment } from '../shared/constants';
import { formatDateFr, latePaymentReminderMessage, openWhatsApp } from '../../utils/whatsapp';
import StudentSubjectsPanel from './StudentSubjectsPanel';
import ReportActions from '../shared/ReportActions';
import { buildStudentReportPath } from '../../utils/reportPdf';
import { detectFormulaFromSubscription } from '../../logic/formulas';
import StudentId from '../../components/ui/StudentId';

export default function AdminStudentDetailModal({
  detail,
  onClose,
  onBack,
  showBack,
  onEdit,
  onArchive,
  onDelete,
  onWhatsAppSubject,
  onCreateEnrollment,
  onAddSubjectToEnrollment,
  onRefreshDetail,
}) {
  if (!detail?.student) return null;

  const student = detail.student;
  const activeSub = (detail.subscriptions || []).find((s) => s.status === 'active');
  const lastPayment = activeSub?.payments?.[0];
  const detectedFormula = activeSub
    ? detectFormulaFromSubscription(
        activeSub,
        (activeSub.subject_lines || []).map((l) => l.subject_name)
      )
    : null;

  return (
    <Modal wide title={<>{student.full_name} <StudentId id={student.id} levelName={student.level_name} /></>} onClose={onClose}>
      {showBack && onBack && (
        <div className="nav-back-row nav-back-row-in-modal">
          <BackButton onClick={onBack} ariaLabel={`Retour à ${student.level_name || 'la classe'}`} />
        </div>
      )}
      <section className="profile-block">
        <h4>Identité</h4>
        <div className="detail-grid">
          <div>
            <span className="muted">Téléphone</span><br />
            {student.student_phone || student.parent_phone || '—'}
            {(student.student_phone || student.parent_phone) && (
              <div style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className="btn secondary btn-sm btn-whatsapp"
                  onClick={() =>
                    openWhatsApp(
                      student.student_phone || student.parent_phone,
                      latePaymentReminderMessage(student.full_name, activeSub?.remaining_amount, activeSub?.due_date)
                    )
                  }
                >
                  WhatsApp
                </button>
              </div>
            )}
          </div>
          <div>
            <span className="muted">Niveau</span><br />
            {student.level_name}
            {student.notes ? ` · ${student.notes}` : ''}
          </div>
          <div><span className="muted">Statut</span><br />{student.status}</div>
          <div><span className="muted">Entrée</span><br />{formatDateFr(student.enrollment_date || student.created_at)}</div>
        </div>
      </section>

      <section className="profile-block">
        <h4>Inscription</h4>
        {activeSub ? (
          <>
            {detectedFormula && (
              <p style={{ marginTop: 0 }}>
                <span className="badge info">{detectedFormula.displayLabel || detectedFormula.label}</span>
              </p>
            )}
            <p><strong>{Number(activeSub.total_price).toFixed(0)} DH / mois</strong></p>
            <p>Prochaine échéance : {formatDateFr(activeSub.due_date)}</p>
            <p>
              Statut :{' '}
              <span className={`badge ${badgeClassForPayment(activeSub.payment_status)}`}>
                {PAY_LABEL[activeSub.payment_status]}
              </span>
            </p>
            <ul className="subject-list">
              {(activeSub.subject_lines || []).map((l) => (
                <li key={l.subject_id}>{l.subject_name}</li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <p className="muted">Pas encore inscrit.</p>
            {onCreateEnrollment && (
              <button type="button" className="btn btn-sm" onClick={() => onCreateEnrollment(student)}>
                Créer inscription
              </button>
            )}
          </>
        )}
      </section>

      {activeSub && (
        <section className="profile-block">
          <h4>Paiements</h4>
          <p>
            Dernier paiement :{' '}
            {lastPayment
              ? `${formatDateFr(lastPayment.payment_date)} — ${Number(lastPayment.amount).toFixed(0)} DH`
              : '—'}
          </p>
          {(activeSub.payments || []).length > 0 && (
            <table className="table table-simple">
              <thead><tr><th>Date</th><th>Montant</th></tr></thead>
              <tbody>
                {(activeSub.payments || []).slice(0, 8).map((p) => (
                  <tr key={p.id}>
                    <td>{formatDateFr(p.payment_date)}</td>
                    <td>{Number(p.amount).toFixed(0)} DH</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      {detail.subjectAnalysis && (
        <StudentSubjectsPanel
          analysis={detail.subjectAnalysis}
          studentId={student.id}
          activeSubscriptionId={detail.subjectAnalysis.active_subscription_id}
          onWhatsApp={onWhatsAppSubject}
          onAddToEnrollment={onAddSubjectToEnrollment}
          onRefresh={onRefreshDetail}
        />
      )}

      {activeSub && (
        <section className="profile-block">
          <h4>Finances admin</h4>
          <table className="table table-simple">
            <thead>
              <tr>
                <th>Matière</th>
                <th>Professeur</th>
                <th>%</th>
                <th>Part prof</th>
                <th>Part école</th>
              </tr>
            </thead>
            <tbody>
              {(activeSub.subject_lines || []).map((ln) => (
                <tr key={ln.id}>
                  <td>{ln.subject_name}</td>
                  <td>{ln.teacher_name || '—'}</td>
                  <td>{ln.teacher_percentage != null ? `${ln.teacher_percentage}%` : '—'}</td>
                  <td>{ln.teacher_amount != null ? `${Number(ln.teacher_amount).toFixed(0)} DH` : '—'}</td>
                  <td>{ln.school_amount != null ? `${Number(ln.school_amount).toFixed(0)} DH` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <div className="profile-footer">
        <ReportActions apiPath={buildStudentReportPath(student.id)} />
        {onEdit && (
          <button type="button" className="btn secondary" onClick={() => onEdit(student)}>
            Modifier l’élève
          </button>
        )}
        {onArchive && (
          <button type="button" className="btn danger-outline" onClick={() => onArchive(student)}>
            Archiver
          </button>
        )}
        {onDelete}
      </div>
    </Modal>
  );
}
