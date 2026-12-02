import React from 'react';
import { formatDateFr } from '../../utils/whatsapp';
import { formatMoney } from '../../utils/format';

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
  renderUnpaidActions,
  renderOverdueActions,
}) {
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
                <th>Date du paiement</th>
              </tr>
            </thead>
            <tbody>
              {paid.length === 0 && <Empty colSpan={3}>Aucun paiement pour ce mois.</Empty>}
              {paid.map((st) => (
                <tr key={st.student_id || st.full_name}>
                  <td>{st.full_name}</td>
                  <td>{formatMoney(st.paid_amount ?? st.paid_this_month)}</td>
                  <td>{st.payment_date ? formatDateFr(st.payment_date) : '—'}</td>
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
                  <td>{st.full_name}</td>
                  <td>{formatMoney(st.amount_due ?? st.remaining_this_month)}</td>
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
                  <td>{st.full_name}</td>
                  <td>{formatMoney(st.amount_due ?? st.remaining_this_month)}</td>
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
