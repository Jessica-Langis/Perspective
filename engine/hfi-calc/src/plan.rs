//! Savings goals and debt repayment, simulated a month at a time. A plan is
//! advice worked from records: it moves no money and writes no ledger entry.

use crate::cashflow::add_months;
use crate::date::{days_in, Date};
use serde::{Deserialize, Serialize};

const MAX_CENTS: i64 = crate::model::MAX_CENTS;
const MAX_MONTHS: i64 = 600;

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Strategy {
    /// Highest rate first.
    #[default]
    Avalanche,
    /// Smallest balance first.
    Snowball,
    /// Largest required payment for its balance first.
    CashFlow,
    /// Small balances first, then highest rate.
    Hybrid,
}

impl Strategy {
    pub const ALL: [Strategy; 4] = [
        Strategy::Avalanche,
        Strategy::Snowball,
        Strategy::CashFlow,
        Strategy::Hybrid,
    ];
}

/// What a card or loan requires, entered by the owner. The balance comes from
/// the ledger.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DebtTerms {
    pub account_id: String,
    pub apr_bp: i64,
    /// The whole required monthly payment.
    pub minimum: i64,
    /// Part of the payment that goes to escrow, not to the debt.
    pub escrow: i64,
    pub due_day: u32,
    /// Interest is worked out daily rather than monthly.
    pub daily: bool,
    pub promo_apr_bp: i64,
    /// Last day of a promotional rate; empty means none.
    pub promo_ends: String,
    /// Interest at the normal rate is charged if any balance remains.
    pub deferred_interest: bool,
    /// Paid as required, never faster.
    pub excluded: bool,
    /// Above zero: paid before the strategy's order, lowest number first.
    pub priority: u32,
    /// A card cleared each statement: not revolving debt.
    pub pay_in_full: bool,
    /// The latest card statement; an empty date means none entered.
    pub statement_date: String,
    pub statement_balance: i64,
    pub statement_minimum: i64,
    pub statement_due: String,
    /// Rates that take effect on a date: announced ones, or the owner's own
    /// assumptions. `apr_bp` applies before the first.
    pub rate_changes: Vec<RateChange>,
    /// Assumed movement each full year after the last dated rate, in basis
    /// points; zero holds the rate. For variable-rate debts.
    pub yearly_change_bp: i64,
    /// The assumption never passes this; zero means no ceiling.
    pub rate_cap_bp: i64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct RateChange {
    pub from: String,
    pub apr_bp: i64,
}

impl DebtTerms {
    /// The normal (not promotional) rate on a date. The yearly assumption
    /// counts from the last dated change on or before the date, or from
    /// `assume_from` when there is none.
    pub fn rate_on(&self, date: Date, assume_from: Date) -> i64 {
        let latest = self
            .rate_changes
            .iter()
            .filter_map(|c| Date::parse(&c.from).map(|d| (d, c.apr_bp)))
            .filter(|(d, _)| *d <= date)
            .max_by_key(|(d, _)| *d);
        let (anchor, rate) = match latest {
            Some((d, rate)) => (d.max(assume_from), rate),
            None => (assume_from, self.apr_bp),
        };
        if self.yearly_change_bp == 0 {
            return rate;
        }
        let ((y0, m0, _), (y1, m1, _)) = (anchor.parts(), date.parts());
        let between = (y1 - y0) * 12 + i64::from(m1) - i64::from(m0);
        let years = between.max(0) / 12;
        let ceiling = match self.rate_cap_bp {
            0 => 100_000,
            cap => cap,
        };
        let moved = rate + self.yearly_change_bp * years;
        // A ceiling below today's rate does not lower it.
        moved.clamp(0, ceiling.max(rate))
    }

    /// Every rate moved by the same amount, for a stress test.
    pub fn shift_rates(&mut self, by: i64) {
        self.apr_bp = (self.apr_bp + by).max(0);
        for change in &mut self.rate_changes {
            change.apr_bp = (change.apr_bp + by).max(0);
        }
        if self.rate_cap_bp > 0 {
            self.rate_cap_bp = (self.rate_cap_bp + by).max(1);
        }
    }

    pub fn validate(&self) -> Result<(), &'static str> {
        if self.rate_changes.len() > 60 {
            return Err("Enter at most 60 rate changes for one debt");
        }
        for (i, change) in self.rate_changes.iter().enumerate() {
            if Date::parse(&change.from).is_none() {
                return Err("Each rate change needs a real date written YYYY-MM-DD");
            }
            if !(0..=100_000).contains(&change.apr_bp) {
                return Err("Rates must be between 0% and 1000%");
            }
            if self.rate_changes[..i].iter().any(|c| c.from == change.from) {
                return Err("Two rate changes cannot start on the same date");
            }
        }
        if !(-2_000..=2_000).contains(&self.yearly_change_bp)
            || !(0..=100_000).contains(&self.rate_cap_bp)
        {
            return Err(
                "The assumed yearly change is at most 20 points, and the ceiling at most 1000%",
            );
        }
        if !(0..=100_000).contains(&self.apr_bp) || !(0..=100_000).contains(&self.promo_apr_bp) {
            return Err("Rates must be between 0% and 1000%");
        }
        if !(i64::from(!self.pay_in_full)..=MAX_CENTS).contains(&self.minimum) {
            return Err("Enter the required monthly payment");
        }
        if self.escrow < 0 || (self.escrow > 0 && self.escrow >= self.minimum) {
            return Err("Escrow must be less than the payment");
        }
        if !(1..=31).contains(&self.due_day) {
            return Err("The due day must be 1 to 31");
        }
        if !self.promo_ends.is_empty() && Date::parse(&self.promo_ends).is_none() {
            return Err("Dates must be real dates written YYYY-MM-DD");
        }
        if self.priority > 99 {
            return Err("Priority must be 0 to 99");
        }
        if !self.statement_date.is_empty() {
            let dates = Date::parse(&self.statement_date).zip(Date::parse(&self.statement_due));
            if dates.is_none_or(|(issued, due)| due < issued) {
                return Err("Enter the statement's date and a due date on or after it");
            }
            if !(0..=MAX_CENTS).contains(&self.statement_balance)
                || !(0..=self.statement_balance).contains(&self.statement_minimum)
            {
                return Err("The minimum payment cannot exceed the statement balance");
            }
        }
        Ok(())
    }
}

/// An emergency, sinking, project or protected fund. The tax reserve is kept
/// apart and is not a bucket.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Bucket {
    pub id: String,
    pub name: String,
    /// "emergency", "sinking", "project" or "protected".
    pub kind: String,
    pub target: i64,
    pub target_date: String,
    /// Money already set aside for it.
    pub allocated: i64,
    /// The account holding it; empty means checking and cash.
    pub account_id: String,
    /// The planned cost it saves for, if any.
    pub planned_cost_id: String,
    pub priority: u32,
}

impl Bucket {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.name.trim().is_empty() || self.name.chars().count() > 100 {
            return Err("A name of 1 to 100 characters is required");
        }
        if !["emergency", "sinking", "project", "protected"].contains(&self.kind.as_str()) {
            return Err("Choose what kind of fund it is");
        }
        let amounts = [self.target, self.allocated];
        if amounts.iter().any(|a| !(0..=MAX_CENTS).contains(a)) {
            return Err("Amounts must be zero or more");
        }
        if !self.target_date.is_empty() && Date::parse(&self.target_date).is_none() {
            return Err("Dates must be real dates written YYYY-MM-DD");
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PlanSettings {
    pub strategy: Strategy,
    /// Share of spare money that goes to savings goals while debts remain.
    pub savings_share_bp: i64,
    /// Hybrid: balances up to this are cleared first.
    pub quick_win_limit: i64,
    /// Spare money a month, replacing the computed figure.
    pub monthly_extra: Option<i64>,
    pub supplemental_debt_bp: i64,
    pub supplemental_savings_bp: i64,
    /// Count supplemental income in the plan. It is never relied on otherwise.
    pub include_supplemental: bool,
}

impl Default for PlanSettings {
    fn default() -> Self {
        Self {
            strategy: Strategy::Avalanche,
            savings_share_bp: 3_000,
            quick_win_limit: 100_000,
            monthly_extra: None,
            supplemental_debt_bp: 5_000,
            supplemental_savings_bp: 3_000,
            include_supplemental: true,
        }
    }
}

impl PlanSettings {
    pub fn validate(&self) -> Result<(), &'static str> {
        let shares = [
            self.savings_share_bp,
            self.supplemental_debt_bp,
            self.supplemental_savings_bp,
        ];
        if shares.iter().any(|s| !(0..=10_000).contains(s))
            || self.supplemental_debt_bp + self.supplemental_savings_bp > 10_000
        {
            return Err("Shares must be 0% to 100%, and supplemental shares at most 100% together");
        }
        let amounts = [self.quick_win_limit, self.monthly_extra.unwrap_or(0)];
        if amounts.iter().any(|a| !(0..=MAX_CENTS).contains(a)) {
            return Err("Amounts must be zero or more");
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Default)]
pub struct Debt {
    pub name: String,
    pub owed: i64,
    pub terms: DebtTerms,
    /// The month it is taken on; zero means it is owed now.
    pub starts: i64,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Feasibility {
    pub income: i64,
    pub spending: i64,
    pub minimums: i64,
    pub tax_funding: i64,
    /// One-off amount needed to restore the cash floor.
    pub floor_gap: i64,
    pub shortfall: i64,
    /// Spare each month after required payments and tax.
    pub surplus: i64,
    /// What binds when it does not fit.
    pub binding: Vec<&'static str>,
}

/// Whether required payments, tax funding and the cash floor fit.
pub fn feasibility(
    income: i64,
    spending: i64,
    minimums: i64,
    tax_funding: i64,
    floor_gap: i64,
) -> Feasibility {
    let available = income - spending;
    let shortfall = (minimums + tax_funding + floor_gap - available).max(0);
    let mut binding = Vec::new();
    if shortfall > 0 {
        for (amount, name) in [
            (minimums, "required payments"),
            (tax_funding, "tax funding"),
            (floor_gap, "cash floor"),
        ] {
            if amount > 0 {
                binding.push(name);
            }
        }
        if available <= 0 {
            binding.push("spending");
        }
    }
    Feasibility {
        income,
        spending,
        minimums,
        tax_funding,
        floor_gap,
        shortfall,
        surplus: (available - minimums - tax_funding).max(0),
        binding,
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Payoff {
    pub name: String,
    pub excluded: bool,
    pub months: Option<i64>,
    pub date: Option<String>,
    pub interest: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoalResult {
    pub name: String,
    pub allocated: i64,
    pub target: i64,
    /// Needed each month to meet the target date.
    pub required_per_month: Option<i64>,
    pub months: Option<i64>,
    pub date: Option<String>,
    /// False when it has a date and will miss it, or is never reached.
    pub on_course: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Point {
    pub month: i64,
    pub debt: i64,
    pub savings: i64,
    /// Debt interest charged up to and including this month.
    pub interest: i64,
    /// Costs that savings could not cover, not yet made up.
    pub short: i64,
    /// Unassigned money and emergency funds: what can meet any cost.
    pub liquid: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    /// When each goal, in the order of `goals`, is funded for good.
    #[serde(skip)]
    pub lasting_goals: Vec<Option<String>>,
    pub strategy: Strategy,
    pub savings_share_bp: i64,
    /// Months until every debt is paid; absent if never within 50 years.
    pub months: Option<i64>,
    pub debt_free: Option<String>,
    pub interest: i64,
    /// Against paying only what is required; absent when that never clears the debt.
    pub interest_saved: Option<i64>,
    pub savings_after_year: i64,
    pub payoffs: Vec<Payoff>,
    pub goals: Vec<GoalResult>,
    pub missed_deadlines: Vec<String>,
    pub points: Vec<Point>,
}

pub struct Run<'a> {
    pub debts: &'a [Debt],
    pub goals: &'a [Bucket],
    /// Spare money a month beyond the required payments.
    pub extra: i64,
    /// Taken from the first month only.
    pub first_month_less: i64,
    pub strategy: Strategy,
    pub savings_share_bp: i64,
    pub quick_win_limit: i64,
    /// Freed payments stay in the plan. False gives "required payments only".
    pub rollover: bool,
    pub today: Date,
    /// Extra or missing money in particular months, from month 1.
    pub flows: &'a [i64],
    /// Money on hand that can absorb a cost.
    pub opening: i64,
    /// A month that does not pay for itself draws on savings.
    pub draw_savings: bool,
}

/// Far above any real balance, so sums stay inside the number type.
const BALANCE_LIMIT: i64 = 1_000_000_000_000_000;

fn part(amount: i64, rate_bp: i64, days: Option<u32>) -> i64 {
    let (top, bottom) = match days {
        Some(d) => (
            i128::from(amount) * i128::from(rate_bp) * i128::from(d),
            3_650_000,
        ),
        None => (i128::from(amount) * i128::from(rate_bp), 120_000),
    };
    ((top + bottom / 2) / bottom) as i64
}

/// The order spare money is applied in.
fn order(run: &Run<'_>, balances: &[i64], rates: &[i64]) -> Vec<usize> {
    let mut open: Vec<usize> = (0..run.debts.len())
        .filter(|i| balances[*i] > 0 && !run.debts[*i].terms.excluded)
        .collect();
    open.sort_by_key(|&i| {
        let terms = &run.debts[i].terms;
        let first = if terms.priority == 0 {
            100
        } else {
            terms.priority
        };
        let small = balances[i] <= run.quick_win_limit;
        let by = match run.strategy {
            Strategy::Avalanche => (0, -rates[i], balances[i]),
            Strategy::Snowball => (0, balances[i], -rates[i]),
            // Parts per million of the balance freed by clearing it.
            Strategy::CashFlow => (
                0,
                -((i128::from(terms.minimum - terms.escrow) * 1_000_000 / i128::from(balances[i]))
                    as i64),
                balances[i],
            ),
            Strategy::Hybrid if small => (0, balances[i], -rates[i]),
            Strategy::Hybrid => (1, -rates[i], balances[i]),
        };
        (first, by)
    });
    open
}

fn emergency(goals: &[&Bucket], held: &[i64]) -> i64 {
    goals
        .iter()
        .zip(held)
        .filter(|(g, _)| g.kind == "emergency")
        .map(|(_, h)| *h)
        .sum()
}

pub fn simulate(run: &Run<'_>) -> Outcome {
    let count = run.debts.len();
    let mut balances: Vec<i64> = run
        .debts
        .iter()
        .map(|d| if d.starts == 0 { d.owed.max(0) } else { 0 })
        .collect();
    let mut deferred = vec![0i64; count];
    let mut interest = vec![0i64; count];
    let mut paid_off: Vec<Option<i64>> = balances
        .iter()
        .zip(run.debts)
        .map(|(b, d)| (*b == 0 && d.starts == 0).then_some(0))
        .collect();
    let last_start = run.debts.iter().map(|d| d.starts).max().unwrap_or(0);
    let required: i64 = run
        .debts
        .iter()
        .filter(|d| d.owed > 0 && d.starts == 0)
        .map(|d| d.terms.minimum - d.terms.escrow)
        .sum();
    let mut goals: Vec<&Bucket> = run.goals.iter().collect();
    goals.sort_by_key(|g| {
        (
            if g.priority == 0 { 100 } else { g.priority },
            g.kind != "emergency",
        )
    });
    let mut held: Vec<i64> = goals.iter().map(|g| g.allocated).collect();
    // The month since which each goal has stayed funded: money drawn from it
    // later clears it until the goal is made up again.
    let mut lasting: Vec<Option<i64>> = goals
        .iter()
        .map(|g| (g.allocated >= g.target).then_some(0))
        .collect();
    let mut reached: Vec<Option<i64>> = goals
        .iter()
        .map(|g| (g.allocated >= g.target).then_some(0))
        .collect();
    let mut unassigned = run.opening.max(0);
    let mut short = 0;
    let (y, m, _) = run.today.parts();
    let start = Date::new(y, m, 1).unwrap_or(run.today);
    let month_date = |n: i64, day: u32| add_months(start, n, day).unwrap_or(run.today);
    let mut missed: Vec<String> = Vec::new();
    let mut points = vec![Point {
        month: 0,
        debt: balances.iter().sum(),
        savings: held.iter().sum::<i64>() + unassigned,
        interest: 0,
        short: 0,
        liquid: unassigned + emergency(&goals, &held),
    }];
    let mut year_savings = None;
    let mut months = (last_start == 0 && balances.iter().all(|b| *b == 0)).then_some(0);

    for month in 1..=MAX_MONTHS {
        let mut rates = vec![0; count];
        let mut money = if month == 1 {
            run.extra - run.first_month_less
        } else {
            run.extra
        };
        let mut deadline = vec![0; count];
        money += run.flows.get(month as usize - 1).copied().unwrap_or(0);
        for i in 0..count {
            if run.debts[i].starts == month {
                balances[i] = run.debts[i].owed.max(0);
            }
        }
        for i in 0..count {
            let terms = &run.debts[i].terms;
            let due = month_date(month, terms.due_day.max(1));
            let ends = Date::parse(&terms.promo_ends);
            let promo = ends.is_some_and(|e| due <= e);
            let normal = terms.rate_on(due, run.today);
            rates[i] = if promo { terms.promo_apr_bp } else { normal };
            if balances[i] == 0 {
                continue;
            }
            // Deferred interest falls due in the first month after the promotion.
            if !promo && deferred[i] > 0 {
                balances[i] += deferred[i];
                interest[i] += deferred[i];
                deferred[i] = 0;
                missed.push(format!(
                    "{}: deferred interest charged after {}",
                    run.debts[i].name, terms.promo_ends
                ));
            }
            let (yy, mm, _) = due.parts();
            let days = terms.daily.then(|| days_in(yy, mm));
            if promo && terms.deferred_interest {
                deferred[i] += part(balances[i], normal, days);
                let left = (month..=MAX_MONTHS)
                    .take_while(|n| ends.is_some_and(|e| month_date(*n, terms.due_day) <= e))
                    .count() as i64;
                deadline[i] = (balances[i] + left - 1) / left.max(1);
            }
            let charge = part(balances[i], rates[i], days);
            // A rate far above the payment can grow a balance without end.
            balances[i] = balances[i].saturating_add(charge).min(BALANCE_LIMIT);
            interest[i] = interest[i].saturating_add(charge).min(BALANCE_LIMIT);
        }
        if run.rollover {
            money += required;
        }
        // Required payments first.
        let mut paid = vec![0; count];
        for i in 0..count {
            let terms = &run.debts[i].terms;
            paid[i] = (terms.minimum - terms.escrow).min(balances[i]);
            balances[i] -= paid[i];
            if run.rollover {
                money -= paid[i];
            }
        }
        let mut free = if run.rollover { money.max(0) } else { 0 };
        if run.draw_savings && money < 0 {
            // Unassigned money first, then the least important goals.
            // Protected money is never drawn: what is left counts as short.
            let mut need = -money;
            let take = need.min(unassigned);
            unassigned -= take;
            need -= take;
            for g in (0..held.len()).rev() {
                if goals[g].kind == "protected" {
                    continue;
                }
                let take = need.min(held[g]);
                held[g] -= take;
                need -= take;
            }
            short += need;
        }
        // A shortfall is made up before anything else.
        let repaid = free.min(short);
        short -= repaid;
        free -= repaid;
        // Then what a deferred-interest deadline needs.
        for i in 0..count {
            if deadline[i] > 0 && !run.debts[i].terms.excluded {
                let more = (deadline[i] - paid[i]).max(0).min(balances[i]).min(free);
                balances[i] -= more;
                free -= more;
            }
        }
        // Savings and debts at the same time.
        let debts_open = order(run, &balances, &rates);
        let goals_open = held.iter().zip(&goals).any(|(h, g)| *h < g.target);
        let mut saving = if debts_open.is_empty() {
            free
        } else if goals_open || goals.is_empty() {
            (i128::from(free) * i128::from(run.savings_share_bp) / 10_000) as i64
        } else {
            0
        };
        free -= saving;
        for i in debts_open {
            let pay = free.min(balances[i]);
            balances[i] -= pay;
            free -= pay;
        }
        saving += free;
        // Dated goals get what they need each month, then the rest fills in order.
        for pass in 0..2 {
            for (g, goal) in goals.iter().enumerate() {
                let left = (goal.target - held[g]).max(0);
                let need = match Date::parse(&goal.target_date) {
                    _ if pass == 1 => left,
                    Some(date) => {
                        let remaining = (month..=MAX_MONTHS)
                            .take_while(|n| month_date(*n, 1) <= date)
                            .count() as i64;
                        (left + remaining.max(1) - 1) / remaining.max(1)
                    }
                    None => 0,
                };
                let add = need.min(left).min(saving);
                held[g] += add;
                saving -= add;
                if held[g] >= goal.target && reached[g].is_none() {
                    reached[g] = Some(month);
                }
            }
        }
        unassigned += saving;
        for (g, goal) in goals.iter().enumerate() {
            if held[g] >= goal.target {
                lasting[g].get_or_insert(month);
            } else {
                lasting[g] = None;
            }
        }
        for i in 0..count {
            if balances[i] == 0 && run.debts[i].starts <= month {
                paid_off[i].get_or_insert(month);
                deferred[i] = 0;
            }
        }
        let total_savings = held.iter().sum::<i64>() + unassigned;
        points.push(Point {
            month,
            debt: balances.iter().sum(),
            savings: total_savings,
            interest: interest.iter().sum(),
            short,
            liquid: unassigned + emergency(&goals, &held),
        });
        if month == 12 {
            year_savings = Some(total_savings);
        }
        if months.is_none() && month >= last_start && balances.iter().all(|b| *b == 0) {
            months = Some(month);
        }
        let flows_done = month >= run.flows.len() as i64;
        // A goal drawn on is followed until it is made up, if money is coming in.
        let refilling = run.extra > 0
            && reached
                .iter()
                .zip(&lasting)
                .any(|(r, l)| r.is_some() && l.is_none());
        let done = months.is_some()
            && reached.iter().all(Option::is_some)
            && month >= 12
            && flows_done
            && !refilling;
        // A debt whose required payment does not cover its interest never ends.
        if done || balances.iter().any(|b| *b > MAX_CENTS) {
            break;
        }
    }

    let when = |n: i64| {
        let text = month_date(n, 1).text();
        text[..7].to_string()
    };
    Outcome {
        lasting_goals: lasting.iter().map(|m| m.map(when)).collect(),
        strategy: run.strategy,
        savings_share_bp: run.savings_share_bp,
        months,
        debt_free: months.map(when),
        interest: interest.iter().sum(),
        interest_saved: None,
        savings_after_year: year_savings.unwrap_or(0),
        payoffs: (0..count)
            .map(|i| Payoff {
                name: run.debts[i].name.clone(),
                excluded: run.debts[i].terms.excluded,
                months: paid_off[i],
                date: paid_off[i].map(when),
                interest: interest[i],
            })
            .collect(),
        goals: goals
            .iter()
            .enumerate()
            .map(|(g, goal)| {
                let date = Date::parse(&goal.target_date);
                let remaining = date.map(|d| {
                    (1..=MAX_MONTHS)
                        .take_while(|n| month_date(*n, 1) <= d)
                        .count() as i64
                });
                let left = (goal.target - goal.allocated).max(0);
                GoalResult {
                    name: goal.name.clone(),
                    allocated: goal.allocated,
                    target: goal.target,
                    required_per_month: remaining.map(|r| (left + r.max(1) - 1) / r.max(1)),
                    months: reached[g],
                    date: reached[g].map(when),
                    on_course: reached[g].is_some_and(|n| remaining.is_none_or(|r| n <= r)),
                }
            })
            .collect(),
        missed_deadlines: missed,
        points,
    }
}

#[cfg(test)]
#[path = "plan_tests.rs"]
mod tests;
