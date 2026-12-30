//! Bills and cash flow: what is due, what is coming in, and the balance day by
//! day. A projection is only read from records; it never writes any.
//!
//! Each obligation is counted once. A bill already in the ledger is not taken
//! again, a card or loan with its own schedule is not also counted as due now,
//! and money in the tax reserve covers the tax it was set aside for.

use crate::budget::{Obligation, PlannedCost, SafeToSpend, Target};
use crate::date::{days_in, Date};
use crate::model::Household;
use crate::schedule::pay_dates;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

const MAX_CENTS: i64 = crate::model::MAX_CENTS;
/// Unpaid items older than this are no longer carried forward.
const OVERDUE_DAYS: i64 = 45;
/// A ledger entry this close to a due date, for the same amount, pays it.
const MATCH_DAYS: u32 = 5;
/// Pay can arrive this many days before its date: weekends and early deposit.
const PAY_EARLY_DAYS: i64 = 4;

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ScheduleKind {
    #[default]
    Bill,
    Income,
    /// A payment to a card or loan. An amount of zero pays the balance owed.
    Payment,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Every {
    Once,
    Week,
    TwoWeeks,
    TwiceMonth,
    #[default]
    Month,
    Quarter,
    HalfYear,
    Year,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Schedule {
    pub id: String,
    pub name: String,
    pub kind: ScheduleKind,
    pub every: Every,
    pub amount: i64,
    /// The bank or cash account paid from or into; empty means the main one.
    pub account_id: String,
    pub category_id: String,
    /// The card or loan a payment goes to.
    pub liability_id: String,
    pub first_date: String,
    /// Twice a month only: the other day (31 means month end).
    pub second_day: Option<u32>,
    pub end_date: Option<String>,
    /// Income only: whether it can be counted on.
    pub confirmed: bool,
    /// The amount changes from bill to bill; `amount` is the usual figure.
    pub variable: bool,
    /// The most to expect, used by the cautious figures; zero means `amount`.
    pub high_amount: i64,
    /// Actual amounts for particular due dates, once known.
    pub bills: Vec<BillAmount>,
    /// Days either side of the due date a ledger entry may pay it.
    pub match_days: Option<u32>,
    /// How far a ledger amount may differ and still pay it.
    pub match_percent_bp: Option<i64>,
    /// Income only: the owner says this is not the pay of any job.
    pub separate: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct BillAmount {
    pub due_date: String,
    pub amount: i64,
}

/// Variable bills match within this much unless told otherwise.
const VARIABLE_PERCENT_BP: i64 = 2_000;

impl Schedule {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.name.trim().is_empty() || self.name.chars().count() > 100 {
            return Err("A name of 1 to 100 characters is required");
        }
        let least = i64::from(self.kind != ScheduleKind::Payment);
        if !(least..=MAX_CENTS).contains(&self.amount) {
            return Err("Enter an amount above zero (zero is only for paying a balance in full)");
        }
        if self.kind == ScheduleKind::Payment && self.liability_id.is_empty() {
            return Err("Choose the card or loan the payment goes to");
        }
        let first = Date::parse(&self.first_date);
        let end = self.end_date.as_deref().map(Date::parse);
        if first.is_none() || end == Some(None) {
            return Err("Dates must be real dates written YYYY-MM-DD");
        }
        if end.flatten() < first && end.is_some() {
            return Err("The end date is before the first date");
        }
        if self.second_day.is_some_and(|d| !(1..=31).contains(&d)) {
            return Err("The second day must be 1 to 31");
        }
        if self.high_amount != 0 && !(self.amount..=MAX_CENTS).contains(&self.high_amount) {
            return Err("The highest amount cannot be less than the usual amount");
        }
        if self
            .bills
            .iter()
            .any(|b| Date::parse(&b.due_date).is_none() || !(0..=MAX_CENTS).contains(&b.amount))
        {
            return Err("Each actual amount needs a real date and an amount of zero or more");
        }
        if self.match_days.is_some_and(|d| d > 15) {
            return Err("Matching days must be 0 to 15");
        }
        if self
            .match_percent_bp
            .is_some_and(|p| !(0..=5_000).contains(&p))
        {
            return Err("The matching amount tolerance must be 0% to 50%");
        }
        Ok(())
    }
}

/// The day `months` after `first`, keeping its day of month where the month has it.
pub(crate) fn add_months(first: Date, months: i64, day: u32) -> Option<Date> {
    let (y, m, _) = first.parts();
    let index = y * 12 + i64::from(m) - 1 + months;
    let (year, month) = (index.div_euclid(12), index.rem_euclid(12) as u32 + 1);
    Date::new(year, month, day.min(days_in(year, month)))
}

/// Dates in `from..=to`.
pub fn occurrences(s: &Schedule, from: Date, to: Date) -> Vec<Date> {
    let Some(first) = Date::parse(&s.first_date) else {
        return Vec::new();
    };
    let to = s
        .end_date
        .as_deref()
        .and_then(Date::parse)
        .map_or(to, |end| end.min(to));
    let anchor = first.parts().2;
    let mut out = Vec::new();
    let mut push = |d: Date| {
        if d >= from && d >= first && d <= to {
            out.push(d);
        }
    };
    match s.every {
        Every::Once => push(first),
        Every::Week | Every::TwoWeeks => {
            let step = if s.every == Every::Week { 7 } else { 14 };
            let mut day = first.0;
            while day <= to.0 {
                push(Date(day));
                day += step;
            }
        }
        _ => {
            let step = match s.every {
                Every::Quarter => 3,
                Every::HalfYear => 6,
                Every::Year => 12,
                _ => 1,
            };
            let mut months = 0;
            while let Some(d) = add_months(first, months, anchor) {
                // The earlier of the month's two dates may still be in range.
                let other = (s.every == Every::TwiceMonth)
                    .then(|| add_months(first, months, s.second_day.unwrap_or(31)))
                    .flatten();
                if d.min(other.unwrap_or(d)) > to {
                    break;
                }
                push(d);
                if let Some(o) = other.filter(|o| *o != d) {
                    push(o);
                }
                months += step;
            }
        }
    }
    out.sort();
    out
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CashSettings {
    /// Where pay arrives and unassigned items are paid; empty means the first account.
    pub main_account: String,
    /// Days to project.
    pub horizon_days: u32,
    /// Savings account holding the tax reserve; empty means it sits in spendable cash.
    pub tax_reserve_account: String,
    /// Default days either side of a due date that a ledger entry may pay it.
    pub match_days: Option<u32>,
    /// Default amount tolerance, basis points.
    pub match_percent_bp: i64,
}

impl CashSettings {
    pub fn horizon(&self) -> i64 {
        i64::from(if self.horizon_days == 0 {
            90
        } else {
            self.horizon_days.clamp(30, 366)
        })
    }
}

#[derive(Clone, Debug, Default, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub name: String,
    pub balance: i64,
}

#[derive(Clone, Debug, Default, serde::Deserialize)]
pub struct Liability {
    pub id: String,
    pub name: String,
    /// A positive amount still owed.
    pub owed: i64,
    pub card: bool,
    /// Required payment and day of month from the debt's terms, if entered.
    pub minimum: i64,
    pub due_day: u32,
    /// The latest card statement, if entered.
    pub statement: Option<Statement>,
    /// Payments posted to the card since the statement date.
    pub paid_since: i64,
    pub pay_in_full: bool,
}

#[derive(Clone, Debug, Default, serde::Deserialize)]
pub struct Statement {
    pub balance: i64,
    pub minimum: i64,
    pub due: String,
}

/// A card's figures, each kept apart.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    pub name: String,
    pub current_balance: i64,
    pub statement_balance: i64,
    pub statement_due: String,
    /// Still unpaid of the statement, and of its minimum payment.
    pub statement_remaining: i64,
    pub minimum_remaining: i64,
    /// Spent since the statement, not yet billed.
    pub unbilled: i64,
    pub pay_in_full: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Matched {
    pub label: String,
    pub due_date: String,
    pub paid_date: String,
    pub expected: i64,
    pub paid: i64,
}

/// One ledger side on a spendable account.
#[derive(Clone, Debug, serde::Deserialize)]
pub struct Posted {
    pub txn_id: String,
    pub date: String,
    pub account_id: String,
    pub amount: i64,
    /// Expense accounts in the same entry.
    pub categories: Vec<String>,
    /// The entry records income, so it is not a transfer between accounts.
    pub income: bool,
}

/// One ledger entry's everyday spending in one category.
#[derive(Clone, Debug, Default)]
pub struct Spent {
    pub txn_id: String,
    pub date: String,
    pub category_id: String,
    pub amount: i64,
}

pub struct Inputs<'a> {
    pub household: &'a Household,
    pub schedules: &'a [Schedule],
    /// Occurrences the owner marked as dealt with: (schedule id, due date).
    pub done: &'a BTreeSet<(String, String)>,
    pub planned: &'a [PlannedCost],
    /// This month's targets.
    pub targets: &'a [Target],
    /// Spendable accounts: checking and cash.
    pub accounts: &'a [Account],
    pub liabilities: &'a [Liability],
    pub posted: &'a [Posted],
    /// Every expense in the ledger, bills included: the forecast finds and
    /// leaves out the ones that paid a bill.
    pub spending: &'a [Spent],
    pub settings: &'a CashSettings,
    pub floor: i64,
    /// Set aside inside spendable cash, apart from the tax reserve.
    pub reserved: i64,
    /// Money already counted in `reserved` for a planned cost, by its id.
    pub covered: &'a BTreeMap<String, i64>,
    pub today: Date,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub date: String,
    pub label: String,
    /// Positive comes in, negative goes out.
    pub amount: i64,
    pub account_id: String,
    /// "bill", "payment", "tax", "cost", "pay" or "income".
    pub kind: &'static str,
    pub confirmed: bool,
    /// Its date has passed and nothing shows it was dealt with.
    pub overdue: bool,
    /// Set for scheduled items, so one can be marked as dealt with.
    pub schedule_id: String,
    pub due_date: String,
    /// Part of it already set aside for it.
    pub covered: i64,
    /// How much more it could be than shown.
    pub high: i64,
    /// A variable bill whose actual amount is not yet known.
    pub estimated: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Point {
    pub date: String,
    pub balance: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountLow {
    pub name: String,
    pub date: String,
    pub balance: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scenario {
    /// "behavioral", "planned" or "conservative".
    pub mode: &'static str,
    /// Everyday spending assumed per 30 days.
    pub everyday_per_month: i64,
    pub points: Vec<Point>,
    pub lowest: Point,
    pub end_balance: i64,
    /// First day the floor and reserves are no longer covered.
    pub below_floor: Option<String>,
    pub below_zero: Option<String>,
    pub account_lows: Vec<AccountLow>,
    /// Payments due on a day their account would be overdrawn.
    pub at_risk: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Allocation {
    pub date: String,
    pub until: String,
    pub income: i64,
    pub obligations: i64,
    pub everyday: i64,
    pub left: i64,
    pub items: Vec<Obligation>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Duplicate {
    pub schedule_id: String,
    pub name: String,
    pub employer: String,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Forecast {
    /// Scheduled income left out because a job already brings that pay.
    pub duplicates: Vec<Duplicate>,
    /// Whether budget targets or recorded history say anything about everyday
    /// spending. When false, the zero used for it is not a figure.
    pub everyday_known: bool,
    pub events: Vec<Event>,
    pub scenarios: Vec<Scenario>,
    pub allocations: Vec<Allocation>,
    pub safe: SafeToSpend,
    pub matched: Vec<Matched>,
    pub cards: Vec<Card>,
    pub notes: Vec<String>,
}

/// Scheduled income that is a job's pay entered a second time. The pay dates
/// and amount must agree, or the name must carry the employer and the amount be
/// close. Each job can account for one schedule.
fn pay_twice(input: &Inputs<'_>, end: Date) -> Vec<Duplicate> {
    let today = input.today;
    let mut taken: BTreeSet<&str> = BTreeSet::new();
    let mut out = Vec::new();
    for s in input
        .schedules
        .iter()
        .filter(|s| s.kind == ScheduleKind::Income && !s.separate)
    {
        let due = occurrences(s, Date(today.0 + 1), end);
        let found = input.household.jobs.iter().find(|job| {
            let Some(net) = input.household.take_home_on(job, today) else {
                return false;
            };
            let pays = pay_dates(job, Date(today.0 - 3), Date(end.0 + 3));
            if taken.contains(job.id.as_str()) || pays.is_empty() || due.is_empty() {
                return false;
            }
            let off = (s.amount - net).abs();
            let expected = pay_dates(job, Date(today.0 + 1), end).len();
            let same_days = due.len() + 1 >= expected
                && due
                    .iter()
                    .all(|d| pays.iter().any(|p| (p.0 - d.0).abs() <= 3));
            let employer = job.employer.trim().to_lowercase();
            let named = !employer.is_empty() && s.name.to_lowercase().contains(&employer);
            (same_days && off <= net / 10) || (named && off <= net / 4)
        });
        if let Some(job) = found {
            taken.insert(job.id.as_str());
            out.push(Duplicate {
                schedule_id: s.id.clone(),
                name: s.name.clone(),
                employer: job.employer.clone(),
            });
        }
    }
    out
}

/// How far back history is read for everyday spending.
const HISTORY_DAYS: i64 = 90;
/// A planned cost is paid this many days either side of its date.
const COST_MATCH_DAYS: u32 = 10;

impl Schedule {
    /// What it comes to in an average month.
    pub fn monthly_amount(&self) -> i64 {
        let (times, months) = match self.every {
            Every::Once => (0, 1),
            Every::Week => (52, 12),
            Every::TwoWeeks => (26, 12),
            Every::TwiceMonth => (2, 1),
            Every::Month => (1, 1),
            Every::Quarter => (1, 3),
            Every::HalfYear => (1, 6),
            Every::Year => (1, 12),
        };
        self.amount * times / months
    }

    /// The same schedule started early enough to cover `from`: a bill entered
    /// with its next due date was usually being paid before that.
    fn since(&self, from: Date) -> Schedule {
        let mut out = self.clone();
        let Some(first) = Date::parse(&self.first_date).filter(|d| *d > from) else {
            return out;
        };
        let start = match self.every {
            Every::Once => return out,
            Every::Week | Every::TwoWeeks => {
                let step = if self.every == Every::Week { 7 } else { 14 };
                Some(Date(first.0 - (first.0 - from.0 + step - 1) / step * step))
            }
            _ => {
                let step = match self.every {
                    Every::Quarter => 3,
                    Every::HalfYear => 6,
                    Every::Year => 12,
                    _ => 1,
                };
                let day = first.parts().2;
                let mut back = (1..=48).filter_map(|n| add_months(first, -n * step, day));
                // Prefer a month that has the day, so later ones keep it.
                back.find(|d| *d <= from && d.parts().2 == day)
            }
        };
        if let Some(start) = start {
            out.first_date = start.text();
        }
        out
    }
}

/// What the ledger shows was bills rather than everyday spending.
struct Billed {
    /// Entries that paid a bill, a debt or a planned cost.
    entries: BTreeSet<String>,
    /// What bills come to in an average month, by the category holding them.
    monthly: BTreeMap<String, i64>,
    /// Bills with no category to take them out of.
    unplaced: Vec<String>,
}

/// Bills are found entry by entry, never by leaving out a whole category.
fn billed(input: &Inputs<'_>, duplicates: &[Duplicate]) -> Billed {
    let today = input.today;
    let from = Date(today.0 - HISTORY_DAYS - i64::from(COST_MATCH_DAYS));
    let named = |c: &str| !c.is_empty() && !c.starts_with("uncategorized");

    // A split entry pays a bill with all its parts together.
    let mut ledger: BTreeMap<&str, (Date, i64, BTreeSet<&str>)> = BTreeMap::new();
    for s in input.spending {
        let Some(date) = Date::parse(&s.date).filter(|d| *d >= from && *d <= today) else {
            continue;
        };
        let e = ledger
            .entry(s.txn_id.as_str())
            .or_insert((date, 0, BTreeSet::new()));
        e.1 += s.amount;
        e.2.insert(s.category_id.as_str());
    }

    let mut schedules: Vec<Schedule> = input
        .schedules
        .iter()
        .filter(|s| s.kind != ScheduleKind::Income && s.amount > 0)
        .filter(|s| !duplicates.iter().any(|d| d.schedule_id == s.id))
        .cloned()
        .collect();
    let written = schedules.len();
    // A debt's required payment, where no schedule says when it is paid.
    for debt in input.liabilities {
        let scheduled = input
            .schedules
            .iter()
            .any(|s| s.kind == ScheduleKind::Payment && s.liability_id == debt.id);
        if scheduled || debt.pay_in_full || debt.owed <= 0 || debt.minimum <= 0 || debt.due_day == 0
        {
            continue;
        }
        let (y, m, _) = today.parts();
        let Some(first) = Date::new(y, m, debt.due_day.min(days_in(y, m))) else {
            continue;
        };
        schedules.push(Schedule {
            name: format!("{} minimum payment", debt.name),
            kind: ScheduleKind::Payment,
            amount: debt.minimum,
            liability_id: debt.id.clone(),
            first_date: first.text(),
            ..Schedule::default()
        });
    }

    let mut used: BTreeSet<String> = BTreeSet::new();
    let mut claim = |due: Date, expected: i64, category: &str, percent: i64, days: i64| {
        let found = ledger
            .iter()
            .filter_map(|(id, (date, amount, categories))| {
                let off = (amount - expected).abs();
                let same = named(category) && categories.iter().all(|c| *c == category);
                // In its own category, a bill that changed price is still it.
                let percent = if same {
                    percent.max(VARIABLE_PERCENT_BP)
                } else {
                    percent
                };
                let slack = crate::percent_of(expected, percent.clamp(0, 5_000) as u32);
                let fits =
                    off == 0 || category.is_empty() || same || !categories.iter().any(|c| named(c));
                let apart = (date.0 - due.0).abs();
                (!used.contains(*id) && *amount > 0 && off <= slack && fits && apart <= days)
                    .then_some((off, !same, apart, *id))
            })
            .min()?;
        used.insert(found.3.to_string());
        let categories = &ledger[found.3].2;
        let single = (categories.len() == 1)
            .then(|| categories.iter().next())
            .flatten();
        Some(single.filter(|c| named(c)).map(|c| c.to_string()))
    };

    let mut dated: Vec<(Date, usize)> = Vec::new();
    for (n, s) in schedules.iter().enumerate() {
        let days = i64::from(
            s.match_days
                .or(input.settings.match_days)
                .unwrap_or(MATCH_DAYS),
        );
        let earlier = s.since(from);
        dated.extend(
            occurrences(&earlier, from, Date(today.0 + days))
                .into_iter()
                .map(|d| (d, n)),
        );
    }
    dated.sort();
    // Where each bill's money actually lands, taken from its latest payment.
    let mut lands: BTreeMap<usize, String> = BTreeMap::new();
    for (due, n) in dated {
        let s = &schedules[n];
        let actual = s.bills.iter().find(|b| b.due_date == due.text());
        let usual = input.settings.match_percent_bp;
        let percent = s
            .match_percent_bp
            .unwrap_or(if s.variable && actual.is_none() {
                usual.max(VARIABLE_PERCENT_BP)
            } else {
                usual
            });
        let days = i64::from(
            s.match_days
                .or(input.settings.match_days)
                .unwrap_or(MATCH_DAYS),
        );
        let expected = actual.map_or(s.amount, |b| b.amount);
        if let Some(Some(category)) = claim(due, expected, &s.category_id, percent, days) {
            lands.insert(n, category);
        }
    }

    let mut out = Billed {
        entries: BTreeSet::new(),
        monthly: BTreeMap::new(),
        unplaced: Vec::new(),
    };
    for (n, s) in schedules.iter().enumerate() {
        let ended = s
            .end_date
            .as_deref()
            .and_then(Date::parse)
            .is_some_and(|e| e < today);
        if ended || s.monthly_amount() == 0 {
            continue;
        }
        let category = lands
            .get(&n)
            .cloned()
            .unwrap_or_else(|| s.category_id.clone());
        if !category.is_empty() {
            *out.monthly.entry(category).or_insert(0) += s.monthly_amount();
        } else if n < written {
            out.unplaced.push(s.name.clone());
        }
    }
    for cost in input.planned {
        if cost.yearly && !cost.category_id.is_empty() {
            *out.monthly.entry(cost.category_id.clone()).or_insert(0) += cost.amount / 12;
        }
        let Some(first) = Date::parse(&cost.due_date) else {
            continue;
        };
        let years: &[i64] = if cost.yearly { &[-12, 0] } else { &[0] };
        for n in years {
            if let Some(due) = add_months(first, *n, first.parts().2) {
                claim(
                    due,
                    cost.amount,
                    &cost.category_id,
                    0,
                    i64::from(COST_MATCH_DAYS),
                );
            }
        }
    }
    out.entries = used;
    out
}

/// Everything expected between the overdue limit and `end`, unpaid items only.
fn events(input: &Inputs<'_>, main: &str, end: Date, result: &mut Forecast) -> Vec<Event> {
    let today = input.today;
    let mut used: BTreeSet<&str> = BTreeSet::new();
    let mut out: Vec<Event> = Vec::new();
    let account = |id: &str| {
        if input.accounts.iter().any(|a| a.id == id) {
            id.to_string()
        } else {
            main.to_string()
        }
    };
    // Balances still to be paid off, so payments stop when a debt is gone.
    let mut owed: BTreeMap<&str, i64> = input
        .liabilities
        .iter()
        .map(|l| (l.id.as_str(), l.owed.max(0)))
        .collect();

    // Card statements: what has been billed, what is left of it, what is not yet billed.
    let mut statements: BTreeMap<&str, (i64, i64, Date)> = BTreeMap::new();
    for debt in input.liabilities.iter().filter(|l| l.card) {
        let Some(statement) = &debt.statement else {
            continue;
        };
        let Some(due) = Date::parse(&statement.due) else {
            continue;
        };
        let remaining = (statement.balance - debt.paid_since).clamp(0, debt.owed.max(0));
        let minimum = (statement.minimum - debt.paid_since).clamp(0, remaining);
        result.cards.push(Card {
            name: debt.name.clone(),
            current_balance: debt.owed,
            statement_balance: statement.balance,
            statement_due: statement.due.clone(),
            statement_remaining: remaining,
            minimum_remaining: minimum,
            unbilled: (debt.owed - remaining).max(0),
            pay_in_full: debt.pay_in_full,
        });
        if today.0 - due.0 > 25 {
            result.notes.push(format!(
                "The statement for {} is out of date: enter the newer one.",
                debt.name
            ));
        }
        statements.insert(debt.id.as_str(), (remaining, minimum, due));
    }

    // Debts with a required payment but no schedule of their own.
    let mut schedules: Vec<Schedule> = input.schedules.to_vec();
    let mut card_due: Vec<(Date, String, i64)> = Vec::new();
    for debt in input.liabilities {
        let scheduled = input
            .schedules
            .iter()
            .any(|s| s.kind == ScheduleKind::Payment && s.liability_id == debt.id);
        if scheduled || debt.owed <= 0 {
            continue;
        }
        let statement = statements.get(debt.id.as_str()).copied();
        if let Some((remaining, minimum, due)) = statement {
            let next = (1..=12)
                .filter_map(|n| add_months(due, n, due.parts().2))
                .find(|d| *d >= today);
            if debt.pay_in_full {
                if remaining > 0 {
                    card_due.push((due, format!("{} statement balance", debt.name), remaining));
                }
                if let Some(next) = next.filter(|_| debt.owed > remaining) {
                    card_due.push((
                        next,
                        format!("{} next statement (not yet billed)", debt.name),
                        debt.owed - remaining,
                    ));
                }
                continue;
            }
            if minimum > 0 {
                card_due.push((due, format!("{} statement minimum", debt.name), minimum));
            }
        }
        if !debt.pay_in_full && debt.minimum > 0 && debt.due_day > 0 {
            let (y, m, _) = today.parts();
            // The statement's month is already counted above.
            let after = statement.map_or(today, |s| today.max(Date(s.2 .0 + 10)));
            let first = Date::new(y, m, debt.due_day.min(days_in(y, m))).and_then(|d| {
                (0..=3)
                    .filter_map(|n| add_months(d, n, debt.due_day))
                    .find(|d| *d >= after)
            });
            // From today on: earlier months cannot be known to be unpaid.
            schedules.push(Schedule {
                name: format!("{} minimum payment", debt.name),
                kind: ScheduleKind::Payment,
                amount: debt.minimum,
                liability_id: debt.id.clone(),
                first_date: first.map(Date::text).unwrap_or_default(),
                ..Schedule::default()
            });
        }
    }
    result.duplicates = pay_twice(input, end);
    let mut dated: Vec<(Date, &Schedule)> = schedules
        .iter()
        .filter(|s| !result.duplicates.iter().any(|d| d.schedule_id == s.id))
        .flat_map(|s| {
            occurrences(s, Date(today.0 - OVERDUE_DAYS), end)
                .into_iter()
                .map(move |d| (d, s))
        })
        .collect();
    dated.sort_by_key(|(d, _)| *d);
    for (due, s) in dated {
        let from = account(&s.account_id);
        let actual = s
            .bills
            .iter()
            .find(|b| b.due_date == due.text())
            .map(|b| b.amount);
        let expected = actual.unwrap_or(s.amount);
        let mut amount = expected;
        let pays_balance = s.kind == ScheduleKind::Payment && s.amount == 0 && actual.is_none();
        if pays_balance {
            let left = owed.get(s.liability_id.as_str()).copied().unwrap_or(0);
            // The first such payment covers the billed statement only.
            amount = match statements.remove(s.liability_id.as_str()) {
                Some((remaining, _, _)) => remaining.min(left),
                None => left,
            };
        }
        let sign = if s.kind == ScheduleKind::Income {
            1
        } else {
            -1
        };
        // A ledger entry near the date pays it, once; the closest one wins.
        let days = i64::from(
            s.match_days
                .or(input.settings.match_days)
                .unwrap_or(MATCH_DAYS),
        );
        let percent = s.match_percent_bp.unwrap_or_else(|| {
            let usual = input.settings.match_percent_bp;
            if s.variable && actual.is_none() {
                usual.max(VARIABLE_PERCENT_BP)
            } else {
                usual
            }
        });
        let slack = crate::percent_of(expected, percent.clamp(0, 5_000) as u32);
        let paid = input
            .posted
            .iter()
            .filter_map(|p| {
                let date = Date::parse(&p.date)?;
                let off = (p.amount * sign - expected).abs();
                // An inexact amount must not belong to some other category.
                let fits = off == 0
                    || s.category_id.is_empty()
                    || p.categories
                        .iter()
                        .all(|c| *c == s.category_id || c.starts_with("uncategorized"));
                (!used.contains(p.txn_id.as_str())
                    && expected > 0
                    && p.account_id == from
                    && p.amount * sign > 0
                    && off <= slack
                    && fits
                    && date <= today
                    && (date.0 - due.0).abs() <= days)
                    .then_some((off, (date.0 - due.0).abs(), p))
            })
            .min_by_key(|(off, apart, _)| (*off, *apart));
        if let Some((_, _, p)) = paid {
            used.insert(p.txn_id.as_str());
            result.matched.push(Matched {
                label: s.name.clone(),
                due_date: due.text(),
                paid_date: p.date.clone(),
                expected,
                paid: p.amount.abs(),
            });
            continue;
        }
        if input.done.contains(&(s.id.clone(), due.text())) {
            continue;
        }
        if s.kind == ScheduleKind::Payment {
            let left = owed.entry(s.liability_id.as_str()).or_insert(0);
            amount = amount.min(*left);
            *left -= amount;
        }
        if amount == 0 {
            continue;
        }
        let overdue = due < today;
        let high = if actual.is_none() && s.kind != ScheduleKind::Income {
            (s.high_amount - amount).max(0)
        } else {
            0
        };
        // Expected money that has not arrived is not counted on.
        if overdue && s.kind == ScheduleKind::Income {
            continue;
        }
        out.push(Event {
            date: due.max(today).text(),
            label: s.name.clone(),
            amount: sign * amount,
            account_id: from,
            kind: match s.kind {
                ScheduleKind::Bill => "bill",
                ScheduleKind::Payment => "payment",
                ScheduleKind::Income => "income",
            },
            confirmed: s.kind != ScheduleKind::Income || s.confirmed,
            overdue,
            schedule_id: s.id.clone(),
            due_date: due.text(),
            covered: 0,
            high,
            estimated: s.variable && actual.is_none(),
        });
    }

    let mut single = |date: Date, label: String, amount: i64, kind, confirmed, due: Date| {
        out.push(Event {
            date: date.text(),
            label,
            amount,
            account_id: main.to_string(),
            kind,
            confirmed,
            overdue: due < today,
            schedule_id: String::new(),
            due_date: due.text(),
            covered: 0,
            high: 0,
            estimated: false,
        });
    };
    for (due, label, amount) in card_due {
        if due <= end {
            single(due.max(today), label, -amount, "payment", true, due);
        }
    }

    // Cards with no schedule or terms: the whole balance is treated as due now.
    for debt in input.liabilities.iter().filter(|l| l.card && l.owed > 0) {
        let covered = schedules
            .iter()
            .any(|s| s.kind == ScheduleKind::Payment && s.liability_id == debt.id)
            || (debt.statement.is_some() && debt.pay_in_full);
        if !covered {
            single(
                today,
                format!("{} balance (no payment schedule)", debt.name),
                -debt.owed,
                "payment",
                true,
                today,
            );
        }
    }
    for tax in &input.household.tax_items {
        let unpaid = tax.amount - tax.paid;
        if let Some(due) = Date::parse(&tax.due_date).filter(|d| *d <= end && unpaid > 0) {
            single(due.max(today), tax.label.clone(), -unpaid, "tax", true, due);
        }
    }
    let mut covers: Vec<(String, String, i64)> = Vec::new();
    for cost in input.planned {
        let mut left = input.covered.get(&cost.id).copied().unwrap_or(0);
        let Some(first) = Date::parse(&cost.due_date) else {
            continue;
        };
        let mut due = first;
        let mut n = 0;
        while due <= end {
            if due >= today {
                single(due, cost.label.clone(), -cost.amount, "cost", true, due);
                let cover = left.min(cost.amount);
                left -= cover;
                if cover > 0 {
                    covers.push((cost.label.clone(), due.text(), cover));
                }
            }
            n += 12;
            match add_months(first, n, first.parts().2).filter(|_| cost.yearly) {
                Some(next) => due = next,
                None => break,
            }
        }
    }
    for job in &input.household.jobs {
        let dates = pay_dates(job, today, end);
        if dates.is_empty() {
            continue;
        }
        if input.household.take_home_on(job, today).is_none() {
            result.notes.push(format!(
                "Pay from {} is left out: enter a regular paycheck so take-home is known.",
                job.employer
            ));
            continue;
        }
        for date in dates {
            if let Some(net) = input.household.take_home_on(job, date) {
                // Pay already in the bank is in the balance, not still to come.
                // An estimate can be further off than a paystub's figure.
                let slack = net / if job.take_home_estimated { 4 } else { 10 };
                let arrived = input
                    .posted
                    .iter()
                    .filter_map(|p| {
                        let on = Date::parse(&p.date)?;
                        let off = (p.amount - net).abs();
                        (p.income
                            && off <= slack
                            && on <= today
                            && (date.0 - PAY_EARLY_DAYS..=date.0).contains(&on.0)
                            && !used.contains(p.txn_id.as_str()))
                        .then_some((off, date.0 - on.0, p.txn_id.as_str()))
                    })
                    .min();
                if let Some((_, _, txn)) = arrived {
                    used.insert(txn);
                    continue;
                }
                // Supplemental income is never counted on.
                single(
                    date,
                    format!("Pay: {}", job.employer),
                    net,
                    "pay",
                    !job.supplemental,
                    date,
                );
            }
        }
    }
    // Pay worked out from gross, not from a paystub, is marked as an estimate.
    let guessed: BTreeSet<String> = input
        .household
        .jobs
        .iter()
        .filter(|j| j.take_home_estimated)
        .map(|j| format!("Pay: {}", j.employer))
        .collect();
    for event in out.iter_mut().filter(|e| e.kind == "pay") {
        event.estimated = guessed.contains(&event.label);
    }
    for (label, due, cover) in covers {
        if let Some(e) = out
            .iter_mut()
            .find(|e| e.kind == "cost" && e.covered == 0 && e.label == label && e.due_date == due)
        {
            e.covered = cover;
        }
    }
    out.sort_by(|a, b| (&a.date, a.amount).cmp(&(&b.date, b.amount)));
    out
}

pub fn forecast(input: &Inputs<'_>) -> Forecast {
    let today = input.today;
    let end = Date(today.0 + input.settings.horizon());
    let mut out = Forecast::default();
    let main = input
        .accounts
        .iter()
        .find(|a| a.id == input.settings.main_account)
        .or_else(|| input.accounts.first())
        .map(|a| a.id.clone())
        .unwrap_or_default();
    if input.accounts.is_empty() {
        out.notes
            .push("Add a checking or cash account to project balances.".into());
    }
    out.events = events(input, &main, end, &mut out);
    if input.schedules.is_empty() {
        out.notes.push(
            "No bills are scheduled yet, so only cards, debts, tax items and planned costs are counted."
                .into(),
        );
    }

    // Targets are a category's whole total, so its bills come out of it.
    let bills = billed(input, &out.duplicates);
    let mut targets: BTreeMap<&str, i64> = BTreeMap::new();
    for t in input.targets {
        *targets.entry(t.category_id.as_str()).or_insert(0) += t.amount;
    }
    let planned_month: i64 = targets
        .iter()
        .map(|(category, amount)| {
            (amount - bills.monthly.get(*category).copied().unwrap_or(0)).max(0)
        })
        .sum();
    if targets.values().any(|a| *a > 0) && !bills.unplaced.is_empty() {
        out.notes.push(format!(
            "No category is known for {}, so a spending target may count it a second time: choose one.",
            bills.unplaced.join(", ")
        ));
    }
    let first_day = input
        .spending
        .iter()
        .filter_map(|s| Date::parse(&s.date))
        .min();
    let history = first_day.map_or(0, |d| (today.0 - d.0).clamp(0, HISTORY_DAYS));
    let recent: i64 = input
        .spending
        .iter()
        .filter(|s| {
            !bills.entries.contains(&s.txn_id)
                && Date::parse(&s.date).is_some_and(|d| d.0 >= today.0 - history && d < today)
        })
        .map(|s| s.amount)
        .sum::<i64>()
        .max(0);
    // Less than a month on record is not stretched into one: a few days with a
    // large purchase would be forecast as that purchase many times over.
    let behaved_month = if history > 0 {
        recent * 30 / history.max(30)
    } else {
        0
    };
    if history < 30 {
        out.notes.push(
            "Less than a month of spending history: the behavioral forecast is a rough estimate."
                .into(),
        );
    }

    out.everyday_known = targets.values().any(|a| *a > 0) || history > 0;

    let reserve = input.household.preferences.tax_reserve;
    // A reserve kept in savings is already outside spendable cash.
    let inside = input.settings.tax_reserve_account.is_empty();
    let start_total: i64 = input.accounts.iter().map(|a| a.balance).sum();
    let days = end.0 - today.0;

    for (mode, per_month) in [
        ("behavioral", behaved_month),
        ("planned", planned_month),
        ("conservative", planned_month.max(behaved_month)),
    ] {
        let mut balances: BTreeMap<&str, i64> = input
            .accounts
            .iter()
            .map(|a| (a.id.as_str(), a.balance))
            .collect();
        let mut lows: BTreeMap<&str, (i64, String)> = input
            .accounts
            .iter()
            .map(|a| (a.id.as_str(), (a.balance, today.text())))
            .collect();
        let mut held = if inside { reserve } else { 0 };
        let mut set_aside = input.reserved;
        let mut spent = 0;
        let mut total = start_total;
        let mut scenario = Scenario {
            mode,
            everyday_per_month: per_month,
            points: Vec::new(),
            lowest: Point {
                date: today.text(),
                balance: start_total,
            },
            end_balance: start_total,
            below_floor: None,
            below_zero: None,
            account_lows: Vec::new(),
            at_risk: Vec::new(),
        };
        for offset in 0..=days {
            let date = Date(today.0 + offset).text();
            let day: Vec<&Event> = out
                .events
                .iter()
                .filter(|e| e.date == date && (mode != "conservative" || e.confirmed))
                .collect();
            for e in &day {
                // The cautious figures assume a variable bill comes in high.
                let amount = if mode == "conservative" {
                    e.amount - e.high
                } else {
                    e.amount
                };
                if let Some(b) = balances.get_mut(e.account_id.as_str()) {
                    *b += amount;
                }
                total += amount;
                // Tax paid out comes from the money set aside for it.
                if e.kind == "tax" {
                    held = (held + e.amount).max(0);
                }
                set_aside = (set_aside - e.covered).max(0);
            }
            // Cumulative, so rounding never drifts.
            let due_so_far = per_month * offset / 30;
            let everyday = due_so_far - spent;
            spent = due_so_far;
            total -= everyday;
            if let Some(b) = balances.get_mut(main.as_str()) {
                *b -= everyday;
            }
            for e in day.iter().filter(|e| e.amount < 0) {
                if balances.get(e.account_id.as_str()).is_some_and(|b| *b < 0) {
                    scenario.at_risk.push(format!("{} on {}", e.label, e.date));
                }
            }
            for (id, balance) in &balances {
                if let Some(low) = lows.get_mut(id) {
                    if *balance < low.0 {
                        *low = (*balance, date.clone());
                    }
                }
            }
            if total < scenario.lowest.balance {
                scenario.lowest = Point {
                    date: date.clone(),
                    balance: total,
                };
            }
            if scenario.below_floor.is_none() && total < input.floor + held + set_aside {
                scenario.below_floor = Some(date.clone());
            }
            if scenario.below_zero.is_none() && total < 0 {
                scenario.below_zero = Some(date.clone());
            }
            scenario.points.push(Point {
                date,
                balance: total,
            });
        }
        scenario.end_balance = total;
        scenario.account_lows = input
            .accounts
            .iter()
            .filter_map(|a| {
                lows.get(a.id.as_str()).map(|(balance, date)| AccountLow {
                    name: a.name.clone(),
                    date: date.clone(),
                    balance: *balance,
                })
            })
            .collect();
        out.scenarios.push(scenario);
    }

    // Windows between the pay days that can be counted on.
    let pay_days: BTreeSet<&str> = out
        .events
        .iter()
        .filter(|e| e.kind == "pay" && e.confirmed)
        .map(|e| e.date.as_str())
        .collect();
    // Today's pay has not arrived, so the money must last until the one after.
    let next_pay = pay_days
        .iter()
        .filter_map(|d| Date::parse(d))
        .find(|d| *d > today);
    let until = next_pay.unwrap_or_else(|| {
        out.notes
            .push("No upcoming pay date is known; safe-to-spend looks 30 days ahead.".into());
        Date(today.0 + 30)
    });
    let due = |from: &str, to: &str| -> Vec<Obligation> {
        out.events
            .iter()
            .filter(|e| e.amount < 0 && e.date.as_str() >= from && e.date.as_str() < to)
            .map(|e| Obligation {
                label: e.label.clone(),
                amount: e.high - e.amount,
                due_date: e.due_date.clone(),
            })
            .collect()
    };
    let obligations = due(&today.text(), &until.text());
    let total: i64 = obligations.iter().map(|o| o.amount).sum();
    let tax_due: i64 = out
        .events
        .iter()
        .filter(|e| e.kind == "tax" && e.date < until.text())
        .map(|e| -e.amount)
        .sum();
    let covered_due: i64 = out
        .events
        .iter()
        .filter(|e| e.date < until.text())
        .map(|e| e.covered)
        .sum();
    let reserved = (input.reserved - covered_due).max(0)
        + if inside {
            (reserve - tax_due).max(0)
        } else {
            0
        };
    let everyday = out
        .everyday_known
        .then(|| planned_month.max(behaved_month) * (until.0 - today.0).max(0) / 30);
    out.safe = SafeToSpend {
        cash: start_total,
        obligations,
        obligations_total: total,
        reserved,
        floor: input.floor,
        everyday,
        amount: start_total - total - reserved - input.floor - everyday.unwrap_or(0),
        until: until.text(),
    };

    let days_list: Vec<&str> = pay_days.iter().copied().collect();
    for window in days_list.windows(2).take(6) {
        let (date, next) = (window[0], window[1]);
        let income = out
            .events
            .iter()
            .filter(|e| {
                e.amount > 0 && e.confirmed && e.date.as_str() >= date && e.date.as_str() < next
            })
            .map(|e| e.amount)
            .sum::<i64>();
        let items = due(date, next);
        let obligations = items.iter().map(|o| o.amount).sum();
        let length = Date::parse(next).map_or(0, |n| n.0) - Date::parse(date).map_or(0, |d| d.0);
        let everyday = planned_month.max(behaved_month) * length / 30;
        out.allocations.push(Allocation {
            date: date.into(),
            until: next.into(),
            income,
            obligations,
            everyday,
            left: income - obligations - everyday,
            items,
        });
    }
    out
}

#[cfg(test)]
#[path = "cashflow_tests.rs"]
mod tests;
