//! What-if scenarios. A scenario is a list of changes laid over copies of the
//! current figures, then run through the same pay, tax, savings and debt
//! engines as everything else. Nothing here can write a record.

use crate::cashflow::add_months;
use crate::date::Date;
use crate::model::{Household, Job, PayChange, Plan};
use crate::percent_of;
use crate::plan::{simulate, Bucket, Debt, DebtTerms, Outcome, Run, Strategy};
use crate::projection::project;
use crate::rules::{pack_for, RulePack};
use crate::schedule::{match_for, pay_dates};
use crate::wealth::{grow, Assumptions, Invested};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

const MAX_CENTS: i64 = crate::model::MAX_CENTS;
/// The year whose tax rules price a job or pay change.
const RULE_YEAR: i64 = 2027;
const MEDICARE_BP: u32 = 145;
pub const HORIZONS: [i64; 6] = [3, 6, 12, 24, 36, 60];

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// A one-off cost: a major purchase or something unexpected.
    #[default]
    OneTime,
    /// A monthly cost (or saving, if negative) between two dates.
    Recurring,
    /// A purchase or project paid partly with a new loan.
    Financed,
    EndJob,
    /// New gross pay per paycheck.
    PayChange,
    /// New retirement contribution percentages.
    Retirement,
    /// A new monthly spending target for a category.
    SpendingTarget,
    /// Another savings share or repayment strategy.
    Allocation,
    /// Tax each year goes up (or down, if negative) by this much.
    Tax,
    /// A new monthly amount moved from savings into brokerage.
    Invest,
    /// Another yearly return, or loss for vehicles, for one class of asset.
    Returns,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Change {
    pub kind: Kind,
    pub label: String,
    pub date: String,
    /// Recurring only; empty means it continues.
    pub end: String,
    pub amount: i64,
    pub job_id: String,
    pub category_id: String,
    /// Recurring: yearly increase. Financed: the loan's rate.
    pub rate_bp: i64,
    pub loan_months: i64,
    pub down_payment: i64,
    pub traditional_bp: u32,
    pub roth_bp: u32,
    pub savings_share_bp: Option<i64>,
    /// Empty keeps the current strategy.
    pub strategy: String,
    /// A planned cost or bill this takes the place of, so it is not counted twice.
    pub replaces: String,
    /// What a purchase adds (property, vehicle or other), or the class whose
    /// return changes (brokerage, retirement and those).
    pub asset: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Scenario {
    pub id: String,
    pub name: String,
    pub changes: Vec<Change>,
    /// The shared-copy version it was made against; zero for one's own records.
    pub base_version: i64,
}

impl Scenario {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.name.trim().is_empty() || self.name.chars().count() > 100 {
            return Err("A name of 1 to 100 characters is required");
        }
        if self.changes.len() > 40 {
            return Err("A scenario holds at most 40 changes");
        }
        for c in &self.changes {
            if c.kind != Kind::Allocation && Date::parse(&c.date).is_none() {
                return Err("Each change needs a date written YYYY-MM-DD");
            }
            if !c.end.is_empty() && Date::parse(&c.end).is_none() {
                return Err("The end date is not a real date");
            }
            let amounts = [c.amount.checked_abs(), Some(c.down_payment)];
            if amounts
                .iter()
                .any(|a| a.is_none_or(|a| !(0..=MAX_CENTS).contains(&a)))
            {
                return Err("An amount is out of range");
            }
            if matches!(c.kind, Kind::EndJob | Kind::PayChange | Kind::Retirement)
                && c.job_id.is_empty()
            {
                return Err("Choose the job the change applies to");
            }
            if c.kind == Kind::Invest && c.amount < 0 {
                return Err("Enter a monthly investment of zero or more");
            }
            let classes = ["brokerage", "retirement", "property", "vehicle", "other"];
            if (c.kind == Kind::Returns
                && (!classes.contains(&c.asset.as_str()) || !(0..=3_000).contains(&c.rate_bp)))
                || (!c.asset.is_empty()
                    && !classes[2..].contains(&c.asset.as_str())
                    && c.kind != Kind::Returns)
            {
                return Err("Choose a class and a yearly rate of 0% to 30%");
            }
            if c.kind == Kind::PayChange && c.amount <= 0 {
                return Err("Enter the new gross pay per paycheck");
            }
            if c.kind == Kind::SpendingTarget && (c.category_id.is_empty() || c.amount < 0) {
                return Err("Choose a category and a target of zero or more");
            }
            if c.kind == Kind::Financed
                && (!(1..=480).contains(&c.loan_months)
                    || c.down_payment > c.amount
                    || !(0..=100_000).contains(&c.rate_bp))
            {
                return Err(
                    "A loan needs a price, a down payment no larger, a rate and 1 to 480 months",
                );
            }
            if c.kind == Kind::Recurring && !(-5_000..=5_000).contains(&c.rate_bp) {
                return Err("The yearly increase must be within 50%");
            }
            if c.traditional_bp + c.roth_bp > 10_000
                || c.savings_share_bp
                    .is_some_and(|s| !(0..=10_000).contains(&s))
            {
                return Err("Percentages must be 0% to 100%");
            }
        }
        Ok(())
    }
}

/// The current trajectory, as the other engines see it. Monthly figures.
#[derive(Clone)]
pub struct Base<'a> {
    pub household: &'a Household,
    pub today: Date,
    pub debts: &'a [Debt],
    /// Money owed on accounts with no terms entered: not in `debts`.
    pub unknown_debts: &'a [String],
    pub goals: &'a [Bucket],
    /// Spare after spending, required payments and tax; may be negative.
    pub extra: i64,
    pub strategy: Strategy,
    pub savings_share_bp: i64,
    pub quick_win_limit: i64,
    /// Cash above the floor and reserves.
    pub opening: i64,
    pub baseline: i64,
    pub spending: i64,
    pub minimums: i64,
    /// Tax funding and goal saving that baseline income must carry on its own.
    pub tax_alone: i64,
    pub goal_need: i64,
    /// Share of supplemental money that the plan counts.
    pub supplemental_share_bp: i64,
    /// Current monthly spending by category.
    pub category_spend: &'a BTreeMap<String, i64>,
    /// One-off planned costs: (id, date, amount).
    pub one_off: &'a [(String, String, i64)],
    /// Money already set aside that will be paid away: (date, amount). It is
    /// not part of savings, so it leaves net worth only.
    pub set_aside_paid: &'a [(String, i64)],
    /// What an id already costs in an average month (yearly costs and bills).
    pub monthly_items: &'a BTreeMap<String, i64>,
    /// Investments and assets today, the rates assumed, and net worth in all.
    pub invested: Invested,
    pub assumptions: Assumptions,
    pub net_worth: i64,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Horizon {
    pub months: i64,
    /// Goal funds plus other money saved.
    pub savings: i64,
    pub brokerage: i64,
    pub retirement: i64,
    /// Property, vehicles and other assets.
    pub assets: i64,
    pub debt: i64,
    pub interest: i64,
    pub shortfall: i64,
    /// Retirement contributions made over the period, without returns.
    pub contributed: i64,
    pub net_worth: i64,
    pub against_current: i64,
    pub spare_per_month: i64,
    pub independent: bool,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScenarioResult {
    pub name: String,
    pub horizons: Vec<Horizon>,
    pub debt_free: Option<String>,
    pub first_shortfall: Option<String>,
    /// Federal tax for each calendar year in the period, as dated.
    pub tax_years: Vec<TaxYear>,
    pub notes: Vec<String>,
    /// Dated goals that would miss their date.
    pub late_goals: Vec<String>,
    /// Each unfinished goal and the month it is funded for good, if it is.
    pub goal_dates: Vec<(String, Option<String>)>,
    /// Savings and liquid money at the end of each month simulated, from today.
    #[serde(skip)]
    pub by_month: Vec<(i64, i64)>,
    /// Debt and savings at the end of each month, from today.
    pub monthly_debt: Vec<i64>,
    pub monthly_savings: Vec<i64>,
    /// Months until every debt not excluded from repayment is paid.
    #[serde(skip)]
    pub planned_debts_paid_in: Option<i64>,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
pub struct TaxYear {
    pub year: i64,
    pub tax: i64,
}

/// The next twelve months with no supplemental jobs.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Outlook {
    pub months: i64,
    /// Months in which baseline take-home covers what it has to.
    pub covered: i64,
    pub savings_now: i64,
    pub savings_end: i64,
    pub shortfall: i64,
    pub first_short: Option<String>,
    pub jobs_left: usize,
}

/// A date in another year moved by `shift` years.
fn moved(date: Date, shift: i64) -> Option<Date> {
    let (y, m, d) = date.parts();
    Date::new(y - shift, m, d.min(crate::date::days_in(y - shift, m)))
}

/// One calendar year's pay, with every dated change, laid on the rules year so
/// that part-year jobs and mid-year changes are taxed as part of a year.
fn year_household(base: &Household, year: i64, rules_year: i64, changes: &[&Change]) -> Household {
    let mut out = base.clone();
    let shift = year - rules_year;
    if shift != 0 {
        out.paychecks.clear();
    }
    let (Some(first_day), Some(last_day)) = (Date::new(year, 1, 1), Date::new(year, 12, 31)) else {
        return out;
    };
    out.jobs.retain_mut(|job| {
        // Pay terms over time: what is recorded, then what the scenario alters.
        let mut events: Vec<(String, Option<&Change>, Option<PayChange>)> = job
            .changes
            .iter()
            .map(|c| (c.from.clone(), None, Some(c.clone())))
            .collect();
        let mut end = job.end_date.as_deref().and_then(Date::parse);
        for &c in changes.iter().filter(|c| c.job_id == job.id) {
            match c.kind {
                Kind::EndJob => {
                    if let Some(day) = Date::parse(&c.date).map(|d| Date(d.0 - 1)) {
                        end = Some(end.map_or(day, |e| e.min(day)));
                    }
                }
                Kind::PayChange | Kind::Retirement => {
                    events.push((c.date.clone(), Some(c), None));
                }
                _ => {}
            }
        }
        events.sort_by(|a, b| a.0.cmp(&b.0));
        let mut terms = PayChange {
            take_home_per_pay: None,
            take_home_estimated: false,
            from: String::new(),
            gross_per_pay: job.gross_per_pay,
            traditional_bp: job.traditional_bp,
            roth_bp: job.roth_bp,
        };
        let opening = first_day.text();
        let mut within = Vec::new();
        for (date, change, recorded) in events {
            if let Some(recorded) = recorded {
                terms = recorded;
            } else if let Some(c) = change {
                if c.kind == Kind::PayChange {
                    terms.gross_per_pay = c.amount;
                } else {
                    terms.traditional_bp = c.traditional_bp;
                    terms.roth_bp = c.roth_bp;
                }
            }
            if date <= opening {
                job.gross_per_pay = terms.gross_per_pay;
                job.traditional_bp = terms.traditional_bp;
                job.roth_bp = terms.roth_bp;
            } else if let Some(day) = Date::parse(&date).filter(|d| *d <= last_day) {
                if let Some(day) = moved(day, shift) {
                    within.push(PayChange {
                        take_home_per_pay: None,
                        take_home_estimated: false,
                        from: day.text(),
                        ..terms.clone()
                    });
                }
            }
        }
        job.changes = within;
        if end.is_some_and(|e| e < first_day) {
            return false;
        }
        job.end_date = end
            .filter(|e| *e <= last_day)
            .and_then(|e| moved(e, shift))
            .map(Date::text);
        if shift != 0 {
            let mut all_year = job.clone();
            all_year.end_date = None;
            let first = pay_dates(&all_year, first_day, last_day)
                .first()
                .and_then(|d| moved(*d, shift));
            match first {
                Some(day) => job.first_pay_date = day.text(),
                None => return false,
            }
        }
        true
    });
    out
}

/// The household paid at one set of terms for a whole rules year.
pub(crate) fn run_rate(base: &Household, on: Date, changes: &[&Change]) -> Household {
    let mut out = base.clone();
    out.paychecks.clear();
    let text = on.text();
    let ended = |job: &Job| {
        job.end_date.as_deref().is_some_and(|d| d < text.as_str())
            || changes
                .iter()
                .any(|c| c.kind == Kind::EndJob && c.job_id == job.id && c.date <= text)
    };
    out.jobs.retain(|j| !ended(j));
    for job in &mut out.jobs {
        if let Some(change) = job
            .changes
            .iter()
            .filter(|c| c.from <= text)
            .max_by(|a, b| a.from.cmp(&b.from))
        {
            job.gross_per_pay = change.gross_per_pay;
            job.traditional_bp = change.traditional_bp;
            job.roth_bp = change.roth_bp;
        }
        job.changes.clear();
        job.end_date = None;
        let mut mine: Vec<&&Change> = changes
            .iter()
            .filter(|c| c.job_id == job.id && c.date <= text)
            .collect();
        mine.sort_by(|a, b| a.date.cmp(&b.date));
        for c in mine {
            match c.kind {
                Kind::PayChange => job.gross_per_pay = c.amount,
                Kind::Retirement => {
                    job.traditional_bp = c.traditional_bp;
                    job.roth_bp = c.roth_bp;
                }
                _ => {}
            }
        }
    }
    out
}

/// A year at these terms: (cash after deductions before income tax, retirement money).
fn yearly(data: &Household, pack: &RulePack) -> (i64, i64) {
    let (mut net, mut retirement) = (0, 0);
    for job in &data.jobs {
        let pays = match job.frequency {
            crate::model::Frequency::Weekly => 52,
            crate::model::Frequency::Biweekly => 26,
            crate::model::Frequency::Semimonthly => 24,
            crate::model::Frequency::Monthly => 12,
        };
        let gross = job.gross_per_pay * pays;
        let (mut deferral, mut after_tax, mut employer) = (0, 0, 0);
        if job.plan != Plan::None {
            let age = data
                .people
                .iter()
                .find(|p| p.id == job.person_id)
                .map_or(0, |p| crate::limits::age(p, pack));
            let cap = pack
                .deferral_limit(age)
                .min(job.plan_deferral_cap.unwrap_or(i64::MAX));
            deferral = percent_of(gross, job.traditional_bp + job.roth_bp).min(cap);
            after_tax = percent_of(gross, job.after_tax_bp);
            let counted = job.gross_per_pay.min(pack.compensation_limit / pays);
            employer = (match_for(job, counted, deferral / pays)
                + percent_of(counted, job.nonelective_bp))
                * pays;
        }
        let cafeteria =
            (job.hsa_per_pay + job.health_fsa_per_pay + job.dependent_care_per_pay) * pays;
        let fica_wages = (gross - cafeteria).max(0);
        let fica = percent_of(
            fica_wages.min(pack.social_security_wage_base),
            pack.social_security_rate_bp,
        ) + percent_of(fica_wages, MEDICARE_BP);
        let state = if crate::state::works_in(data, job) == "WA" {
            let (leave, cares) = pack
                .washington
                .premiums(gross, 0, pack.social_security_wage_base);
            leave + if job.wa_cares_exempt { 0 } else { cares }
        } else {
            0
        };
        net += gross - deferral - after_tax - cafeteria - fica - state;
        retirement += deferral + after_tax + employer;
    }
    (net, retirement)
}

/// The smallest level payment that clears `owed` within `months`.
fn payment(owed: i64, rate_bp: i64, months: i64) -> i64 {
    let clears = |pay: i64| {
        let mut balance = owed;
        for _ in 0..months {
            balance += ((i128::from(balance) * i128::from(rate_bp) + 60_000) / 120_000) as i64;
            balance = (balance - pay).max(0);
        }
        balance == 0
    };
    let (mut low, mut high) = (0, owed * 2 + 100);
    while low + 1 < high {
        let mid = (low + high) / 2;
        if clears(mid) {
            high = mid;
        } else {
            low = mid;
        }
    }
    high.max(1)
}

struct Month {
    start: Date,
    /// 1 for next month.
    n: i64,
}

impl Month {
    fn last_day(&self) -> Date {
        add_months(self.start, self.n + 1, 1).map_or(self.start, |d| Date(d.0 - 1))
    }
    fn holds(&self, date: Date) -> bool {
        let first = add_months(self.start, self.n, 1).unwrap_or(self.start);
        // Anything dated this month or earlier falls in the first projected month.
        date <= self.last_day() && (date >= first || self.n == 1)
    }
}

struct Path {
    outcome: Outcome,
    spare: Vec<i64>,
    /// Retirement contributions so far.
    contributed: Vec<i64>,
    values: Vec<Invested>,
    independent: Vec<bool>,
    tax_years: Vec<TaxYear>,
    notes: Vec<String>,
}

/// Today and every month out to the last horizon.
const SERIES: usize = HORIZONS[HORIZONS.len() - 1] as usize + 1;

fn paid_from_set_aside(base: &Base<'_>, months: i64) -> i64 {
    let (y, m, _) = base.today.parts();
    let start = Date::new(y, m, 1).unwrap_or(base.today);
    let end = Month { start, n: months }.last_day();
    base.set_aside_paid
        .iter()
        .filter(|(date, _)| Date::parse(date).is_some_and(|d| d <= end))
        .map(|(_, amount)| amount)
        .sum()
}

fn walk(base: &Base<'_>, changes: &[Change]) -> Path {
    let (y, m, _) = base.today.parts();
    let start = Date::new(y, m, 1).unwrap_or(base.today);
    let horizon = HORIZONS[HORIZONS.len() - 1];
    let pack = pack_for(RULE_YEAR);
    let mut notes = Vec::new();
    let mut flows = vec![0i64; horizon as usize];
    let mut spare = vec![0i64; horizon as usize];
    let mut contributed = vec![0i64; horizon as usize];
    let mut values = vec![Invested::default(); horizon as usize];
    let mut value = base.invested;
    let mut rates = base.assumptions;
    let mut independent = vec![false; horizon as usize];
    let mut debts = base.debts.to_vec();
    // (first month, months, payment) of each new loan.
    let mut loans = Vec::new();
    let mut share = base.savings_share_bp;
    let mut strategy = base.strategy;
    let job_changes: Vec<&Change> = changes
        .iter()
        .filter(|c| matches!(c.kind, Kind::EndJob | Kind::PayChange | Kind::Retirement))
        .collect();
    let supplemental = |c: &Change| {
        base.household
            .jobs
            .iter()
            .any(|j| j.id == c.job_id && j.supplemental)
    };
    let main_changes: Vec<&Change> = job_changes
        .iter()
        .copied()
        .filter(|c| !supplemental(c))
        .collect();
    // Priced once for each set of job changes in force.
    let mut cache: BTreeMap<String, (i64, i64)> = BTreeMap::new();
    let mut price = |on: Date, which: &[&Change]| {
        let data = run_rate(base.household, on, which);
        let key = terms_key(&data);
        *cache.entry(key).or_insert_with(|| match &pack {
            Some(pack) => yearly(&data, pack),
            None => (0, 0),
        })
    };
    // Income tax follows the calendar year, so part years are taxed as such.
    let mut taxes: BTreeMap<(i64, u8), Option<i64>> = BTreeMap::new();
    let mut tax_of = |year: i64, set: u8, which: &[&Change]| {
        *taxes.entry((year, set)).or_insert_with(|| {
            let data = year_household(base.household, year, RULE_YEAR, which);
            let on = if year == RULE_YEAR {
                base.today
            } else {
                Date::new(RULE_YEAR, 1, 1).unwrap_or(base.today)
            };
            project(&data, RULE_YEAR, on).total_tax
        })
    };
    let mut tax_years: Vec<TaxYear> = Vec::new();
    // For each (year, set): the month its terms first differ from today's path.
    let mut differs: BTreeMap<(i64, u8), i64> = BTreeMap::new();
    let mut retirement_total = 0;

    for c in changes {
        match c.kind {
            Kind::Allocation => {
                share = c.savings_share_bp.unwrap_or(share);
                strategy = match c.strategy.as_str() {
                    "avalanche" => Strategy::Avalanche,
                    "snowball" => Strategy::Snowball,
                    "cashFlow" => Strategy::CashFlow,
                    "hybrid" => Strategy::Hybrid,
                    _ => strategy,
                };
            }
            Kind::Financed => {
                let owed = c.amount - c.down_payment;
                let starts = Date::parse(&c.date)
                    .and_then(|d| (1..=horizon).find(|n| Month { start, n: *n }.holds(d)));
                match starts {
                    Some(starts) if owed > 0 => {
                        let pay = payment(owed, c.rate_bp, c.loan_months.max(1));
                        loans.push((starts, c.loan_months.max(1), pay));
                        notes.push(format!(
                            "{}: a new loan of {} at about {} a month.",
                            c.label,
                            crate::dollars(owed),
                            crate::dollars(pay)
                        ));
                        debts.push(Debt {
                            name: if c.label.is_empty() {
                                "New loan".into()
                            } else {
                                c.label.clone()
                            },
                            owed,
                            terms: DebtTerms {
                                apr_bp: c.rate_bp,
                                minimum: pay,
                                due_day: 1,
                                ..DebtTerms::default()
                            },
                            starts,
                        });
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }

    for n in 1..=horizon {
        let month = Month { start, n };
        let end = month.last_day();
        let i = n as usize - 1;
        // Payments on loans the scenario takes out, while they run.
        let new_loans: i64 = loans
            .iter()
            .filter(|(first, months, _)| n >= *first && n < *first + *months)
            .map(|l| l.2)
            .sum();
        let now = price(end, &[]);
        let all = price(end, &job_changes);
        let main = price(end, &main_changes);
        let (year, calendar_month, _) = end.parts();
        let current = terms_key(&run_rate(base.household, end, &[]));
        let mut tax_share = |set: u8, which: &[&Change]| {
            if which.is_empty() {
                return 0;
            }
            if terms_key(&run_rate(base.household, end, which)) != current {
                differs
                    .entry((year, set))
                    .or_insert(i64::from(calendar_month));
            }
            let Some(&from) = differs.get(&(year, set)) else {
                return 0;
            };
            let delta = tax_of(year, set, which).unwrap_or(0) - tax_of(year, 0, &[]).unwrap_or(0);
            delta / (13 - from)
        };
        let main_tax = tax_share(1, &main_changes);
        let all_tax = tax_share(2, &job_changes);
        if tax_years.last().is_none_or(|t| t.year != year) {
            if let Some(tax) = tax_of(year, 2, &job_changes) {
                tax_years.push(TaxYear { year, tax });
            }
        }
        let main_delta = (main.0 - now.0) / 12 - main_tax;
        let side_delta = (all.0 - main.0) / 12 - (all_tax - main_tax);
        // Regular pay changes what is spare; supplemental pay only its counted share.
        let mut steady = main_delta + side_delta * base.supplemental_share_bp / 10_000;
        retirement_total += all.1 / 12;
        contributed[i] = retirement_total;

        // Purchases, returns and investing as they stand this month.
        let mut invest = base.assumptions.monthly_invest;
        let mut dated: Vec<&Change> = changes
            .iter()
            .filter(|c| Date::parse(&c.date).is_some_and(|d| d <= end))
            .collect();
        dated.sort_by(|a, b| a.date.cmp(&b.date));
        for c in dated {
            match c.kind {
                Kind::Invest => invest = c.amount,
                Kind::Returns => match c.asset.as_str() {
                    "brokerage" => rates.brokerage_bp = c.rate_bp,
                    "retirement" => rates.retirement_bp = c.rate_bp,
                    "property" => rates.property_bp = c.rate_bp,
                    "vehicle" => rates.vehicle_loss_bp = c.rate_bp,
                    _ => rates.other_bp = c.rate_bp,
                },
                _ => {}
            }
        }
        value.brokerage = grow(value.brokerage, rates.brokerage_bp, invest);
        value.retirement = grow(value.retirement, rates.retirement_bp, all.1 / 12);
        value.property = grow(value.property, rates.property_bp, 0);
        value.vehicle = grow(value.vehicle, -rates.vehicle_loss_bp, 0);
        value.other = grow(value.other, rates.other_bp, 0);
        for c in changes {
            let bought = matches!(c.kind, Kind::OneTime | Kind::Financed)
                && Date::parse(&c.date).is_some_and(|d| month.holds(d));
            if bought {
                match c.asset.as_str() {
                    "property" => value.property += c.amount,
                    "vehicle" => value.vehicle += c.amount,
                    "other" => value.other += c.amount,
                    _ => {}
                }
            }
        }
        values[i] = value;
        // What is invested leaves savings.
        steady -= invest;

        let mut spending = base.spending;
        let mut once = 0;
        for c in changes {
            let Some(date) = Date::parse(&c.date) else {
                continue;
            };
            let begun = date <= end;
            match c.kind {
                Kind::OneTime if month.holds(date) => once -= c.amount,
                Kind::Financed if month.holds(date) => once -= c.down_payment,
                Kind::Recurring if begun => {
                    let over = Date::parse(&c.end)
                        .is_some_and(|e| add_months(start, n, 1).is_some_and(|first| first > e));
                    if !over {
                        let first = Date::parse(&c.date)
                            .map_or(y * 12, |d| d.parts().0 * 12 + i64::from(d.parts().1));
                        let here = end.parts().0 * 12 + i64::from(end.parts().1);
                        let mut amount = c.amount;
                        for _ in 0..(here - first).max(0) / 12 {
                            amount += amount * c.rate_bp / 10_000;
                        }
                        steady -= amount;
                        spending += amount;
                    }
                }
                Kind::SpendingTarget if begun => {
                    let current = base
                        .category_spend
                        .get(&c.category_id)
                        .copied()
                        .unwrap_or(0);
                    steady += current - c.amount;
                    spending += c.amount - current;
                }
                Kind::Tax if begun => steady -= c.amount / 12,
                _ => {}
            }
            // What it replaces stops being counted from its date.
            if begun && !c.replaces.is_empty() {
                if let Some(monthly) = base.monthly_items.get(&c.replaces) {
                    steady += monthly;
                    spending -= monthly;
                }
            }
        }
        for (id, date, amount) in base.one_off {
            let replaced = changes.iter().any(|c| c.replaces == *id);
            if !replaced && Date::parse(date).is_some_and(|d| d >= base.today && month.holds(d)) {
                once -= amount;
            }
        }
        flows[i] = steady + once;
        spare[i] = base.extra + steady - new_loans;
        let baseline = base.baseline + main_delta;
        independent[i] = base.baseline > 0
            && baseline >= spending + base.minimums + new_loans + base.tax_alone + base.goal_need;
    }

    let outcome = simulate(&Run {
        debts: &debts,
        goals: base.goals,
        extra: base.extra,
        first_month_less: 0,
        strategy,
        savings_share_bp: share,
        quick_win_limit: base.quick_win_limit,
        rollover: true,
        today: base.today,
        flows: &flows,
        opening: base.opening,
        draw_savings: true,
    });
    Path {
        outcome,
        spare,
        contributed,
        values,
        independent,
        tax_years,
        notes,
    }
}

/// Identifies a set of pay terms.
fn terms_key(data: &Household) -> String {
    data.jobs
        .iter()
        .map(|j| {
            format!(
                "{}:{}:{}:{};",
                j.id, j.gross_per_pay, j.traditional_bp, j.roth_bp
            )
        })
        .collect()
}

/// What goes into retirement accounts each month at today's pay terms.
pub fn retirement_per_month(household: &Household, today: Date) -> i64 {
    pack_for(RULE_YEAR).map_or(0, |pack| {
        yearly(&run_rate(household, today, &[]), &pack).1 / 12
    })
}

/// Twelve months with every supplemental job left at the start of next month.
pub fn outlook(base: &Base<'_>) -> Outlook {
    let (y, m, _) = base.today.parts();
    let next = Date::new(y, m, 1)
        .and_then(|s| add_months(s, 1, 1))
        .map_or_else(String::new, Date::text);
    let changes: Vec<Change> = base
        .household
        .jobs
        .iter()
        .filter(|j| j.supplemental)
        .map(|j| Change {
            kind: Kind::EndJob,
            job_id: j.id.clone(),
            date: next.clone(),
            ..Change::default()
        })
        .collect();
    let path = walk(base, &changes);
    let points = &path.outcome.points;
    let at = |n: usize| points.get(n).or_else(|| points.last());
    let months = 12;
    Outlook {
        months,
        covered: path.independent[..12].iter().filter(|c| **c).count() as i64,
        savings_now: at(0).map_or(0, |p| p.savings),
        savings_end: at(12).map_or(0, |p| p.savings),
        shortfall: at(12).map_or(0, |p| p.short),
        first_short: points
            .iter()
            .take(13)
            .find(|p| p.short > 0)
            .and_then(|p| Date::new(y, m, 1).and_then(|s| add_months(s, p.month, 1)))
            .map(|d| d.text()[..7].to_string()),
        jobs_left: changes.len(),
    }
}

/// The current path first, then each scenario on its own.
pub fn compare(base: &Base<'_>, scenarios: &[Scenario]) -> Vec<ScenarioResult> {
    let current = walk(base, &[]);
    let summarise = |name: String, path: &Path| {
        let points = &path.outcome.points;
        let at = |n: i64| {
            // The simulation stops early once nothing more can change but savings.
            points.get(n as usize).or_else(|| points.last()).cloned()
        };
        let horizons = HORIZONS
            .iter()
            .filter_map(|&n| {
                let p = at(n)?;
                let i = n as usize - 1;
                let now = &points[0];
                let then = base.invested;
                let v = path.values[i];
                let assets = v.property + v.vehicle + v.other;
                // Today's net worth plus what changes, so nothing is counted twice.
                let net_worth = base.net_worth
                    + (p.savings - now.savings)
                    + (v.brokerage - then.brokerage)
                    + (v.retirement - then.retirement)
                    + (assets - then.property - then.vehicle - then.other)
                    - (p.debt - now.debt)
                    - p.short
                    - paid_from_set_aside(base, n);
                Some(Horizon {
                    months: n,
                    savings: p.savings,
                    debt: p.debt,
                    interest: p.interest,
                    shortfall: p.short,
                    brokerage: v.brokerage,
                    retirement: v.retirement,
                    assets,
                    contributed: path.contributed[i],
                    net_worth,
                    against_current: 0,
                    spare_per_month: path.spare[i],
                    independent: path.independent[i],
                })
            })
            .collect();
        let month = |n: i64| {
            let (y, m, _) = base.today.parts();
            Date::new(y, m, 1)
                .and_then(|s| add_months(s, n, 1))
                .map(|d| d.text()[..7].to_string())
        };
        ScenarioResult {
            name,
            horizons,
            debt_free: path
                .outcome
                .debt_free
                .clone()
                .filter(|_| base.unknown_debts.is_empty()),
            first_shortfall: points
                .iter()
                .find(|p| p.short > 0)
                .and_then(|p| month(p.month)),
            tax_years: path.tax_years.clone(),
            notes: {
                let mut notes = path.notes.clone();
                if !base.unknown_debts.is_empty() {
                    notes.push(format!(
                        "No rate or payment is entered for {}, so those debts and their payments are missing and no debt-free date is given.",
                        base.unknown_debts.join(", ")
                    ));
                }
                notes
            },
            late_goals: path
                .outcome
                .goals
                .iter()
                .filter(|g| g.required_per_month.is_some() && !g.on_course)
                .map(|g| g.name.clone())
                .collect(),
            goal_dates: path
                .outcome
                .goals
                .iter()
                .zip(&path.outcome.lasting_goals)
                .filter(|(g, _)| g.allocated < g.target)
                .map(|(g, date)| (g.name.clone(), date.clone()))
                .collect(),
            by_month: points.iter().map(|p| (p.savings, p.liquid)).collect(),
            monthly_debt: points.iter().take(SERIES).map(|p| p.debt).collect(),
            monthly_savings: points.iter().take(SERIES).map(|p| p.savings).collect(),
            planned_debts_paid_in: path
                .outcome
                .payoffs
                .iter()
                .filter(|d| !d.excluded)
                .try_fold(0, |last, d| d.months.map(|m| last.max(m))),
        }
    };
    let mut out = vec![summarise("Current path".into(), &current)];
    for s in scenarios {
        let mut result = summarise(s.name.clone(), &walk(base, &s.changes));
        for (h, now) in result.horizons.iter_mut().zip(&out[0].horizons) {
            h.against_current = h.net_worth - now.net_worth;
        }
        out.push(result);
    }
    out
}

#[cfg(test)]
#[path = "scenario_tests.rs"]
mod tests;
