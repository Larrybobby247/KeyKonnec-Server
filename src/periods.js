// Billing periods. A plan's `price` is what it costs per its own interval (monthly for all current plans).
// Paying yearly costs 12 months at 5% off the total. One place decides this, so the checkout, the plan list and the receipts always agree.
const YEARLY_DISCOUNT = 0.05;
const MONTHS = { monthly: 1, quarterly: 3, yearly: 12 };
const monthlyOf = (plan) => (plan.price || 0) / (MONTHS[plan.interval || 'monthly'] || 1);
// null when the plan cannot be paid yearly (free, or already priced per year)
exports.yearlyPrice = (plan) => (plan.price > 0 && (plan.interval || 'monthly') !== 'yearly' ? Math.round(monthlyOf(plan) * 12 * (1 - YEARLY_DISCOUNT)) : null);
exports.normalize = (plan, period) => (period === 'yearly' && exports.yearlyPrice(plan) != null ? 'yearly' : 'monthly');
// the amount to charge for the chosen period (monthly means the plan's own price)
exports.priceFor = (plan, period) => (exports.normalize(plan, period) === 'yearly' ? exports.yearlyPrice(plan) : plan.price);
exports.YEARLY_DISCOUNT = YEARLY_DISCOUNT;
