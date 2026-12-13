import React from 'react';
import { formatDateFr } from '../../utils/whatsapp';
import { formatMoney, formatMoneyExact } from '../../utils/format';
import StudentId from '../../components/ui/StudentId';

function phoneLine(st) {
  const phone = st.phone || st.student_phone;
  return <div className="muted">{phone || 'Sans numéro'}</div>;
}

function Empty({ colSpan, children }) {
  return (
    <tr>
      <td colSpan={colSpan} className="empty-state">
        {children}
      </td>
    </tr>
  );
}

export default function ClassPaymentTables({
  paid = [],
  unpaid = [],
  overdue = [],
  renderPaidActions,
  renderUnpaidActions,
  renderOverdueActions,
  renderNameExtra,
  showTeacherShare = false,
}) {
  const money = showTeacherShare ? formatMoneyExact : formatMoney;
  return (
    <div className="payment-tracking">
      <section className="payment-tracking-section">
        <h4>Élèves qui ont payé ({paid.length})</h4>
        <div className="card table-card">
          <table className="table table-simple">
            <thead>
              <tr>
                <th>Nom</th>
                <th>Montant payé</th>
                {showTeacherShare ? <th>Part professeur</th> : null}
                <th>Date du paiement</th>
                {renderPaidActions ? <th>Action</th> : null}
              </tr>
            </thead>
            <tbody>
              {paid.length === 0 && (
                <Empty colSpan={(showTeacherShare ? 4 : 3) + (renderPaidActions ? 1 : 0)}>Aucun paiement pour ce mois.</Empty>
              )}
              {paid.map((st) => (
                <tr key={st.student_id || st.full_name}>
                  <td>
                    <div className="student-cell-name">{st.full_name} <StudentId id={st.student_id} /></div>
                    {phoneLine(st)}
                    {renderNameExtra ? renderNameExtra(st) : null}
                  </td>
                  <td>{money(st.paid_amount ?? st.paid_this_month)}</td>
                  {showTeacherShare ? <td>{money(st.teacher_share)}</td> : null}
                  <td>{st.payment_date ? formatDateFr(st.payment_date) : '—'}</td>
                  {renderPaidActions ? <td>{renderPaidActions(st)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="payment-tracking-section">
        <h4>Élèves qui n’ont pas encore payé ({unpaid.length})</h4>
        <div className="card table-card">
          <table className="table table-simple">
            <thead>
              <tr>
                <th>Nom</th>
                <th>Montant dû</th>
                <th>Date d’échéance</th>
                {renderUnpaidActions ? <th>Action</th> : null}
              </tr>
            </thead>
            <tbody>
              {unpaid.length === 0 && (
                <Empty colSpan={renderUnpaidActions ? 4 : 3}>Personne dans cette liste pour ce mois.</Empty>
              )}
              {unpaid.map((st) => (
                <tr key={st.student_id || st.full_name}>
                  <td>
                    <div className="student-cell-name">{st.full_name} <StudentId id={st.student_id} /></div>
                    {phoneLine(st)}
                    {renderNameExtra ? renderNameExtra(st) : null}
                  </td>
                  <td>{money(st.amount_due ?? st.remaining_this_month)}</td>
                  <td>{st.due_date ? formatDateFr(st.due_date) : '—'}</td>
                  {renderUnpaidActions ? <td>{renderUnpaidActions(st)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="payment-tracking-section">
        <h4>Retard de plus d’un mois ({overdue.length})</h4>
        <div className="card table-card">
          <table className="table table-simple">
            <thead>
              <tr>
                <th>Nom</th>
                <th>Montant dû</th>
                <th>Échéance</th>
                <th>Jours de retard</th>
                {renderOverdueActions ? <th>Action</th> : null}
              </tr>
            </thead>
            <tbody>
              {overdue.length === 0 && (
                <Empty colSpan={renderOverdueActions ? 5 : 4}>Aucun retard de plus d’un mois.</Empty>
              )}
              {overdue.map((st) => (
                <tr key={st.student_id || st.full_name} className="row-late">
                  <td>
                    <div className="student-cell-name">{st.full_name} <StudentId id={st.student_id} /></div>
                    {phoneLine(st)}
                    {renderNameExtra ? renderNameExtra(st) : null}
                  </td>
                  <td>{money(st.amount_due ?? st.remaining_this_month)}</td>
                  <td>{st.due_date ? formatDateFr(st.due_date) : '—'}</td>
                  <td>
                    {st.days_late || 0} jour{(st.days_late || 0) > 1 ? 's' : ''}
                  </td>
                  {renderOverdueActions ? <td>{renderOverdueActions(st)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
