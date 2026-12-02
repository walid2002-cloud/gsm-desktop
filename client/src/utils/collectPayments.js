import { api } from '../api/client';

export function expectedCollectAmount(row) {
  const remaining = Number(row.remaining_amount ?? row.remaining_this_month ?? 0);
  const monthly = Number(row.monthly_price ?? row.expectedAmount ?? 0);
  const value = remaining > 0.01 ? remaining : monthly;
  return Math.round((Number(value) || 0) * 100) / 100;
}

export async function collectPayments(items) {
  const payments = items
    .filter((it) => it.subscription_id)
    .map((it) => ({
      subscription_id: Number(it.subscription_id),
      amount: Number(it.amount),
    }));
  if (!payments.length) throw new Error('Aucun élève sélectionné');
  return api('/payments/bulk', { method: 'POST', body: { payments } });
}
