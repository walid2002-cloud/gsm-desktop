import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import BackButton from '../../components/shared/BackButton';
import PaymentModal from '../../components/shared/PaymentModal';
import AdminStudentDetailModal from '../../components/admin/AdminStudentDetailModal';
import { useDataRefresh, usePaymentRefresh } from '../../context/DataRefreshContext';
import { formatDateFr, latePaymentReminderMessage, openWhatsApp, openWhatsAppUrl } from '../../utils/whatsapp';
import { formatMoney } from '../../utils/format';
import LoadError from '../../components/shared/LoadError';
import { useI18n } from '../../i18n/LanguageContext';
import StudentId from '../../components/ui/StudentId';

const PAY_FILTERS = [
  { id: 'all', labelKey: 'late.all' },
  { id: 'unpaid', labelKey: 'late.unpaid' },
  { id: 'partial', labelKey: 'late.partial' },
];

export default function LateStudents() {
  const nav = useNavigate();
  const { t, lang } = useI18n();
  const { notifyPaymentRecorded } = useDataRefresh();
  const [summary, setSummary] = useState(null);
  const [students, setStudents] = useState([]);
  const [payFilter, setPayFilter] = useState('all');
  const [searchQ, setSearchQ] = useState('');
  const [err, setErr] = useState(null);
  const [payModal, setPayModal] = useState(null);
  const [detail, setDetail] = useState(null);

  const load = useCallback(async () => {
    setErr(null);
    const data = await api('/dashboard/late-students');
    setSummary(data.summary);
    setStudents(data.students || []);
  }, []);

  useEffect(() => {
    load().catch((e) => setErr(e.message || 'Erreur'));
  }, [load]);

  usePaymentRefresh(() => {
    load().catch(() => {});
  });

  const filterCounts = useMemo(
    () => ({
      all: students.length,
      unpaid: students.filter((s) => s.pay_category === 'unpaid').length,
      partial: students.filter((s) => s.pay_category === 'partial').length,
    }),
    [students]
  );

  const filtered = useMemo(() => {
    let list = students;
    if (payFilter === 'unpaid') list = list.filter((s) => s.pay_category === 'unpaid');
    if (payFilter === 'partial') list = list.filter((s) => s.pay_category === 'partial');
    const q = searchQ.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (s) =>
          s.full_name.toLowerCase().includes(q) ||
          (s.level_name || '').toLowerCase().includes(q) ||
          (s.subjects || '').toLowerCase().includes(q)
      );
    }
    return list;
  }, [students, payFilter, searchQ]);

  async function openDetail(studentId) {
    try {
      const d = await api(`/students/${studentId}/detail-full`);
      setDetail(d);
    } catch (e) {
      setErr(e.message || 'Erreur');
    }
  }

  function handleWhatsApp(row) {
    const url = lang === 'ar' ? row.whatsapp_url_ar : row.whatsapp_url_fr;
    if (url) {
      openWhatsAppUrl(url);
      return;
    }
    const phone = row.student_phone || row.parent_phone;
    const msg = latePaymentReminderMessage(row.full_name, row.remaining_amount, row.due_date, lang);
    openWhatsApp(phone, msg);
  }

  async function handleDeactivate(row) {
    if (!window.confirm(t('deactivateConfirm'))) return;
    try {
      await api(`/students/${row.student_id}/deactivate`, {
        method: 'POST',
        body: { confirm: true, reason: 'Retard de paiement supérieur à une semaine' },
      });
      notifyPaymentRecorded();
      await load();
    } catch (e) {
      setErr(e.message || 'Erreur');
    }
  }

  return (
    <div>
      <div className="topbar">
        <div>
          <div className="nav-back-row">
            <BackButton onClick={() => nav('/adm')} label="Retour" ariaLabel="Retour au tableau de bord" />
          </div>
          <h2 style={{ margin: 0 }}>{t('late.title')}</h2>
          {summary && (
            <p className="muted page-subtitle">
              {summary.count} {t('late.subtitle')}
            </p>
          )}
        </div>
        <button type="button" className="btn secondary btn-sm" onClick={() => load().catch(() => {})}>
          {t('refresh')}
        </button>
      </div>

      {summary && (
        <div className="grid cols-2 kpi-row">
          <div className="card stat stat-danger">
            <div className="label">{t('late.count')}</div>
            <div className="value">{summary.count}</div>
          </div>
          <div className="card stat stat-warning">
            <div className="label">{t('late.total')}</div>
            <div className="value">{formatMoney(summary.total_remaining)}</div>
          </div>
        </div>
      )}

      <div className="toolbar-row">
        <div className="filter-chips">
          {PAY_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`btn btn-sm ${payFilter === f.id ? '' : 'secondary'}`}
              onClick={() => setPayFilter(f.id)}
            >
              {t(f.labelKey)} ({filterCounts[f.id]})
            </button>
          ))}
        </div>
        <input
          type="search"
          className="search-input"
          placeholder={t('searchStudent')}
          value={searchQ}
          onChange={(e) => setSearchQ(e.target.value)}
        />
      </div>

      {err && <LoadError message={err} onRetry={() => load().catch((e) => setErr(e.message))} />}

      <div className="card table-card">
        <table className="table table-simple">
          <thead>
            <tr>
              <th>{t('late.name')}</th>
              <th>{t('late.class')}</th>
              <th>{t('late.remaining')}</th>
              <th>{t('late.daysLate')}</th>
              <th>{t('late.action')}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr>
                <td colSpan={5} className="empty-state">
                  {students.length === 0 ? t('late.empty') : t('late.noFilter')}
                </td>
              </tr>
            )}
            {filtered.map((row) => (
              <tr key={row.subscription_id}>
                <td>
                  <strong>{row.full_name}</strong> <StudentId id={row.student_id} levelName={row.level_name} />
                  <div className="muted">{formatDateFr(row.due_date)}</div>
                </td>
                <td>{row.level_name}</td>
                <td className="text-danger">
                  <strong>{formatMoney(row.remaining_amount)}</strong>
                </td>
                <td>
                  {row.days_late} {row.days_late > 1 ? t('late.daysPlural') : t('late.days')}
                </td>
                <td>
                  <div className="action-group">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        setPayModal({
                          subscriptionId: row.subscription_id,
                          studentName: row.full_name,
                          levelName: row.level_name,
                          expectedAmount: row.remaining_amount,
                        })
                      }
                    >
                      {t('collect')}
                    </button>
                    <button type="button" className="btn secondary btn-sm btn-whatsapp" onClick={() => handleWhatsApp(row)}>
                      {t('whatsapp')}
                    </button>
                    <button type="button" className="btn secondary btn-sm" onClick={() => openDetail(row.student_id)}>
                      {t('see')}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {payModal && (
        <PaymentModal
          open
          onClose={() => setPayModal(null)}
          subscriptionId={payModal.subscriptionId}
          studentName={payModal.studentName}
          levelName={payModal.levelName}
          expectedAmount={payModal.expectedAmount}
          onSuccess={() => {
            setPayModal(null);
            load().catch(() => {});
          }}
        />
      )}

      {detail && (
        <AdminStudentDetailModal
          detail={detail}
          showBack
          onBack={() => setDetail(null)}
          onClose={() => setDetail(null)}
          onRefreshDetail={() => openDetail(detail.student.id).then(() => load().catch(() => {}))}
        />
      )}
    </div>
  );
}
