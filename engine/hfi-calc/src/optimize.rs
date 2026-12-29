//! One optimisation over the household's competing priorities.
//!
//! Every option is priced by the same engines as the rest of the application
//! (the multi-year scenario walk, the retirement projection and the tax
//! forecast), so figures cannot disagree between screens. Spare money is one
//! pool: a candidate plan says how all of it is used, so nothing is promised
//! twice. No split is fixed in advance; every candidate is tried, those that
//! break a hard rule are dropped, and the rest are ordered by the owner's
//! priorities. Nothing here changes a record.

use crate::cashflow::add_months;
use crate::guidance::Mode;
use crate::limits::Status;
use crate::model::{Frequency, Household, Job, Plan};
use crate::plan::{Bucket, Strategy};
use crate::retirement::{self, Comparison, RetirementPlan};
use crate::rules::pack_for;
use crate::scenario::{compare, Base, Change, Kind, Scenario, ScenarioResult};
use crate::{dollars, Date};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

const RULE_YEAR: i64 = 2027;
/// Differences smaller than this do not decide between two plans.
const TIE: i64 = 10_000;
const NEVER: i64 = 10_000;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Priority {
    Liquidity,
    Debt,
    Retirement,
    Savings,
    Goals,
}

impl Priority {
    fn words(self) -> &'static str {
        match self {
            Priority::Liquidity => "reaching the minimum liquid money soonest",
            Priority::Debt => "being debt-free soonest",
            Priority::Retirement => "putting the most into retirement accounts",
            Priority::Savings => "having the most saved outside retirement",
            Priority::Goals => "meeting dated goals",
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum After {
    /// On its own date.
    #[default]
    Date,
    DebtFree,
    SavingsReach,
    Event,
}

/// A planned change that may wait for something else to happen first.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Event {
    pub id: String,
    pub include: bool,
    pub change: Change,
    pub after: After,
    /// Savings to reach first.
    pub amount: i64,
    /// An earlier event this one follows.
    pub event_id: String,
    pub delay_months: u32,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Sale {
    pub label: String,
    pub date: String,
    pub value: i64,
    pub basis: i64,
    pub selling_costs: i64,
    /// Gain the owner knows is not taxed, such as a home-sale exclusion.
    pub excluded_gain: i64,
    pub held_over_a_year: bool,
    pub real_estate: bool,
    /// Debt secured by the asset, paid from the proceeds.
    pub debt_paid: i64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OptimizeSettings {
    /// Most important first. Empty: liquidity, then dated goals.
    pub priorities: Vec<Priority>,
    /// Months by which the minimum liquidity should be reached: 12 or 24.
    pub liquidity_by_months: u32,
    pub events: Vec<Event>,
    pub sales: Vec<Sale>,
}

impl OptimizeSettings {
    pub fn validate(&self) -> Result<(), &'static str> {
        let money = |v: i64| (0..=crate::model::MAX_CENTS).contains(&v);
        if self
            .priorities
            .iter()
            .enumerate()
            .any(|(i, p)| self.priorities[..i].contains(p))
        {
            return Err("List each priority once.");
        }
        if ![0, 12, 24].contains(&self.liquidity_by_months) {
            return Err("Choose 12 or 24 months to reach the minimum liquidity.");
        }
        if self.events.len() > 20 || self.sales.len() > 20 {
            return Err("At most 20 events and 20 sales.");
        }
        for (i, e) in self.events.iter().enumerate() {
            if e.id.is_empty() || self.events[..i].iter().any(|o| o.id == e.id) {
                return Err("Each event needs its own name in the list.");
            }
            if !money(e.amount) || e.delay_months > 600 {
                return Err("An event's condition is out of range.");
            }
            if e.after == After::Event && !self.events[..i].iter().any(|o| o.id == e.event_id) {
                return Err("An event can only follow one listed above it.");
            }
            let mut change = e.change.clone();
            if e.after != After::Date {
                change.date = "2027-01-01".into();
            }
            Scenario {
                name: e.id.clone(),
                changes: vec![change],
                ..Scenario::default()
            }
            .validate()?;
        }
        for s in &self.sales {
            if s.label.trim().is_empty() || Date::parse(&s.date).is_none() {
                return Err("A sale needs a name and a date.");
            }
            if ![
                s.value,
                s.basis,
                s.selling_costs,
                s.excluded_gain,
                s.debt_paid,
            ]
            .iter()
            .all(|v| money(*v))
            {
                return Err("A sale's amounts cannot be negative.");
            }
        }
        Ok(())
    }
}

pub struct Input<'a> {
    pub base: Base<'a>,
    pub settings: &'a OptimizeSettings,
    pub mode: Mode,
    /// Minimum liquid money to keep, in months of spending and required payments.
    pub liquidity_months: i64,
    /// The cash floor, already held back from the pool.
    pub floor: i64,
    pub retirement: Option<(&'a RetirementPlan, &'a HashMap<String, i64>)>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub label: String,
    pub debt_free: Option<String>,
    pub interest_5y: i64,
    pub savings_1y: i64,
    pub savings_5y: i64,
    pub retirement_5y: i64,
    pub net_worth_1y: i64,
    pub net_worth_5y: i64,
    pub shortfall: i64,
    pub first_shortfall: Option<String>,
    pub late_goals: Vec<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct Figure {
    pub label: String,
    pub value: String,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recommendation {
    pub id: &'static str,
    pub title: String,
    pub action: String,
    pub why: String,
    pub short_term: String,
    pub long_term: String,
    pub tradeoffs: Vec<String>,
    pub assumptions: Vec<String>,
    pub method: String,
    pub alternatives: Vec<String>,
    pub figures: Vec<Figure>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Effect {
    pub name: String,
    pub result: Summary,
    pub net_worth_change: i64,
    pub months_below: i64,
    pub lowest_liquid: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sensitivity {
    pub assumption: String,
    /// Change in five-year net worth, or in retirement ending balance.
    pub lower: i64,
    pub higher: i64,
    pub spread: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleResult {
    pub label: String,
    pub gain: i64,
    pub federal_tax: Option<i64>,
    pub state_tax: i64,
    pub net_cash: Option<i64>,
    pub debt_free: Option<String>,
    pub net_worth_change_5y: Option<i64>,
}

#[derive(Clone, Debug, Serialize)]
pub struct EventResult {
    pub id: String,
    /// The date used; absent if its condition is never met within five years.
    pub date: Option<String>,
    pub note: String,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Optimization {
    pub mode: Mode,
    pub feasible: bool,
    /// Why no plan satisfies every rule, and by how much.
    pub infeasible: Vec<String>,
    pub candidates: usize,
    pub rejected: usize,
    pub priorities: Vec<Priority>,
    pub liquidity_target: i64,
    pub liquidity_now: i64,
    /// Under the recommended plan, after the minimum is first reached.
    pub months_below: i64,
    pub lowest_liquid: i64,
    pub employers: Vec<EmployerRow>,
    pub current: Summary,
    pub recommended: Summary,
    /// The recommended use of spare money, in the plan's own settings.
    pub recommended_strategy: String,
    pub recommended_share_bp: i64,
    /// The plan already follows it.
    pub following: bool,
    pub recommendations: Vec<Recommendation>,
    pub events: Vec<EventResult>,
    pub stress: Vec<Effect>,
    pub sensitivity: Vec<Sensitivity>,
    pub retirement_sensitivity: Vec<Sensitivity>,
    pub sales: Vec<SaleResult>,
    pub retirement: Vec<Comparison>,
    pub notes: Vec<String>,
}

/// One way of using all the spare money.
#[derive(Clone, PartialEq, Eq)]
struct Candidate {
    strategy: Strategy,
    share_bp: i64,
    /// Index into the contribution options; 0 is as elected now.
    contribution: usize,
    /// Index into the goal lists.
    fund: usize,
}

struct Election {
    label: String,
    changes: Vec<Change>,
}

fn strategy_key(s: Strategy) -> &'static str {
    match s {
        Strategy::Avalanche => "avalanche",
        Strategy::Snowball => "snowball",
        Strategy::CashFlow => "cashFlow",
        Strategy::Hybrid => "hybrid",
    }
}

fn strategy_words(s: Strategy) -> &'static str {
    match s {
        Strategy::Avalanche => "highest rate first",
        Strategy::Snowball => "smallest balance first",
        Strategy::CashFlow => "freeing required payments first",
        Strategy::Hybrid => "small balances first, then highest rate",
    }
}

fn percent(bp: i64) -> String {
    if bp % 100 == 0 {
        format!("{}%", bp / 100)
    } else {
        format!("{}.{:02}%", bp / 100, bp % 100)
    }
}

fn months_until(today: Date, month: Option<&str>) -> i64 {
    let (y, m, _) = today.parts();
    month
        .and_then(|t| {
            let year: i64 = t.get(..4)?.parse().ok()?;
            let month: i64 = t.get(5..7)?.parse().ok()?;
            Some((year - y) * 12 + month - i64::from(m))
        })
        .unwrap_or(NEVER)
}

fn summary(label: &str, r: &ScenarioResult) -> Summary {
    let at = |months: i64| r.horizons.iter().find(|h| h.months == months);
    let year = at(12);
    let five = at(60);
    Summary {
        label: label.into(),
        debt_free: r.debt_free.clone(),
        interest_5y: five.map_or(0, |h| h.interest),
        savings_1y: year.map_or(0, |h| h.savings),
        savings_5y: five.map_or(0, |h| h.savings),
        retirement_5y: five.map_or(0, |h| h.contributed),
        net_worth_1y: year.map_or(0, |h| h.net_worth),
        net_worth_5y: five.map_or(0, |h| h.net_worth),
        shortfall: r.horizons.iter().map(|h| h.shortfall).max().unwrap_or(0),
        first_shortfall: r.first_shortfall.clone(),
        late_goals: r.late_goals.clone(),
    }
}

/// Months of the projection that plans are judged over.
const MONTHS: usize = 60;

/// Liquid money at the end of each month: unassigned money, emergency funds
/// and the cash floor. Money set aside for anything else is not counted.
fn liquid_by_month(r: &ScenarioResult, floor: i64) -> impl Iterator<Item = i64> + '_ {
    r.by_month.iter().take(MONTHS + 1).map(move |m| m.1 + floor)
}

/// Months until liquid money reaches `target`.
fn months_to(r: &ScenarioResult, floor: i64, target: i64) -> i64 {
    liquid_by_month(r, floor)
        .position(|v| v >= target)
        .map_or(NEVER, |n| n as i64)
}

/// After the minimum is first reached: months below it, the total missed by,
/// and the lowest point.
fn below(r: &ScenarioResult, floor: i64, target: i64) -> (i64, i64, i64) {
    let reached = months_to(r, floor, target);
    let after = liquid_by_month(r, floor).skip(usize::try_from(reached).unwrap_or(usize::MAX));
    let (mut months, mut missed, mut lowest) = (0, 0, i64::MAX);
    for v in after {
        lowest = lowest.min(v);
        if v < target {
            months += 1;
            missed += target - v;
        }
    }
    let lowest = if lowest == i64::MAX {
        liquid_by_month(r, floor).min().unwrap_or(0)
    } else {
        lowest
    };
    (months, missed, lowest)
}

/// Orders plans by the owner's priorities; smaller is better.
fn rank(
    r: &ScenarioResult,
    priorities: &[Priority],
    today: Date,
    floor: i64,
    target: i64,
    event_delay: i64,
) -> Vec<i64> {
    let s = summary("", r);
    let mut key = Vec::new();
    for p in priorities {
        match p {
            Priority::Liquidity => key.push(months_to(r, floor, target)),
            Priority::Debt => {
                key.push(months_until(today, r.debt_free.as_deref()));
                key.push(s.interest_5y / TIE);
            }
            Priority::Retirement => key.push(-s.retirement_5y / TIE),
            Priority::Savings => key.push(-s.savings_1y / TIE),
            Priority::Goals => key.push(r.late_goals.len() as i64),
        }
    }
    // Putting a planned event off is not a gain.
    key.push(event_delay);
    key.push(-s.net_worth_5y / TIE);
    key.push(s.interest_5y);
    // Between otherwise equal plans, the one that saves more.
    key.push(-s.savings_1y);
    key
}

fn pays_a_year(job: &Job) -> i64 {
    match job.frequency {
        Frequency::Weekly => 52,
        Frequency::Biweekly => 26,
        Frequency::Semimonthly => 24,
        Frequency::Monthly => 12,
    }
}

/// One workplace plan: what is elected, matched and still open.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmployerRow {
    pub person: String,
    pub employer: String,
    pub job_id: String,
    pub account_types: Vec<String>,
    pub elected_bp: i64,
    pub match_missed: i64,
    pub match_bp: Option<i64>,
    /// Employee limit left across all this person's plans, at today's pay and
    /// elections over a full year.
    pub deferral_room: i64,
    /// Room under this employer's limit on all contributions.
    pub additions_room: i64,
}

fn employer_rows(base: &Base<'_>) -> Vec<EmployerRow> {
    let house = base.household;
    let Some(pack) = pack_for(RULE_YEAR) else {
        return Vec::new();
    };
    let report = crate::limits::report(house, RULE_YEAR, base.today);
    let elected = |job: &Job| {
        crate::percent_of(
            job.gross_per_pay * pays_a_year(job),
            job.traditional_bp + job.roth_bp,
        )
    };
    house
        .jobs
        .iter()
        .filter(|j| j.plan != Plan::None)
        .filter_map(|job| {
            let person = house.people.iter().find(|p| p.id == job.person_id)?;
            let limit = pack.deferral_limit(crate::limits::age(person, &pack));
            let used: i64 = house
                .jobs
                .iter()
                .filter(|j| j.person_id == job.person_id && j.plan != Plan::None)
                .map(elected)
                .sum();
            let annual = job.gross_per_pay * pays_a_year(job);
            let missed = report
                .matches
                .iter()
                .find(|m| m.employer == job.employer && m.person == person.name);
            let employer_money =
                missed.map_or(0, |m| m.expected) + crate::percent_of(annual, job.nonelective_bp);
            let additions = pack.annual_additions.min(annual)
                - elected(job)
                - crate::percent_of(annual, job.after_tax_bp)
                - employer_money;
            let mut account_types = match job.plan {
                Plan::K401 | Plan::B403 => vec![
                    "Traditional".to_string(),
                    "Roth, if the plan offers it".to_string(),
                ],
                _ => vec!["Not checked for this kind of plan".to_string()],
            };
            if job.after_tax_bp > 0 {
                account_types.push("After-tax".into());
            }
            Some(EmployerRow {
                person: person.name.clone(),
                employer: job.employer.clone(),
                job_id: job.id.clone(),
                account_types,
                elected_bp: i64::from(job.traditional_bp + job.roth_bp),
                match_missed: missed.map_or(0, |m| m.missed),
                match_bp: missed
                    .filter(|m| m.missed > 0)
                    .and_then(|m| m.suggested_percent_bp)
                    .map(i64::from),
                deferral_room: (limit - used).max(0),
                additions_room: additions.max(0),
            })
        })
        .collect()
}

/// Raises traditional contributions at the chosen employers, never past a
/// person's shared limit, a plan's cap or an employer's overall limit.
fn raise(base: &Base<'_>, rows: &[EmployerRow], wanted: &[(&str, bool, i64)]) -> Vec<Change> {
    let today = base.today.text();
    let mut room: HashMap<&str, i64> = HashMap::new();
    let mut out = Vec::new();
    for (job_id, to_match, extra_bp) in wanted {
        let (Some(row), Some(job)) = (
            rows.iter().find(|r| r.job_id == *job_id),
            base.household.jobs.iter().find(|j| j.id == *job_id),
        ) else {
            continue;
        };
        let annual = job.gross_per_pay * pays_a_year(job);
        if annual <= 0 {
            continue;
        }
        let matched = if *to_match {
            (row.match_bp.unwrap_or(row.elected_bp) - row.elected_bp).max(0)
        } else {
            0
        };
        let left = room
            .entry(job.person_id.as_str())
            .or_insert(row.deferral_room);
        let own_cap = job.plan_deferral_cap.map_or(i64::MAX, |cap| {
            (cap - crate::percent_of(annual, job.traditional_bp + job.roth_bp)).max(0)
        });
        let most = (*left).min(row.additions_room).min(own_cap);
        let most_bp = (i128::from(most) * 10_000 / i128::from(annual)) as i64;
        let added = (matched + extra_bp).min(most_bp);
        if added <= 0 {
            continue;
        }
        *left -= crate::percent_of(annual, added as u32);
        out.push(Change {
            kind: Kind::Retirement,
            job_id: job.id.clone(),
            date: today.clone(),
            traditional_bp: job.traditional_bp + added as u32,
            roth_bp: job.roth_bp,
            ..Change::default()
        });
    }
    out
}

/// The ways contributions could be elected, employer by employer.
fn contribution_options(base: &Base<'_>, rows: &[EmployerRow]) -> Vec<Election> {
    let mut out = vec![Election {
        label: "Contributions as elected now".into(),
        changes: Vec::new(),
    }];
    let report = crate::limits::report(base.household, RULE_YEAR, base.today);
    if report
        .limits
        .iter()
        .any(|l| matches!(l.status, Status::Over | Status::Exceeded))
    {
        return out;
    }
    let mut add = |label: String, wanted: Vec<(&str, bool, i64)>| {
        let changes = raise(base, rows, &wanted);
        let known = out.iter().any(|o| o.changes == changes);
        if !changes.is_empty() && !known {
            out.push(Election { label, changes });
        }
    };
    let matched: Vec<&EmployerRow> = rows.iter().filter(|r| r.match_bp.is_some()).collect();
    for r in &matched {
        add(
            format!("Receive the full match at {}", r.employer),
            vec![(r.job_id.as_str(), true, 0)],
        );
    }
    let all_matched: Vec<(&str, bool, i64)> = matched
        .iter()
        .map(|r| (r.job_id.as_str(), true, 0))
        .collect();
    add("Receive every employer match".into(), all_matched);
    let points = |extra: i64| percent(extra);
    for extra in [300, 600, 1_200] {
        for r in rows {
            let mut wanted: Vec<(&str, bool, i64)> = matched
                .iter()
                .filter(|m| m.job_id != r.job_id)
                .map(|m| (m.job_id.as_str(), true, 0))
                .collect();
            wanted.push((r.job_id.as_str(), true, extra));
            add(
                format!(
                    "Every match, then {} more of pay at {}, traditional",
                    points(extra),
                    r.employer
                ),
                wanted,
            );
        }
        add(
            format!(
                "Every match, then {} more of pay at each plan, traditional",
                points(extra)
            ),
            rows.iter()
                .map(|r| (r.job_id.as_str(), true, extra))
                .collect(),
        );
    }
    out
}

fn scenario(name: &str, changes: Vec<Change>) -> Scenario {
    Scenario {
        name: name.into(),
        changes,
        ..Scenario::default()
    }
}

fn allocation(c: &Candidate) -> Change {
    Change {
        kind: Kind::Allocation,
        savings_share_bp: Some(c.share_bp),
        strategy: strategy_key(c.strategy).into(),
        ..Change::default()
    }
}

/// The one scenario of `changes` on `base`.
fn walked(base: &Base<'_>, changes: Vec<Change>) -> ScenarioResult {
    let mut out = compare(base, &[scenario("option", changes)]);
    out.pop().unwrap_or_else(nothing)
}

fn nothing() -> ScenarioResult {
    ScenarioResult {
        name: String::new(),
        horizons: Vec::new(),
        debt_free: None,
        first_shortfall: None,
        tax_years: Vec::new(),
        notes: Vec::new(),
        late_goals: Vec::new(),
        goal_dates: Vec::new(),
        by_month: Vec::new(),
        monthly_debt: Vec::new(),
        monthly_savings: Vec::new(),
        planned_debts_paid_in: None,
    }
}

struct Projected {
    result: ScenarioResult,
    events: Vec<EventResult>,
    /// Months from today to each event, summed; one never met counts heavily.
    delay: i64,
    met: usize,
}

/// The plan in `changes` with the events dated on its own trajectory: an event
/// waiting on debts or savings is judged with these changes and the events
/// listed before it.
fn project_plan(base: &Base<'_>, changes: &[Change], events: &[Event], floor: i64) -> Projected {
    let (y, m, _) = base.today.parts();
    let start = Date::new(y, m, 1).unwrap_or(base.today);
    let month = |n: i64| add_months(start, n, 1);
    let mut all = changes.to_vec();
    let mut dates: HashMap<&str, Date> = HashMap::new();
    let mut results = Vec::new();
    let (mut delay, mut met) = (0, 0);
    // The last walk, while nothing has been added since.
    let mut path: Option<ScenarioResult> = None;
    for e in events.iter().filter(|e| e.include) {
        let waits = matches!(e.after, After::DebtFree | After::SavingsReach);
        if waits && path.is_none() {
            path = Some(walked(base, all.clone()));
        }
        let wait = i64::from(e.delay_months);
        let (date, note) = match (e.after, path.as_ref()) {
            (After::DebtFree, Some(path)) => (
                path.planned_debts_paid_in.and_then(|n| month(n + 1 + wait)),
                "After the debts in the plan are paid; excluded debts do not count".to_string(),
            ),
            (After::SavingsReach, Some(path)) => (
                Some(months_to(path, floor, e.amount))
                    .filter(|n| *n < NEVER)
                    .and_then(|n| month(n + 1 + wait)),
                format!("Once liquid money reaches {}", dollars(e.amount)),
            ),
            (After::Event, _) => (
                dates
                    .get(e.event_id.as_str())
                    .and_then(|d| add_months(*d, wait, 1)),
                format!("{wait} months after {}", e.event_id),
            ),
            _ => (Date::parse(&e.change.date), "On its own date".into()),
        };
        if let Some(date) = date {
            dates.insert(e.id.as_str(), date);
            let mut change = e.change.clone();
            change.date = date.text();
            all.push(change);
            path = None;
            met += 1;
            delay += months_until(base.today, Some(&date.text())).max(0);
        } else {
            delay += NEVER;
        }
        results.push(EventResult {
            id: e.id.clone(),
            date: date.map(Date::text),
            note: if date.is_some() {
                note
            } else {
                format!("{note}: not met within five years, so it is left out")
            },
        });
    }
    let result = path.unwrap_or_else(|| walked(base, all));
    Projected {
        result,
        events: results,
        delay,
        met,
    }
}

/// The name of the fund the plan fills while liquid money is below the minimum.
const LIQUID_FUND: &str = "Minimum liquid money";

/// The goal lists plans may use: as they are, with a fund for the shortfall in
/// liquid money, and with that fund also covering planned one-off costs so the
/// minimum holds when they fall due.
fn funds(input: &Input<'_>) -> Vec<(i64, Vec<Bucket>)> {
    let base = &input.base;
    let target = input.liquidity_months * (base.spending + base.minimums);
    let liquid = liquid_now(input);
    let (y, m, _) = base.today.parts();
    let last = Date::new(y, m, 1)
        .and_then(|d| add_months(d, MONTHS as i64, 1))
        .unwrap_or(base.today);
    let planned: i64 = base
        .one_off
        .iter()
        .filter(|(_, date, _)| Date::parse(date).is_some_and(|d| d >= base.today && d < last))
        .map(|(_, _, amount)| *amount)
        .sum::<i64>()
        + input
            .settings
            .events
            .iter()
            .filter(|e| e.include)
            .map(|e| match e.change.kind {
                Kind::OneTime => e.change.amount.max(0),
                Kind::Financed => e.change.down_payment,
                _ => 0,
            })
            .sum::<i64>();
    let with = |more: i64| {
        let gap = (target + more - liquid).max(0);
        let mut goals = base.goals.to_vec();
        if gap > 0 {
            goals.push(Bucket {
                id: "liquidity".into(),
                name: LIQUID_FUND.into(),
                kind: "emergency".into(),
                target: gap,
                priority: 1,
                ..Bucket::default()
            });
        }
        (gap, goals)
    };
    let mut out = vec![(0, base.goals.to_vec())];
    for (gap, goals) in [with(0), with(planned)] {
        if gap > 0 && !out.iter().any(|o| o.0 == gap) {
            out.push((gap, goals));
        }
    }
    out
}

fn liquid_now(input: &Input<'_>) -> i64 {
    input.base.opening
        + input.floor
        + input
            .base
            .goals
            .iter()
            .filter(|g| g.kind == "emergency")
            .map(|g| g.allocated)
            .sum::<i64>()
}

/// Every candidate evaluated so far, and the rules and order applied to them.
struct Search<'a, 'b> {
    input: &'a Input<'b>,
    options: Vec<Election>,
    funds: Vec<(i64, Vec<Bucket>)>,
    priorities: Vec<Priority>,
    target: i64,
    by: i64,
    current: ScenarioResult,
    tried: Vec<(Candidate, Projected)>,
}

impl Search<'_, '_> {
    fn base_for(&self, c: &Candidate) -> Base<'_> {
        let mut base = self.input.base.clone();
        base.goals = &self.funds[c.fund].1;
        base
    }

    fn changes_for(&self, c: &Candidate) -> Vec<Change> {
        let mut changes = self.options[c.contribution].changes.clone();
        changes.push(allocation(c));
        changes
    }

    fn evaluate(&self, c: &Candidate) -> Projected {
        project_plan(
            &self.base_for(c),
            &self.changes_for(c),
            &self.input.settings.events,
            self.input.floor,
        )
    }

    fn try_all(&mut self, candidates: Vec<Candidate>) {
        for c in candidates {
            if !self.tried.iter().any(|t| t.0 == c) {
                let projected = self.evaluate(&c);
                self.tried.push((c, projected));
            }
        }
    }

    /// Adds nothing to a shortfall and spends no pay that is not there.
    fn safe(&self, i: usize) -> bool {
        let (c, p) = &self.tried[i];
        let pairs = || p.result.horizons.iter().zip(&self.current.horizons);
        pairs().all(|(h, now)| h.shortfall <= now.shortfall)
            && (c.contribution == 0
                || pairs().all(|(h, now)| h.spare_per_month >= now.spare_per_month.min(0)))
    }

    /// The candidates that keep every rule, or come as close as any can.
    fn allowed(&self) -> Vec<usize> {
        let mut keep: Vec<usize> = (0..self.tried.len()).filter(|&i| self.safe(i)).collect();
        let floor = self.input.floor;
        let result = |i: usize| &self.tried[i].1.result;
        let most = keep.iter().map(|&i| self.tried[i].1.met).max().unwrap_or(0);
        keep.retain(|&i| self.tried[i].1.met == most);
        let reach = |i: usize| months_to(result(i), floor, self.target);
        let soonest = keep.iter().map(|&i| reach(i)).min().unwrap_or(NEVER);
        keep.retain(|&i| reach(i) <= self.by.max(soonest));
        // Liquidity holds for the whole projection, not only when first met.
        let missed = |i: usize| below(result(i), floor, self.target).1 / TIE;
        let least = keep.iter().map(|&i| missed(i)).min().unwrap_or(0);
        keep.retain(|&i| missed(i) == least);
        let fewest = keep
            .iter()
            .map(|&i| result(i).late_goals.len())
            .min()
            .unwrap_or(0);
        keep.retain(|&i| result(i).late_goals.len() == fewest);
        keep
    }

    fn order(&self, i: usize, priorities: &[Priority]) -> Vec<i64> {
        rank(
            &self.tried[i].1.result,
            priorities,
            self.input.base.today,
            self.input.floor,
            self.target,
            self.tried[i].1.delay,
        )
    }

    /// Fewer changes win a tie: contributions as elected, then today's split.
    fn best_first(&self, mut picks: Vec<usize>) -> Vec<usize> {
        let base = &self.input.base;
        picks.sort_by_cached_key(|&i| {
            let c = &self.tried[i].0;
            (
                self.order(i, &self.priorities),
                c.contribution,
                c.fund,
                c.strategy != base.strategy,
                (c.share_bp - base.savings_share_bp).abs(),
            )
        });
        picks
    }
}

pub fn optimize(input: &Input<'_>) -> Optimization {
    let base = &input.base;
    let settings = input.settings;
    let priorities = if settings.priorities.is_empty() {
        vec![Priority::Liquidity, Priority::Goals]
    } else {
        settings.priorities.clone()
    };
    let by = if settings.liquidity_by_months == 24 {
        24
    } else {
        12
    };
    let floor = input.floor;
    let target = input.liquidity_months * (base.spending + base.minimums);
    let liquid = liquid_now(input);
    let current = project_plan(base, &[], &settings.events, floor);
    let now = summary("Current path", &current.result);
    let employers = employer_rows(base);
    let mut out = Optimization {
        mode: input.mode,
        priorities: priorities.clone(),
        liquidity_target: target,
        liquidity_now: liquid,
        current: now.clone(),
        employers,
        notes: vec![
            "Plans are compared over five years on the same forecast as the Scenarios screen.".into(),
            "Excluded debts get only their required payment. Protected funds are never drawn. Other funds can be drawn to meet a shortfall. The cash floor is kept.".into(),
            "Events that wait on debts or savings are dated separately on each plan's own projection, so their dates differ between plans.".into(),
            "Nothing here changes a record or an election. These are estimates, not financial advice.".into(),
        ],
        ..Optimization::default()
    };

    if base.baseline <= 0 {
        out.infeasible.push(
            "Regular take-home pay is unknown, so no plan is offered. It is not treated as zero: enter a paycheck for each job.".into(),
        );
    }
    if !base.unknown_debts.is_empty() {
        out.infeasible.push(format!(
            "No rate or payment is entered for {}, so no plan is offered: their payments would be left out of spare money. Enter the terms on the Savings and debt screen.",
            base.unknown_debts.join(", ")
        ));
    }
    if !out.infeasible.is_empty() {
        out.recommended = now;
        out.events = current.events;
        return finish(input, out, &[], &current.result);
    }

    let mut search = Search {
        input,
        options: contribution_options(base, &out.employers),
        funds: funds(input),
        priorities: priorities.clone(),
        target,
        by,
        current: current.result.clone(),
        tried: Vec::new(),
    };
    let fund_choices: Vec<usize> = if search.funds.len() > 1 {
        (1..search.funds.len()).collect()
    } else {
        vec![0]
    };

    // First, which contribution choices are worth a full search.
    let mut first = Vec::new();
    for contribution in 0..search.options.len() {
        for share_bp in [0, 5_000, 10_000, base.savings_share_bp] {
            first.push(Candidate {
                strategy: Strategy::Avalanche,
                share_bp,
                contribution,
                fund: fund_choices[0],
            });
        }
    }
    search.try_all(first);
    let mut kept = vec![0];
    for i in search.best_first(search.allowed()) {
        let contribution = search.tried[i].0.contribution;
        if kept.len() < 4 && !kept.contains(&contribution) {
            kept.push(contribution);
        }
    }
    // Then every debt order and every tenth for those.
    let mut grid = Vec::new();
    for &contribution in &kept {
        for &fund in &fund_choices {
            for strategy in Strategy::ALL {
                for share_bp in (0..=10_000).step_by(1_000) {
                    grid.push(Candidate {
                        strategy,
                        share_bp,
                        contribution,
                        fund,
                    });
                }
            }
        }
    }
    search.try_all(grid);
    // Then every hundredth around the strongest.
    let mut near = Vec::new();
    for i in search.best_first(search.allowed()).into_iter().take(5) {
        let c = search.tried[i].0.clone();
        for step in -9..=9 {
            let share_bp = c.share_bp + step * 100;
            if (0..=10_000).contains(&share_bp) {
                near.push(Candidate {
                    share_bp,
                    ..c.clone()
                });
            }
        }
    }
    search.try_all(near);

    let allowed = search.best_first(search.allowed());
    out.candidates = search.tried.len();
    out.rejected = search.tried.len() - allowed.len();

    // Why nothing, or not everything, fits.
    if base.extra <= 0 {
        out.infeasible.push(format!(
            "There is no spare money: each month needs about {} more than regular take-home gives after spending, required payments and tax.",
            dollars(-base.extra)
        ));
    }
    if now.shortfall > 0 {
        out.infeasible.push(format!(
            "The current path runs short by up to {}{}. No split of spare money removes a shortfall: income, spending or required payments must change.",
            dollars(now.shortfall),
            now.first_shortfall
                .as_ref()
                .map_or_else(String::new, |m| format!(", first in {m}"))
        ));
    }
    let Some(&best) = allowed.first() else {
        out.recommended = now;
        out.events = current.events;
        out.infeasible.push(
            "No plan satisfies every rule, so none is recommended. The current path is shown."
                .into(),
        );
        return finish(input, out, &[], &current.result);
    };
    let chosen = search.tried[best].0.clone();
    let projected = &search.tried[best].1;
    let result = &projected.result;
    let with = summary("Recommended plan", result);
    let soonest = months_to(result, floor, target);
    if soonest > by {
        let reach = if soonest >= NEVER {
            "within the five years".to_string()
        } else {
            format!("for {soonest} months")
        };
        out.infeasible.push(format!(
            "The minimum liquid money of {} cannot be reached within {by} months by any plan; even the fastest does not get there {reach}. It is now {}.",
            dollars(target),
            dollars(liquid)
        ));
    }
    let (months_below, _, lowest) = below(result, floor, target);
    out.months_below = months_below;
    out.lowest_liquid = lowest;
    if months_below > 0 {
        out.infeasible.push(format!(
            "Liquid money falls below the minimum of {} in {months_below} months of the projection, to as low as {}, even under the best plan.",
            dollars(target),
            dollars(lowest)
        ));
    }
    if !with.late_goals.is_empty() {
        out.infeasible.push(format!(
            "No plan meets every goal date. Late under the best plan: {}.",
            with.late_goals.join(", ")
        ));
    }
    if projected.events.iter().any(|e| e.date.is_none()) {
        out.infeasible.push(
            "Some events' conditions are not met under any plan that keeps the rules.".into(),
        );
    }
    out.feasible = out.infeasible.is_empty();
    out.recommended = with.clone();
    out.recommended_strategy = strategy_key(chosen.strategy).into();
    out.recommended_share_bp = chosen.share_bp;
    out.following = chosen.strategy == base.strategy && chosen.share_bp == base.savings_share_bp;
    out.events = projected.events.clone();

    // The best plan under each other priority, for comparison.
    let mut alternatives = Vec::new();
    for p in [
        Priority::Debt,
        Priority::Savings,
        Priority::Retirement,
        Priority::Liquidity,
    ] {
        if priorities.first() == Some(&p) {
            continue;
        }
        let pick = allowed
            .iter()
            .copied()
            .min_by_key(|&i| (search.order(i, &[p]), search.tried[i].0.contribution));
        if let Some(i) = pick.filter(|i| *i != best) {
            let c = &search.tried[i].0;
            let s = summary("", &search.tried[i].1.result);
            alternatives.push(format!(
                "For {}: {} of spare money to savings, debts {}, {}. Five-year net worth {}{}, debt-free {}.",
                p.words(),
                percent(c.share_bp),
                strategy_words(c.strategy),
                search.options[c.contribution].label.to_lowercase(),
                if s.net_worth_5y >= with.net_worth_5y { "+" } else { "-" },
                dollars((s.net_worth_5y - with.net_worth_5y).abs()),
                s.debt_free.as_deref().unwrap_or("not within fifty years"),
            ));
        }
    }

    // Contributions are credited with what they add on top of the same split.
    let without = {
        let mut c = chosen.clone();
        c.contribution = 0;
        summary("", &search.evaluate(&c).result)
    };
    let signed = |v: i64| format!("{}{}", if v >= 0 { "+" } else { "-" }, dollars(v.abs()));
    let first = priorities.first().copied().unwrap_or(Priority::Liquidity);
    let has_debt = base.debts.iter().any(|d| d.owed > 0 && !d.terms.excluded);
    let gap = search.funds[chosen.fund].0;
    let fund = if gap > 0 {
        format!(
            " First set up an emergency fund of {} on the Savings and debt screen, so saving runs beside debt repayment.",
            dollars(gap)
        )
    } else {
        String::new()
    };
    out.recommendations.push(Recommendation {
        id: "allocation",
        title: "Use of spare money".into(),
        action: if has_debt {
            format!(
                "Of the {} spare each month, send {} to savings while debts remain and the rest to debts, {}.{fund}",
                dollars(base.extra.max(0)),
                percent(chosen.share_bp),
                strategy_words(chosen.strategy)
            )
        } else {
            format!(
                "Keep saving the {} spare each month, in the order of your funds' priorities.{fund}",
                dollars(base.extra.max(0))
            )
        },
        why: format!(
            "Of {} plans, {} keep every rule. This one does best for {}.",
            out.candidates,
            allowed.len(),
            first.words()
        ),
        short_term: format!(
            "After a year: savings {} and net worth {} against the current path.",
            signed(without.savings_1y - now.savings_1y),
            signed(without.net_worth_1y - now.net_worth_1y)
        ),
        long_term: format!(
            "After five years: net worth {} and interest {}. Debt-free {}, now {}.",
            signed(without.net_worth_5y - now.net_worth_5y),
            signed(without.interest_5y - now.interest_5y),
            without.debt_free.as_deref().unwrap_or("not within fifty years"),
            now.debt_free.as_deref().unwrap_or("not within fifty years")
        ),
        tradeoffs: vec![
            "Money sent to a debt cannot be drawn back; money saved earns less than most debts cost.".into(),
            "A different order of priorities gives a different answer: see the alternatives.".into(),
        ],
        assumptions: vec![
            format!(
                "Spare money is regular take-home less spending, required payments and tax funding, plus the counted share of supplemental pay: {} a month.",
                dollars(base.extra)
            ),
            format!(
                "Minimum liquid money {} ({} months of spending and required payments), to be reached within {by} months and then held. Lowest after that: {}.",
                dollars(target),
                input.liquidity_months,
                dollars(out.lowest_liquid)
            ),
            "Returns and growth are the rates on the Net worth screen.".into(),
        ],
        method: "Contribution choices are screened, then every debt order and savings share in tenths, then hundredths around the five strongest; each is simulated month by month. Plans that break a rule are dropped; the rest are ordered by your priorities, then net worth, then interest. A search, not a proof that no better plan exists.".into(),
        alternatives,
        figures: vec![
            Figure { label: "Spare each month".into(), value: dollars(base.extra) },
            Figure { label: "Liquid money now".into(), value: dollars(liquid) },
            Figure { label: "Minimum liquid money".into(), value: dollars(target) },
        ],
    });

    if chosen.contribution > 0 {
        let option = &search.options[chosen.contribution];
        let elections: Vec<String> = option
            .changes
            .iter()
            .filter_map(|c| {
                base.household
                    .jobs
                    .iter()
                    .find(|j| j.id == c.job_id)
                    .map(|j| {
                        format!(
                            "{}: traditional {} (now {}), Roth {}",
                            j.employer,
                            percent(i64::from(c.traditional_bp)),
                            percent(i64::from(j.traditional_bp)),
                            percent(i64::from(c.roth_bp))
                        )
                    })
            })
            .collect();
        let added = with.retirement_5y - without.retirement_5y;
        out.recommendations.push(Recommendation {
            id: "contributions",
            title: "Retirement contributions across employers".into(),
            action: format!("{}. {}.", option.label, elections.join("; ")),
            why: "It is part of the same plan as the use of spare money, so its cost is already taken from that pool.".into(),
            short_term: format!(
                "After a year: net worth {} on top of the split alone; savings {}.",
                signed(with.net_worth_1y - without.net_worth_1y),
                signed(with.savings_1y - without.savings_1y)
            ),
            long_term: format!(
                "After five years: {} more into retirement accounts and net worth {} on top of the split alone.",
                dollars(added),
                signed(with.net_worth_5y - without.net_worth_5y)
            ),
            tradeoffs: vec![
                "Retirement money is hard to reach before 59 and a half.".into(),
                "Less take-home pay each period. Employer money may not be vested.".into(),
            ],
            assumptions: vec![
                "Pay continues at today's rate. A person's limit is shared across their employers.".into(),
                "Net worth counts traditional balances before the tax due when taken out; the Roth comparison below allows for that tax.".into(),
            ],
            method: "Employer match and limits from the Payroll calculation; take-home and tax from the yearly forecast.".into(),
            alternatives: search
                .options
                .iter()
                .enumerate()
                .filter(|(i, _)| *i != chosen.contribution)
                .map(|(_, o)| o.label.clone())
                .collect(),
            figures: Vec::new(),
        });
    }

    let base_chosen = search.base_for(&chosen);
    let changes = search.changes_for(&chosen);
    let chosen_input = Input {
        base: base_chosen,
        settings: input.settings,
        mode: input.mode,
        liquidity_months: input.liquidity_months,
        floor: input.floor,
        retirement: input.retirement,
    };
    finish(&chosen_input, out, &changes, result)
}

/// Everything that stands beside the plan: tax reserve, retirement, stress,
/// sensitivity and sales. None of these claims any of the spare money.
fn finish(
    input: &Input<'_>,
    mut out: Optimization,
    plan: &[Change],
    chosen: &ScenarioResult,
) -> Optimization {
    let base = &input.base;
    if base.spending <= 0 {
        out.notes.insert(
            0,
            "No spending is recorded, so the minimum liquid money and the spending tests mean little. Schedule bills or set budget targets first.".into(),
        );
    }
    tax_reserve(base, &mut out);
    if base.baseline > 0 && base.unknown_debts.is_empty() {
        liquidity_excess(input, &mut out);
        stress(input, plan, chosen, &mut out);
        sensitivity(input, plan, chosen, &mut out);
        sales(input, plan, chosen, &mut out);
    }
    retirement_findings(input, chosen, &mut out);
    match out.mode {
        Mode::Informational => {
            for r in &mut out.recommendations {
                r.action = String::new();
                r.alternatives.clear();
                r.tradeoffs.clear();
            }
        }
        Mode::Advisory => {
            for r in &mut out.recommendations {
                r.alternatives.truncate(1);
            }
        }
        Mode::Optimization => {}
    }
    out
}

fn tax_reserve(base: &Base<'_>, out: &mut Optimization) {
    let year = base.today.year().max(RULE_YEAR);
    let projection = crate::projection::project(base.household, year, base.today);
    let Some((balance, provisional)) = projection.still_owed() else {
        out.notes.push(format!(
            "Tax adequacy could not be checked: {}",
            projection.withheld_because.join(" ")
        ));
        return;
    };
    let unfunded = projection
        .unfunded
        .unwrap_or_else(|| (balance - projection.reserve).max(0));
    let harbor = projection.extra_for_safe_harbor.unwrap_or(0);
    if unfunded <= 0 && harbor <= 0 {
        return;
    }
    out.recommendations.push(Recommendation {
        id: "tax",
        title: if provisional {
            "Tax reserve (provisional)".into()
        } else {
            "Tax reserve".into()
        },
        action: if harbor > 0 {
            format!(
                "Withhold about {} more from each remaining regular paycheck, or pay it as estimated tax.",
                dollars(harbor)
            )
        } else {
            format!("Set aside {} more for the balance due.", dollars(unfunded))
        },
        why: format!(
            "The forecast leaves {} still to pay for {year}, of which {} is not covered by the reserve.",
            dollars(balance.max(0)),
            dollars(unfunded.max(0))
        ),
        short_term: "Funding it is already taken off before spare money is counted, so this does not add to the plan above.".into(),
        long_term: "Avoids a large payment at filing and, where the safe harbor is missed, a possible penalty.".into(),
        tradeoffs: vec!["Money withheld early earns nothing for you.".into()],
        assumptions: if provisional {
            vec![format!(
                "PROVISIONAL: a paycheck is missing, so withholding is assumed. If nothing more were withheld, {} would be owed.",
                dollars(projection.provisional.as_ref().map_or(0, |p| p.at_most))
            )]
        } else {
            vec!["Future pay follows each job's current election.".into()]
        },
        method: "Yearly federal forecast and safe-harbor test from the Payroll screen.".into(),
        alternatives: vec!["Keep the money in your own tax reserve and pay at filing, accepting any penalty.".into()],
        figures: vec![Figure { label: "Projected balance".into(), value: dollars(balance) }],
    });
}

fn liquidity_excess(input: &Input<'_>, out: &mut Optimization) {
    let excess = out.liquidity_now - out.liquidity_target;
    let debt = input
        .base
        .debts
        .iter()
        .filter(|d| d.owed > 0 && !d.terms.excluded && !d.terms.pay_in_full)
        .max_by_key(|d| d.terms.rate_on(input.base.today, input.base.today));
    let Some(debt) = debt else { return };
    // Not worth saying if the plan clears the debts within months anyway, or
    // if the minimum is unreliable because no spending is recorded.
    if input.base.spending <= 0
        || months_until(input.base.today, out.recommended.debt_free.as_deref()) <= 6
    {
        return;
    }
    // Never more than the plan can spare at its tightest month.
    let amount = excess
        .min(debt.owed)
        .min(out.lowest_liquid - out.liquidity_target);
    let rate = debt.terms.rate_on(input.base.today, input.base.today);
    if amount < 100_000 || rate == 0 {
        return;
    }
    let yearly = crate::percent_of(amount, rate.max(0) as u32);
    out.recommendations.push(Recommendation {
        id: "cash",
        title: "Cash above the minimum".into(),
        action: format!("Consider paying {} of {} from cash.", dollars(amount), debt.name),
        why: format!(
            "Liquid money is {} above the minimum you set, while this debt charges {}.",
            dollars(excess),
            percent(rate)
        ),
        short_term: format!("About {} a year less interest at today's balance.", dollars(yearly)),
        long_term: "The debt ends sooner and its required payment is freed. Not included in the figures above.".into(),
        tradeoffs: vec!["The cash is gone; a surprise cost would have to be met some other way.".into()],
        assumptions: vec!["Money already set aside in funds and the cash floor are not counted as excess.".into()],
        method: "Liquid money less the minimum, times the debt's rate.".into(),
        alternatives: vec!["Keep the cash as a larger cushion.".into()],
        figures: Vec::new(),
    });
}

/// The largest job that is not supplemental.
fn main_job<'a>(base: &Base<'a>) -> Option<&'a crate::model::Job> {
    base.household
        .jobs
        .iter()
        .filter(|j| !j.supplemental)
        .max_by_key(|j| j.gross_per_pay)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Shock {
    Market,
    Supplemental,
    MainPay,
    Surprise,
    Spending,
}

fn stress(input: &Input<'_>, plan: &[Change], chosen: &ScenarioResult, out: &mut Optimization) {
    let base = &input.base;
    let (y, m, _) = base.today.parts();
    let next = Date::new(y, m, 1)
        .and_then(|s| add_months(s, 1, 1))
        .unwrap_or(base.today);
    let side: Vec<Change> = base
        .household
        .jobs
        .iter()
        .filter(|j| j.supplemental)
        .map(|j| Change {
            kind: Kind::EndJob,
            job_id: j.id.clone(),
            date: next.text(),
            ..Change::default()
        })
        .collect();
    let regular: i64 = base
        .household
        .jobs
        .iter()
        .filter(|j| !j.supplemental)
        .map(|j| j.gross_per_pay)
        .sum();
    let main = main_job(base).filter(|_| regular > 0);
    let changes_for = |shock: Shock| -> Vec<Change> {
        let monthly = |amount: i64, months: Option<i64>| Change {
            kind: Kind::Recurring,
            date: next.text(),
            end: months
                .and_then(|n| add_months(next, n - 1, 1))
                .map_or_else(String::new, Date::text),
            amount,
            ..Change::default()
        };
        match shock {
            Shock::Market => Vec::new(),
            Shock::Supplemental => side.clone(),
            Shock::MainPay => main.map_or_else(Vec::new, |job| {
                let lost = (i128::from(base.baseline) * i128::from(job.gross_per_pay)
                    / i128::from(regular)) as i64;
                vec![monthly(lost, Some(6))]
            }),
            Shock::Surprise => vec![Change {
                kind: Kind::OneTime,
                date: next.text(),
                amount: base.spending * 3,
                ..Change::default()
            }],
            Shock::Spending => vec![monthly(base.spending / 10, None)],
        }
    };
    let words = |shock: Shock| match shock {
        Shock::Market => "markets fall 30% today".to_string(),
        Shock::Supplemental => "every supplemental job ends next month".to_string(),
        Shock::MainPay => format!(
            "no pay from {} for six months",
            main.map_or("the main job", |j| j.employer.as_str())
        ),
        Shock::Surprise => "a surprise cost of three months' spending".to_string(),
        Shock::Spending => "spending 10% higher".to_string(),
    };
    use Shock::{MainPay, Market, Spending, Supplemental, Surprise};
    let combined: [&[Shock]; 9] = [
        &[Market],
        &[Supplemental],
        &[MainPay],
        &[Surprise],
        &[Spending],
        &[Supplemental, Surprise],
        &[Supplemental, Market],
        &[Supplemental, Surprise, Market],
        &[MainPay, Surprise, Market],
    ];
    let middle = summary("", chosen).net_worth_5y;
    for shocks in combined {
        if (shocks.contains(&Supplemental) && side.is_empty())
            || (shocks.contains(&MainPay) && main.is_none())
        {
            continue;
        }
        let mut shocked = base.clone();
        if shocks.contains(&Market) {
            shocked.invested.brokerage = base.invested.brokerage * 7 / 10;
            shocked.invested.retirement = base.invested.retirement * 7 / 10;
            shocked.net_worth -= (base.invested.brokerage - shocked.invested.brokerage)
                + (base.invested.retirement - shocked.invested.retirement);
        }
        let mut changes = plan.to_vec();
        changes.extend(shocks.iter().flat_map(|s| changes_for(*s)));
        let r = project_plan(&shocked, &changes, &input.settings.events, input.floor).result;
        let text = shocks
            .iter()
            .map(|s| words(*s))
            .collect::<Vec<_>>()
            .join(", and ");
        let name = format!("{}{}", text[..1].to_uppercase(), &text[1..]);
        let (months_below, _, lowest_liquid) = below(&r, input.floor, out.liquidity_target);
        let result = summary(&name, &r);
        let net_worth_change = result.net_worth_5y - middle;
        out.stress.push(Effect {
            name,
            result,
            net_worth_change,
            months_below,
            lowest_liquid,
        });
    }
    let short: Vec<&str> = out
        .stress
        .iter()
        .filter(|e| e.result.shortfall > out.recommended.shortfall)
        .map(|e| e.name.as_str())
        .collect();
    if !short.is_empty() {
        out.recommendations.push(Recommendation {
            id: "stress",
            title: "What the plan does not survive".into(),
            action: "Keep more liquid money before adding to long-term commitments, or decide now what spending would stop.".into(),
            // Names keep their capitals: some are employers.
            why: format!("The plan runs short if: {}.", short.join("; ")),
            short_term: "A shortfall would mean borrowing or missing payments.".into(),
            long_term: "A larger cushion lowers this risk and costs some growth or interest.".into(),
            tradeoffs: vec!["Cash kept idle does not repay debt or grow.".into()],
            assumptions: vec!["Shocks begin next month; combined shocks happen together.".into()],
            method: "The recommended plan is re-run with each shock, and events are dated again on that path.".into(),
            alternatives: vec!["Raise the months of minimum liquidity in the settings and compare.".into()],
            figures: Vec::new(),
        });
    }
}

fn sensitivity(
    input: &Input<'_>,
    plan: &[Change],
    chosen: &ScenarioResult,
    out: &mut Optimization,
) {
    let base = &input.base;
    let middle = summary("", chosen).net_worth_5y;
    let worth = |b: &Base<'_>, extra: Option<Change>| {
        let mut changes = plan.to_vec();
        changes.extend(extra);
        let r = project_plan(b, &changes, &input.settings.events, input.floor).result;
        summary("", &r).net_worth_5y - middle
    };
    let mut add = |name: &str, lower: i64, higher: i64| {
        out.sensitivity.push(Sensitivity {
            assumption: name.into(),
            lower,
            higher,
            spread: (higher - lower).abs(),
        });
    };
    let returns = |by: i64| {
        let mut b = base.clone();
        b.assumptions.brokerage_bp += by;
        b.assumptions.retirement_bp += by;
        worth(&b, None)
    };
    add("Investment returns, 2 points", returns(-200), returns(200));
    let rates = |by: i64| {
        let debts: Vec<crate::plan::Debt> = base
            .debts
            .iter()
            .map(|d| {
                let mut d = d.clone();
                d.terms.shift_rates(by);
                d
            })
            .collect();
        let mut b = base.clone();
        b.debts = &debts;
        worth(&b, None)
    };
    add("Interest rates on debts, 2 points", rates(-200), rates(200));
    let spending = |share: i64| {
        worth(
            base,
            Some(Change {
                kind: Kind::Recurring,
                date: base.today.text(),
                amount: base.spending * share / 100,
                ..Change::default()
            }),
        )
    };
    add("Spending, 10%", spending(-10), spending(10));
    if let Some(job) = main_job(base) {
        let pay = |share: i64| {
            worth(
                base,
                Some(Change {
                    kind: Kind::PayChange,
                    job_id: job.id.clone(),
                    date: base.today.text(),
                    amount: job.gross_per_pay * share / 100,
                    ..Change::default()
                }),
            )
        };
        add("Main job pay, 5%", pay(95), pay(105));
    }
    let property = |by: i64| {
        let mut b = base.clone();
        b.assumptions.property_bp += by;
        worth(&b, None)
    };
    add(
        "Property values, 2 points a year",
        property(-200),
        property(200),
    );
    out.sensitivity.sort_by_key(|s| -s.spread);
}

/// Extra federal tax from a gain, by the yearly forecast with and without it.
fn federal_on(base: &Household, year: i64, today: Date, sale: &Sale, gain: i64) -> Option<i64> {
    let year = year.max(RULE_YEAR);
    let without = crate::projection::project(base, year, today).total_tax?;
    let mut with = base.clone();
    if sale.held_over_a_year {
        with.tax.qualified_gains += gain;
    } else {
        with.tax.other_income += gain;
    }
    Some(crate::projection::project(&with, year, today).total_tax? - without)
}

fn sales(input: &Input<'_>, plan: &[Change], chosen: &ScenarioResult, out: &mut Optimization) {
    let base = &input.base;
    let middle = summary("", chosen).net_worth_5y;
    for sale in &input.settings.sales {
        let gain = (sale.value - sale.selling_costs - sale.basis - sale.excluded_gain).max(0);
        let federal = if gain == 0 {
            Some(0)
        } else {
            federal_on(base.household, RULE_YEAR, base.today, sale, gain)
        };
        let washington = crate::state::residence(base.household) == "WA";
        let state = if washington && sale.held_over_a_year && !sale.real_estate {
            pack_for(RULE_YEAR).map_or(0, |p| p.washington.capital_gains_excise(gain))
        } else {
            0
        };
        let net = federal.map(|f| sale.value - sale.selling_costs - f - state - sale.debt_paid);
        let after = net.map(|net| {
            let mut changes = plan.to_vec();
            changes.push(Change {
                kind: Kind::OneTime,
                date: sale.date.clone(),
                amount: -net,
                ..Change::default()
            });
            project_plan(base, &changes, &input.settings.events, input.floor).result
        });
        // The asset leaves the books as the cash arrives.
        let change = after
            .as_ref()
            .map(|r| summary("", r).net_worth_5y - middle - sale.value + sale.debt_paid);
        out.sales.push(SaleResult {
            label: sale.label.clone(),
            gain,
            federal_tax: federal,
            state_tax: state,
            net_cash: net,
            debt_free: after.and_then(|r| r.debt_free),
            net_worth_change_5y: change,
        });
    }
    if !out.sales.is_empty() {
        out.notes.push(
            "Sales: federal tax is the change in the yearly forecast, so it includes the investment income tax. A home-sale exclusion, depreciation recapture and losses are not worked out: enter any untaxed gain yourself. Washington excise is applied to long-term gains other than real estate. The asset's own future growth and income are given up and not modelled.".into(),
        );
    }
}

fn retirement_findings(input: &Input<'_>, chosen: &ScenarioResult, out: &mut Optimization) {
    let base = &input.base;
    let independent = chosen.horizons.iter().find(|h| h.independent);
    out.notes.push(match independent {
        Some(h) => format!(
            "Regular pay alone covers spending, required payments, tax and goal saving from month {}.",
            h.months
        ),
        None => "Within five years regular pay alone does not cover spending, required payments, tax and goal saving, so supplemental work is still needed.".into(),
    });
    let Some((plan, balances)) = input.retirement else {
        out.notes
            .push("Retirement comparisons need settings on the Retirement screen.".into());
        return;
    };
    let analysis = match retirement::analyze(base.household, plan, balances, base.today) {
        Ok(a) => a,
        Err(e) => {
            out.notes
                .push(format!("Retirement comparisons could not run: {e}"));
            return;
        }
    };
    out.retirement = analysis.comparisons.clone();
    let groups = [
        (
            "claiming",
            "Social Security claiming",
            "Social Security claiming age",
        ),
        ("retireDate", "Retirement date", "Retirement date"),
        (
            "contributions",
            "Contributions",
            "Traditional or Roth, and how much",
        ),
        ("conversion", "Roth conversion", "Roth conversion timing"),
    ];
    for (id, group, title) in groups {
        let rows: Vec<&Comparison> = analysis
            .comparisons
            .iter()
            .filter(|c| c.group == group)
            .collect();
        let Some(as_is) = rows.iter().find(|c| c.current) else {
            continue;
        };
        let Some(best) = rows.iter().max_by_key(|c| (c.success_bp, c.ending)) else {
            continue;
        };
        let better = best.success_bp >= as_is.success_bp + 200
            || (best.success_bp >= as_is.success_bp
                && best.ending > as_is.ending + as_is.ending / 50);
        let action = if better && !best.current {
            format!("Consider: {}.", best.label)
        } else {
            "Keep the present choice: no option tried is clearly better.".into()
        };
        out.recommendations.push(Recommendation {
            id,
            title: title.into(),
            action,
            why: format!(
                "Present choice: spending met in {} of simulations, ending with {}. Best tried ({}): {}, ending with {}.",
                percent(i64::from(as_is.success_bp)),
                dollars(as_is.ending),
                best.label,
                percent(i64::from(best.success_bp)),
                dollars(best.ending)
            ),
            short_term: if id == "retireDate" {
                "Later means more working years; earlier means drawing savings sooner.".into()
            } else {
                "Changes this year's tax or income; see the Retirement screen for each year.".into()
            },
            long_term: format!(
                "Against the present choice: ending balance {}{}, lifetime tax {}{}.",
                if best.ending >= as_is.ending { "+" } else { "-" },
                dollars((best.ending - as_is.ending).abs()),
                if best.lifetime_tax >= as_is.lifetime_tax { "+" } else { "-" },
                dollars((best.lifetime_tax - as_is.lifetime_tax).abs())
            ),
            tradeoffs: vec![
                "The highest ending balance is not always the best choice: health, work and family matter too.".into(),
            ],
            assumptions: analysis.assumptions.clone(),
            method: "Retirement projection and simulations from the Retirement screen. It is separate from the five-year plan and spends none of its spare money.".into(),
            alternatives: rows
                .iter()
                .filter(|c| !c.current && c.label != best.label)
                .map(|c| format!("{}: met in {}, ending {}.", c.label, percent(i64::from(c.success_bp)), dollars(c.ending)))
                .collect(),
            figures: Vec::new(),
        });
    }

    // What moves the retirement result most.
    let middle = analysis.expected.ending - analysis.expected.total_shortfall;
    let ending = |change: &dyn Fn(&mut RetirementPlan)| {
        let mut p = plan.clone();
        change(&mut p);
        p.runs = 1;
        retirement::analyze(base.household, &p, balances, base.today).map_or(0, |a| {
            a.expected.ending - a.expected.total_shortfall - middle
        })
    };
    let mut add = |name: &str, lower: i64, higher: i64| {
        out.retirement_sensitivity.push(Sensitivity {
            assumption: name.into(),
            lower,
            higher,
            spread: (higher - lower).abs(),
        });
    };
    let returns = |by: i64| {
        ending(&move |p| {
            p.return_before_bp += by;
            p.return_after_bp += by;
        })
    };
    add("Investment returns, 1 point", returns(-100), returns(100));
    let inflation = |by: i64| ending(&move |p| p.inflation_bp = (p.inflation_bp + by).max(0));
    add("Inflation, 1 point", inflation(-100), inflation(100));
    let spending = |share: i64| ending(&move |p| p.spending = p.spending * share / 100);
    add("Retirement spending, 10%", spending(90), spending(110));
    let age = |by: i64| {
        ending(&move |p| {
            for person in &mut p.people {
                person.longevity_age = (person.longevity_age + by).clamp(person.retire_age, 115);
            }
        })
    };
    add("Length of life, 5 years", age(-5), age(5));
    let cut = |bp: u32| {
        ending(&move |p| {
            p.ss_cut_bp = bp;
            p.ss_cut_year = 2033;
        })
    };
    add("Social Security cut of 20% from 2033", 0, cut(2_000));
    out.retirement_sensitivity.sort_by_key(|s| -s.spread);
}

#[cfg(test)]
#[path = "optimize_tests.rs"]
mod tests;
