//! Manual tax reserve tracker. Amounts owed are entered; nothing here computes
//! a tax. The dedicated reserve covers obligations in deadline order.

use crate::date::Date;
use crate::dollars;
use crate::model::{Household, TaxItem};
use crate::schedule::pay_dates;
use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxRow {
    pub id: String,
    pub label: String,
    pub due_date: String,
    pub amount: i64,
    pub paid: i64,
    /// Part of the reserve that covers this item.
    pub reserved: i64,
    pub gap: i64,
    pub paychecks_before: usize,
    /// What will still be missing at the deadline at the planned saving rate.
    pub projected_shortfall: i64,
    pub overdue: bool,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxReport {
    pub rows: Vec<TaxRow>,
    pub total_gap: i64,
    pub spare_reserve: i64,
    /// Saving per paycheck that meets every deadline.
    pub required_per_paycheck: i64,
    /// Amount needed before any paycheck arrives.
    pub due_before_next_paycheck: i64,
    pub messages: Vec<String>,
}

pub fn tax_report(data: &Household, today: Date) -> TaxReport {
    let mut items: Vec<(&TaxItem, Date)> = data
        .tax_items
        .iter()
        .filter_map(|i| Date::parse(&i.due_date).map(|d| (i, d)))
        .collect();
    items.sort_by_key(|(_, d)| *d);
    let planned = data.preferences.planned_per_paycheck;
    let mut out = TaxReport {
        spare_reserve: data.preferences.tax_reserve,
        ..TaxReport::default()
    };

    for (item, due) in items {
        let owed = (item.amount - item.paid).max(0);
        let reserved = owed.min(out.spare_reserve);
        out.spare_reserve -= reserved;
        let gap = owed - reserved;
        out.total_gap += gap;
        // Paychecks dated from today up to, not including, the deadline.
        let paychecks: usize = data
            .jobs
            .iter()
            .filter(|j| j.funds_tax_reserve)
            .map(|j| pay_dates(j, today, Date(due.0 - 1)).len())
            .sum();
        // Savings build up across deadlines, so compare the running total.
        let count = paychecks as i64;
        let shortfall = (out.total_gap - planned.saturating_mul(count))
            .max(0)
            .min(gap);
        if gap > 0 {
            if count == 0 {
                out.due_before_next_paycheck = out.due_before_next_paycheck.max(out.total_gap);
            } else {
                out.required_per_paycheck = out
                    .required_per_paycheck
                    .max((out.total_gap + count - 1) / count);
            }
        }
        let overdue = owed > 0 && due < today;
        if overdue {
            out.messages.push(format!(
                "{} was due {} and {} is not marked paid.",
                item.label,
                item.due_date,
                dollars(owed)
            ));
        } else if shortfall > 0 {
            out.messages.push(format!(
                "{}: on course to be {} short on {}.",
                item.label,
                dollars(shortfall),
                item.due_date
            ));
        }
        out.rows.push(TaxRow {
            id: item.id.clone(),
            label: item.label.clone(),
            due_date: item.due_date.clone(),
            amount: item.amount,
            paid: item.paid,
            reserved,
            gap,
            paychecks_before: paychecks,
            projected_shortfall: shortfall,
            overdue,
        });
    }
    out
}
