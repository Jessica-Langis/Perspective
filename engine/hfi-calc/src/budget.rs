//! Monthly and paycheck budget views and safe-to-spend. Baseline income is the
//! take-home of jobs not marked supplemental; bonuses and supplemental pay are
//! shown apart and never fund the baseline. Regular bills are not tracked yet,
//! so obligations are the planned costs, tax payments and card balances given.

use crate::date::{days_in, Date};
use crate::model::{Frequency, Household, Job, PayKind, MAX_CENTS};
use crate::schedule::pay_dates;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Target {
    pub category_id: String,
    /// The first month it applies to (`YYYY-MM`); empty means from the start.
    pub from_month: String,
    pub amount: i64,
    pub strict: bool,
    pub carryover: bool,
}

/// An annual or irregular cost.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PlannedCost {
    pub id: String,
    pub label: String,
    /// The spending category it will be paid from; may be empty.
    pub category_id: String,
    pub amount: i64,
    pub due_date: String,
    pub yearly: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BudgetSettings {
    /// Carryover is counted from this month (`YYYY-MM`).
    pub start_month: String,
    pub floor: i64,
    /// Money set aside besides the tax reserve.
    pub other_reserved: i64,
    pub ceiling: Option<i64>,
}

/// The version of a category's target in force in a month.
pub fn target_in<'a>(targets: &'a [Target], category: &str, month: &str) -> Option<&'a Target> {
    targets
        .iter()
        .filter(|t| t.category_id == category && t.from_month.as_str() <= month)
        .max_by(|a, b| a.from_month.cmp(&b.from_month))
        .filter(|t| t.amount > 0 || t.carryover)
}

/// Recorded baseline take-home in force in a month; nothing before the first record.
pub fn baseline_in(history: &BTreeMap<String, i64>, month: &str) -> Option<i64> {
    history
        .range(..=month.to_string())
        .next_back()
        .map(|(_, amount)| *amount)
}

impl PlannedCost {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.label.trim().is_empty() || self.label.chars().count() > 100 {
            return Err("A name of 1 to 100 characters is required");
        }
        if !(1..=MAX_CENTS).contains(&self.amount) {
            return Err("Enter an amount above zero");
        }
        Date::parse(&self.due_date)
            .map(|_| ())
            .ok_or("Dates must be real dates written YYYY-MM-DD")
    }
}

impl BudgetSettings {
    pub fn validate(&self) -> Result<(), &'static str> {
        if !self.start_month.is_empty() && month_index(&self.start_month).is_none() {
            return Err("Write the month as YYYY-MM");
        }
        let amounts = [self.floor, self.other_reserved, self.ceiling.unwrap_or(0)];
        if amounts.iter().any(|a| !(0..=MAX_CENTS).contains(a)) {
            return Err("Amounts must be zero or more");
        }
        Ok(())
    }
}

pub struct Inputs<'a> {
    pub household: &'a Household,
    pub targets: &'a [Target],
    pub planned: &'a [PlannedCost],
    /// Money already saved in goals for a planned cost, by its id.
    pub saved: &'a BTreeMap<String, i64>,
    pub settings: &'a BudgetSettings,
    /// Spending categories as (id, name).
    pub categories: &'a [(String, String)],
    /// Spending by (`YYYY-MM`, category id).
    pub actuals: &'a BTreeMap<(String, String), i64>,
    /// Number of payments behind each of those figures.
    pub charges: &'a BTreeMap<(String, String), u32>,
    /// Baseline take-home by the month it was recorded from.
    pub history: &'a BTreeMap<String, i64>,
    pub cash: i64,
    pub card_owed: i64,
    pub today: Date,
    pub month: &'a str,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub category_id: String,
    pub name: String,
    pub target: i64,
    pub strict: bool,
    pub carryover: bool,
    pub carried: i64,
    /// Planned costs falling due this month in this category.
    pub planned: i64,
    pub available: i64,
    pub actual: i64,
    pub projected: i64,
    /// Average of up to three earlier months that have records.
    pub average: Option<i64>,
    /// "over", "atRisk", "ok" or "noTarget".
    pub status: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub employer: String,
    pub take_home: i64,
    pub pays_per_year: i64,
    pub monthly: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Obligation {
    pub label: String,
    pub amount: i64,
    pub due_date: String,
}

#[derive(Clone, Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SafeToSpend {
    pub cash: i64,
    pub obligations: Vec<Obligation>,
    pub obligations_total: i64,
    pub reserved: i64,
    pub floor: i64,
    /// Usual everyday spending from today until the date below; none when
    /// nothing says what it is.
    pub everyday: Option<i64>,
    pub amount: i64,
    pub until: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Period {
    pub date: String,
    pub until: String,
    pub take_home: i64,
    pub everyday: i64,
    pub set_aside: i64,
    pub left: i64,
    /// Planned costs due in the period, paid from what was set aside.
    pub due: Vec<Obligation>,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Budget {
    pub month: String,
    pub lines: Vec<Line>,
    pub target_total: i64,
    pub actual_total: i64,
    pub projected_total: i64,
    /// Monthly baseline take-home; absent if any baseline job cannot be worked out.
    pub baseline: Option<i64>,
    pub sources: Vec<Source>,
    /// Net pay from supplemental jobs and bonuses dated in the month.
    pub supplemental: i64,
    /// A month's saving for planned costs: a twelfth of each yearly one, and
    /// what is still unsaved of each one-off over the months left.
    pub set_aside: i64,
    /// The one-off part of `set_aside`.
    pub set_aside_one_off: i64,
    pub planned_total: i64,
    pub left_of_baseline: Option<i64>,
    pub ceiling: Option<i64>,
    /// Spending over baseline take-home, in basis points, over earlier months.
    pub ratio_3_bp: Option<i64>,
    pub ratio_12_bp: Option<i64>,
    pub safe: SafeToSpend,
    pub paychecks: Vec<Period>,
    pub notes: Vec<String>,
}

fn month_index(month: &str) -> Option<i64> {
    let (year, m, _) = Date::parse(&format!("{month}-01"))?.parts();
    Some(year * 12 + i64::from(m) - 1)
}

fn month_text(index: i64) -> String {
    format!(
        "{:04}-{:02}",
        index.div_euclid(12),
        index.rem_euclid(12) + 1
    )
}

pub(crate) fn pays_per_year(frequency: Frequency) -> i64 {
    match frequency {
        Frequency::Weekly => 52,
        Frequency::Biweekly => 26,
        Frequency::Semimonthly => 24,
        Frequency::Monthly => 12,
    }
}

/// The next date a cost falls due on or after `from`.
fn next_due(cost: &PlannedCost, from: Date) -> Option<Date> {
    let due = Date::parse(&cost.due_date)?;
    if due >= from {
        return Some(due);
    }
    if !cost.yearly {
        return None;
    }
    let (_, month, day) = due.parts();
    let (year, _, _) = from.parts();
    (year..=year + 1)
        .filter_map(|y| Date::new(y, month, day.min(days_in(y, month))))
        .find(|d| *d >= from)
}

/// Every time a cost falls due in `from..to`.
fn due_between(cost: &PlannedCost, from: Date, to: Date) -> Option<Date> {
    next_due(cost, from).filter(|d| *d < to)
}

/// Supplemental jobs in an average month. None of it is baseline income.
#[derive(Clone, Copy, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SupplementalPay {
    pub gross: i64,
    pub take_home: i64,
}

pub fn supplemental_pay(household: &Household, today: Date) -> SupplementalPay {
    let mut out = SupplementalPay::default();
    for job in household.jobs.iter().filter(|j| j.supplemental) {
        let ended = job
            .end_date
            .as_deref()
            .and_then(Date::parse)
            .is_some_and(|end| end < today);
        let gross = household
            .paychecks
            .iter()
            .filter(|p| p.job_id == job.id && p.kind == PayKind::Regular)
            .max_by(|a, b| a.pay_date.cmp(&b.pay_date))
            .filter(|p| job.change_on(today).is_none_or(|c| p.pay_date >= c.from))
            .map_or_else(|| job.gross_on(today), |p| p.gross);
        let pay = household.take_home_on(job, today).map(|net| (gross, net));
        if let Some((gross, net)) = pay.filter(|_| !ended) {
            out.gross += gross * pays_per_year(job.frequency) / 12;
            out.take_home += net * pays_per_year(job.frequency) / 12;
        }
    }
    out
}

pub fn budget(input: &Inputs) -> Option<Budget> {
    let month = month_index(input.month)?;
    let (year, m, day) = input.today.parts();
    let current = year * 12 + i64::from(m) - 1;
    let mut out = Budget {
        month: input.month.into(),
        ceiling: input.settings.ceiling,
        ..Budget::default()
    };

    let spent = |month: i64, category: &str| {
        input
            .actuals
            .get(&(month_text(month), category.to_string()))
            .copied()
            .unwrap_or(0)
    };
    let recorded: BTreeSet<&str> = input.actuals.keys().map(|(m, _)| m.as_str()).collect();
    let has = |month: i64| recorded.contains(month_text(month).as_str());
    let start = month_index(&input.settings.start_month).unwrap_or(month);
    let planned_in = |month: i64, category: &str| -> i64 {
        let from = Date::parse(&format!("{}-01", month_text(month)));
        let to = Date::parse(&format!("{}-01", month_text(month + 1)));
        let (Some(from), Some(to)) = (from, to) else {
            return 0;
        };
        input
            .planned
            .iter()
            .filter(|c| c.category_id == category && due_between(c, from, to).is_some())
            .map(|c| c.amount)
            .sum()
    };

    for (id, name) in input.categories {
        let target = target_in(input.targets, id, input.month);
        let actual = spent(month, id);
        let earlier: Vec<i64> = (1..=3)
            .map(|n| month - n)
            .filter(|m| has(*m))
            .map(|m| spent(m, id))
            .collect();
        let average =
            (!earlier.is_empty()).then(|| earlier.iter().sum::<i64>() / earlier.len() as i64);
        let planned = planned_in(month, id);
        if target.is_none() && actual == 0 && planned == 0 && average.unwrap_or(0) == 0 {
            continue;
        }
        let amount = target.map_or(0, |t| t.amount);
        let carryover = target.is_some_and(|t| t.carryover);
        // Unspent money rolls forward, and so does overspending.
        let carried = if carryover {
            (start.max(month - 120)..month)
                .filter_map(|m| {
                    // Each month counts against the target it had then.
                    let then = target_in(input.targets, id, &month_text(m))?;
                    then.carryover
                        .then(|| then.amount + planned_in(m, id) - spent(m, id))
                })
                .sum()
        } else {
            0
        };
        let available = amount + carried + planned;
        // Spending that exactly equals its target is a bill paid for the month;
        // adding the rest of the month's share would forecast paying it twice.
        // So is a category paid a few times a month, once they have all come in.
        let count = |m: i64| {
            input
                .charges
                .get(&(month_text(m), id.clone()))
                .copied()
                .unwrap_or(0)
        };
        let past: Vec<u32> = (1..=3)
            .map(|n| count(month - n))
            .filter(|c| *c > 0)
            .collect();
        let billed = past.len() >= 2
            && past.iter().all(|c| *c <= 3)
            && count(month) >= past.iter().copied().max().unwrap_or(0)
            && average.is_some_and(|a| actual * 5 >= a * 4);
        let settled = target.is_some() && ((actual == amount && amount > 0) || billed);
        let projected = if month == current && !settled {
            let days = i64::from(days_in(year, m));
            actual + amount * (days - i64::from(day)) / days
        } else if month == current {
            actual
        } else if month > current {
            actual.max(amount + planned)
        } else {
            actual
        };
        let status = if target.is_none() {
            "noTarget"
        } else if actual > available {
            "over"
        } else if projected > available {
            "atRisk"
        } else {
            "ok"
        };
        out.target_total += amount;
        out.actual_total += actual;
        out.projected_total += projected;
        out.lines.push(Line {
            category_id: id.clone(),
            name: name.clone(),
            target: amount,
            strict: target.is_some_and(|t| t.strict),
            carryover,
            carried,
            planned,
            available,
            actual,
            projected,
            average,
            status,
        });
    }

    let household = input.household;
    let active = |job: &&Job| {
        job.end_date
            .as_deref()
            .and_then(Date::parse)
            .is_none_or(|end| end >= input.today)
    };
    let base_jobs: Vec<&Job> = household
        .jobs
        .iter()
        .filter(|j| !j.supplemental)
        .filter(active)
        .collect();
    let mut complete = !base_jobs.is_empty();
    for job in &base_jobs {
        match household.take_home_on(job, input.today) {
            Some(net) => {
                let per_year = pays_per_year(job.frequency);
                out.sources.push(Source {
                    employer: job.employer.clone(),
                    take_home: net,
                    pays_per_year: per_year,
                    monthly: net * per_year / 12,
                });
            }
            None => {
                complete = false;
                out.notes.push(format!(
                    "Baseline income is incomplete: enter a regular paycheck for {}.",
                    job.employer
                ));
            }
        }
    }
    if base_jobs.is_empty() {
        out.notes
            .push("No baseline job is entered, so income comparisons are left out.".into());
    }
    let computed: Option<i64> = complete.then(|| out.sources.iter().map(|s| s.monthly).sum());
    // A past month is judged by what was recorded for it, never by today's pay.
    out.baseline = if month < current {
        out.sources.clear();
        baseline_in(input.history, input.month)
    } else {
        computed
    };
    if month < current && out.baseline.is_none() {
        out.notes
            .push("No baseline income is recorded for this month.".into());
    }

    out.supplemental = household
        .paychecks
        .iter()
        .filter(|p| p.pay_date.get(..7) == Some(input.month) && p.kind != PayKind::Summary)
        .filter(|p| {
            p.kind == PayKind::Bonus
                || household
                    .jobs
                    .iter()
                    .any(|j| j.id == p.job_id && j.supplemental)
        })
        .map(|p| p.take_home())
        .sum();

    let (yearly, one_off) = input
        .planned
        .iter()
        .filter_map(|c| {
            let due = next_due(c, input.today)?;
            let (y, dm, _) = due.parts();
            let months = (y * 12 + i64::from(dm) - 1 - current).max(1);
            Some(if c.yearly {
                (c.amount / 12, 0)
            } else {
                // Rounded up, as a goal's monthly need is.
                let left = (c.amount - input.saved.get(&c.id).copied().unwrap_or(0)).max(0);
                (0, (left + months - 1) / months)
            })
        })
        .fold((0, 0), |sum, part| (sum.0 + part.0, sum.1 + part.1));
    out.set_aside = yearly + one_off;
    out.set_aside_one_off = one_off;
    // Costs with a category are paid from the set-aside, not from its target.
    out.planned_total = out.target_total + out.set_aside;
    out.left_of_baseline = out.baseline.map(|b| b - out.planned_total);

    // Each earlier month against the baseline recorded for that month.
    let ratio = |count: i64| {
        let (mut spending, mut income) = (0, 0);
        for m in (1..=count).map(|n| month - n).filter(|m| has(*m)) {
            if let Some(base) = baseline_in(input.history, &month_text(m)).filter(|b| *b > 0) {
                income += base;
                spending += input
                    .categories
                    .iter()
                    .map(|(id, _)| spent(m, id))
                    .sum::<i64>();
            }
        }
        (income > 0).then(|| spending * 10_000 / income)
    };
    let (three, twelve) = (ratio(3), ratio(12));
    (out.ratio_3_bp, out.ratio_12_bp) = (three, twelve);

    // Paychecks from tomorrow; the first one closes the safe-to-spend window.
    let pay_days: BTreeSet<Date> = base_jobs
        .iter()
        .flat_map(|j| pay_dates(j, Date(input.today.0 + 1), Date(input.today.0 + 130)))
        .collect();
    let pay_days: Vec<Date> = pay_days.into_iter().collect();
    let until = pay_days.first().copied().unwrap_or_else(|| {
        out.notes
            .push("No upcoming pay date is known; safe-to-spend looks 30 days ahead.".into());
        Date(input.today.0 + 30)
    });
    let costs_between = |from: Date, to: Date| -> Vec<Obligation> {
        input
            .planned
            .iter()
            .filter_map(|c| {
                due_between(c, from, to).map(|d| Obligation {
                    label: c.label.clone(),
                    amount: c.amount,
                    due_date: d.text(),
                })
            })
            .collect()
    };
    let mut obligations = costs_between(input.today, until);
    for tax in &household.tax_items {
        let unpaid = tax.amount - tax.paid;
        if unpaid > 0 && Date::parse(&tax.due_date).is_some_and(|d| d < until) {
            obligations.push(Obligation {
                label: tax.label.clone(),
                amount: unpaid,
                due_date: tax.due_date.clone(),
            });
        }
    }
    if input.card_owed > 0 {
        obligations.push(Obligation {
            label: "Card balances".into(),
            amount: input.card_owed,
            due_date: String::new(),
        });
    }
    let total: i64 = obligations.iter().map(|o| o.amount).sum();
    let reserved = household.preferences.tax_reserve + input.settings.other_reserved;
    out.safe = SafeToSpend {
        cash: input.cash,
        obligations,
        obligations_total: total,
        reserved,
        floor: input.settings.floor,
        everyday: None,
        amount: input.cash - total - reserved - input.settings.floor,
        until: until.text(),
    };

    for window in pay_days.windows(2).take(4) {
        let (date, next) = (window[0], window[1]);
        let take: i64 = base_jobs
            .iter()
            .filter(|j| !pay_dates(j, date, date).is_empty())
            .filter_map(|j| household.take_home_on(j, date))
            .sum();
        let days = next.0 - date.0;
        let everyday = out.target_total * 12 * days / 365;
        let set_aside = out.set_aside * 12 * days / 365;
        out.paychecks.push(Period {
            date: date.text(),
            until: next.text(),
            take_home: take,
            everyday,
            set_aside,
            left: take - everyday - set_aside,
            due: costs_between(date, next),
        });
    }
    out.notes.push(
        "Regular bills are not tracked yet (Assignment 07): enter any that matter as planned costs."
            .into(),
    );
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Paycheck, TaxItem};

    fn job(id: &str, supplemental: bool) -> Job {
        Job {
            id: id.into(),
            employer: id.into(),
            first_pay_date: "2027-01-08".into(),
            supplemental,
            ..Job::default()
        }
    }

    fn pay(job: &str, date: &str, kind: PayKind, net: i64) -> Paycheck {
        Paycheck {
            job_id: job.into(),
            pay_date: date.into(),
            kind,
            gross: net,
            net: Some(net),
            ..Paycheck::default()
        }
    }

    struct Case {
        household: Household,
        targets: Vec<Target>,
        planned: Vec<PlannedCost>,
        settings: BudgetSettings,
        actuals: BTreeMap<(String, String), i64>,
        charges: BTreeMap<(String, String), u32>,
        cash: i64,
        history: BTreeMap<String, i64>,
        saved: BTreeMap<String, i64>,
    }

    fn case() -> Case {
        Case {
            household: Household::default(),
            targets: Vec::new(),
            planned: Vec::new(),
            settings: BudgetSettings::default(),
            actuals: BTreeMap::new(),
            charges: BTreeMap::new(),
            cash: 0,
            history: BTreeMap::new(),
            saved: BTreeMap::new(),
        }
    }

    fn run(c: &Case, month: &str, today: &str) -> Budget {
        let categories = vec![("food".to_string(), "Food".to_string())];
        budget(&Inputs {
            household: &c.household,
            targets: &c.targets,
            planned: &c.planned,
            saved: &c.saved,
            settings: &c.settings,
            categories: &categories,
            actuals: &c.actuals,
            charges: &c.charges,
            history: &c.history,
            cash: c.cash,
            card_owed: 0,
            today: Date::parse(today).expect("date"),
            month,
        })
        .expect("month")
    }

    fn cost(amount: i64, due: &str, yearly: bool) -> PlannedCost {
        PlannedCost {
            label: "Cost".into(),
            category_id: "food".into(),
            amount,
            due_date: due.into(),
            yearly,
            ..PlannedCost::default()
        }
    }

    /// AT-04a (golden G06).
    #[test]
    fn safe_to_spend_may_be_negative() {
        let mut c = case();
        c.cash = 400_000;
        c.household.tax_items.push(TaxItem {
            label: "Tax".into(),
            due_date: "2027-03-02".into(),
            amount: 320_000,
            ..TaxItem::default()
        });
        c.household.preferences.tax_reserve = 100_000;
        c.settings.floor = 50_000;
        let out = run(&c, "2027-03", "2027-03-01");
        assert_eq!(out.safe.amount, -70_000);
        assert_eq!(out.baseline, None);
    }

    /// AT-04b.
    #[test]
    fn supplemental_pay_never_enters_the_baseline() {
        let mut c = case();
        c.household.jobs = vec![job("main", false), job("side", true)];
        c.household.paychecks = vec![
            pay("main", "2027-03-05", PayKind::Regular, 120_000),
            pay("main", "2027-03-12", PayKind::Bonus, 500_000),
            pay("side", "2027-03-19", PayKind::Regular, 80_000),
        ];
        let out = run(&c, "2027-03", "2027-03-20");
        assert_eq!(out.baseline, Some(120_000 * 26 / 12));
        assert_eq!(out.supplemental, 580_000);
        assert!(out.paychecks.iter().all(|p| p.take_home == 120_000));
        c.household.jobs.push(job("new", false));
        assert_eq!(run(&c, "2027-03", "2027-03-20").baseline, None);
    }

    #[test]
    fn a_bill_paid_in_full_is_not_forecast_again() {
        let mut c = case();
        c.targets.push(Target {
            category_id: "food".into(),
            amount: 215_000,
            ..Target::default()
        });
        let line = |c: &mut Case, spent: i64| {
            c.actuals.insert(("2027-03".into(), "food".into()), spent);
            let out = run(c, "2027-03", "2027-03-02");
            (out.lines[0].projected, out.lines[0].status)
        };
        assert_eq!(line(&mut c, 215_000), (215_000, "ok"));
        // Any other amount still follows the pace of the month.
        assert_eq!(line(&mut c, 214_999).1, "atRisk");
        assert_eq!(line(&mut c, 215_001).1, "over");
    }

    /// AT-04c.
    #[test]
    fn carryover_and_annual_costs() {
        let mut c = case();
        c.targets.push(Target {
            category_id: "food".into(),
            amount: 10_000,
            carryover: true,
            strict: true,
            ..Target::default()
        });
        c.settings.start_month = "2027-01".into();
        c.actuals.insert(("2027-01".into(), "food".into()), 7_000);
        c.actuals.insert(("2027-02".into(), "food".into()), 14_000);
        c.actuals.insert(("2027-03".into(), "food".into()), 2_000);
        c.planned.push(cost(120_000, "2025-03-15", true));
        let out = run(&c, "2027-03", "2027-03-10");
        let line = &out.lines[0];
        // +3,000 left in January, 4,000 over in February, and last year's
        // cost does not reach back to before the budget began.
        assert_eq!(
            (line.carried, line.planned, line.available),
            (-1_000, 120_000, 129_000)
        );
        assert_eq!(line.projected, 2_000 + 10_000 * 21 / 31);
        assert_eq!(line.status, "ok");
        assert_eq!(line.average, Some(10_500));
        // A yearly cost is saved for at one twelfth a month.
        assert_eq!(out.set_aside, 10_000);
        assert_eq!(out.planned_total, 20_000);
        // A one-off is spread over the months left, then drops away.
        c.planned = vec![cost(60_000, "2027-07-01", false)];
        assert_eq!(run(&c, "2027-03", "2027-03-10").set_aside, 15_000);
        assert_eq!(run(&c, "2027-08", "2027-08-10").set_aside, 0);
        // Money already in a goal for it is not saved twice.
        c.saved.insert(c.planned[0].id.clone(), 20_000);
        assert_eq!(run(&c, "2027-03", "2027-03-10").set_aside, 10_000);
        c.saved.insert(c.planned[0].id.clone(), 70_000);
        assert_eq!(run(&c, "2027-03", "2027-03-10").set_aside, 0);
    }

    /// A changed target or income applies from its month, not backwards.
    #[test]
    fn earlier_months_keep_their_own_target_and_income() {
        let mut c = case();
        let version = |from: &str, amount| Target {
            category_id: "food".into(),
            from_month: from.into(),
            amount,
            carryover: true,
            ..Target::default()
        };
        c.targets = vec![version("2027-01", 10_000), version("2027-03", 30_000)];
        c.settings.start_month = "2027-01".into();
        c.history = BTreeMap::from([("2027-01".into(), 100_000), ("2027-03".into(), 200_000)]);
        for month in ["2027-01", "2027-02", "2027-03"] {
            c.actuals.insert((month.into(), "food".into()), 5_000);
        }
        let february = run(&c, "2027-02", "2027-04-10");
        assert_eq!(
            (february.lines[0].target, february.baseline),
            (10_000, Some(100_000))
        );
        let march = run(&c, "2027-03", "2027-04-10");
        assert_eq!(
            (march.lines[0].target, march.lines[0].carried),
            (30_000, 10_000)
        );
        assert_eq!(march.baseline, Some(200_000));
        // 5,000 of 200,000, 100,000 and 100,000.
        assert_eq!(run(&c, "2027-04", "2027-04-10").ratio_3_bp, Some(375));
        let before = run(&c, "2026-12", "2027-04-10");
        assert_eq!(before.baseline, None);
        assert!(before.lines.iter().all(|l| l.status == "noTarget"));
        // A zero version ends the target from then on.
        c.targets.push(Target {
            category_id: "food".into(),
            from_month: "2027-04".into(),
            ..Target::default()
        });
        assert_eq!(run(&c, "2027-04", "2027-04-10").target_total, 0);
        assert_eq!(run(&c, "2027-03", "2027-04-10").target_total, 30_000);
    }
}
