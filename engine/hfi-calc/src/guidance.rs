//! Guidance: what needs attention, why, and what it is worth, from figures the
//! other engines have already worked out. There is no combined score. Nothing
//! here acts on anything.
//!
//! Ranking: first by tier (1 a cost or failure ahead, 2 protection, 3
//! improvement), then by the amount at stake, largest first.

use crate::date::Date;
use crate::dollars;
use crate::scenario::Outlook;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    /// Facts and figures only.
    Informational,
    /// Adds what could be done and what it costs.
    #[default]
    Advisory,
    /// Adds alternative allocations worth comparing.
    Optimization,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GuidanceSettings {
    pub mode: Mode,
    /// Months of essential outflow to keep liquid; zero means three.
    pub liquidity_months: u32,
}

impl GuidanceSettings {
    pub fn months(&self) -> i64 {
        i64::from(if self.liquidity_months == 0 {
            3
        } else {
            self.liquidity_months.min(24)
        })
    }
}

#[derive(Clone, Debug, Default)]
pub struct Goal {
    pub name: String,
    pub allocated: i64,
    pub target: i64,
    pub required_per_month: Option<i64>,
    pub on_course: bool,
}

/// Everything guidance reads. Money is cents; monthly figures are averages.
#[derive(Clone, Debug, Default)]
pub struct Facts {
    pub baseline: Option<i64>,
    pub spending: i64,
    /// Whether anything recorded says what spending is, whether a tax forecast
    /// could be made, and whether every debt has a required payment. A figure
    /// resting on one that is false is not reported as known.
    pub spending_known: bool,
    pub tax_known: bool,
    pub terms_known: bool,
    pub minimums: i64,
    pub tax_funding: i64,
    /// Tax funding with no help from supplemental jobs.
    pub tax_funding_alone: i64,
    pub shortfall: i64,
    pub binding: Vec<String>,
    pub surplus: i64,
    pub liquid: i64,
    pub safe_to_spend: i64,
    pub safe_until: String,
    pub floor: i64,
    /// First day of the cautious forecast below zero, and below floor and reserves.
    pub below_zero: Option<String>,
    pub below_floor: Option<String>,
    pub lowest: i64,
    pub forecast_until: String,
    pub overdue: Vec<(String, i64)>,
    pub deficits: Vec<(String, i64)>,
    pub tax_balance: Option<i64>,
    pub tax_reserve: i64,
    pub tax_items_unpaid: i64,
    pub safe_harbor_shortfall: Option<i64>,
    pub tax_withheld_because: Vec<String>,
    pub estimated_rules: Vec<String>,
    /// (limit, excess projected over it)
    pub limits_over: Vec<(String, i64)>,
    pub limits_near: Vec<String>,
    pub limits_checked: usize,
    pub missed_match: Vec<(String, i64)>,
    pub goals: Vec<Goal>,
    pub debt_now: i64,
    pub debt_year_ago: Option<i64>,
    pub debt_free: Option<String>,
    pub missed_deadlines: Vec<String>,
    /// Total interest by strategy, the chosen one first.
    pub strategy_interest: Vec<(String, i64)>,
    /// Over the last three full months: (income, spending).
    pub recent: Option<(i64, i64)>,
    pub history_months: usize,
    /// Monthly: gross, kept after tax, set aside for tax.
    pub supplemental: Option<(i64, i64, i64)>,
    pub supplemental_counted: bool,
    /// (title, monthly saving, how it was worked out)
    pub opportunities: Vec<(String, i64, String)>,
    pub net_worth: i64,
    pub year_end: String,
    pub months_to_year_end: i64,
    pub interest_to_year_end: i64,
    pub one_off_costs: i64,
    pub tax_uncovered: i64,
    pub data_gaps: Vec<String>,
    /// Any money account, card or loan has been entered.
    pub accounts_known: bool,
    /// This month, as year × 12 + month − 1.
    pub month_now: i64,
    /// Each required debt payment and the months until it ends; none if never.
    pub payments: Vec<(i64, Option<i64>)>,
    /// Each dated goal's monthly saving and the months until its date.
    pub goal_saving: Vec<(i64, Option<i64>)>,
    pub outlook: Option<Outlook>,
    /// (liquid, retirement, property, debts)
    pub wealth: (i64, i64, i64, i64),
    /// (company, share of invested money in basis points, value)
    pub concentrated: Vec<(String, i64, i64)>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct Fact {
    pub label: String,
    pub value: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dimension {
    pub id: &'static str,
    pub title: &'static str,
    pub value: String,
    /// "ok", "watch", "act" or "unknown".
    pub status: &'static str,
    pub formula: &'static str,
    pub inputs: Vec<Fact>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recommendation {
    pub id: String,
    pub tier: u8,
    pub title: String,
    /// Absent in informational mode.
    pub action: Option<String>,
    pub tradeoff: Option<String>,
    pub rationale: String,
    pub impact: Option<i64>,
    /// What the impact figure is, such as "a year".
    pub impact_basis: &'static str,
    pub data: Vec<Fact>,
    /// The screen with the detail.
    pub page: &'static str,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Guidance {
    pub dimensions: Vec<Dimension>,
    pub recommendations: Vec<Recommendation>,
    /// Dismissed or snoozed, still listed so nothing is lost.
    pub hidden: Vec<HiddenAlert>,
    /// What baseline pay would have to cover in each month ahead, without the
    /// extra jobs. Empty when any figure behind it is not known.
    pub path: Vec<Step>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct Step {
    /// `YYYY-MM`.
    pub month: String,
    pub needed: i64,
    pub pay: i64,
}

/// The independence requirement, month by month, as required payments end and
/// dated goals pass, on the current plan. Spending and tax are held as now.
pub fn independence_path(f: &Facts) -> Vec<Step> {
    let Some(pay) = f.baseline else {
        return Vec::new();
    };
    if !f.spending_known || !f.tax_known || !f.terms_known {
        return Vec::new();
    }
    // A year past the last change, at least two years and at most ten.
    let last = f
        .payments
        .iter()
        .chain(&f.goal_saving)
        .filter_map(|p| p.1)
        .max()
        .unwrap_or(0);
    let months = (last + 12).clamp(24, 120);
    (0..=months)
        .map(|ahead| {
            let due = |list: &[(i64, Option<i64>)]| -> i64 {
                list.iter()
                    .filter(|p| p.1.is_none_or(|ends| ahead < ends))
                    .map(|p| p.0)
                    .sum()
            };
            let at = f.month_now + ahead;
            Step {
                month: format!("{:04}-{:02}", at / 12, at % 12 + 1),
                needed: f.spending + f.tax_funding_alone + due(&f.payments) + due(&f.goal_saving),
                pay,
            }
        })
        .collect()
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HiddenAlert {
    #[serde(flatten)]
    pub alert: Recommendation,
    /// The day it returns; empty when dismissed.
    pub until: String,
}

/// What an alert looked like when it was put aside.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AlertState {
    pub id: String,
    pub until: String,
    pub tier: u8,
    pub title: String,
    pub impact: Option<i64>,
}

/// The longest a cost or failure ahead can be put aside.
pub const CRITICAL_SNOOZE_DAYS: i64 = 30;

impl AlertState {
    /// Still applies: not expired, and nothing material has got worse. A new
    /// title (a new date or count), a more urgent kind, or at least 10% and
    /// $50 more at stake brings the alert back.
    fn holds(&self, alert: &Recommendation, today: Date) -> bool {
        if !self.until.is_empty() && Date::parse(&self.until).is_none_or(|until| today >= until) {
            return false;
        }
        let grown = match (self.impact, alert.impact) {
            (Some(was), Some(now)) => now - was >= (was.abs() / 10).max(5_000),
            (None, Some(_)) => true,
            _ => false,
        };
        // A warning that has become critical cannot stay dismissed.
        let critical_dismissed = alert.tier == 1 && self.until.is_empty();
        alert.tier >= self.tier && alert.title == self.title && !grown && !critical_dismissed
    }
}

impl Guidance {
    /// Moves alerts that have been put aside out of the main list.
    pub fn set_aside(&mut self, states: &[AlertState], today: Date) {
        let mut shown = Vec::new();
        for alert in std::mem::take(&mut self.recommendations) {
            match states
                .iter()
                .find(|s| s.id == alert.id && s.holds(&alert, today))
            {
                Some(state) => self.hidden.push(HiddenAlert {
                    until: state.until.clone(),
                    alert,
                }),
                None => shown.push(alert),
            }
        }
        self.recommendations = shown;
    }
}

fn fact(label: &str, value: impl Into<String>) -> Fact {
    Fact {
        label: label.into(),
        value: value.into(),
    }
}

fn money(label: &str, amount: i64) -> Fact {
    fact(label, dollars(amount))
}

/// A figure that may not be known. It is never shown as zero.
fn known_money(label: &str, amount: Option<i64>) -> Fact {
    fact(label, amount.map_or_else(|| "Not known".into(), dollars))
}

fn percent(bp: i64) -> String {
    format!("{}.{}%", bp / 100, (bp.abs() % 100) / 10)
}

fn ratio_bp(part: i64, whole: i64) -> i64 {
    if whole <= 0 {
        0
    } else {
        (i128::from(part) * 10_000 / i128::from(whole)) as i64
    }
}

/// What baseline take-home must cover to live without supplemental jobs.
pub fn independence_requirement(f: &Facts) -> (i64, i64) {
    let goals: i64 = f
        .goals
        .iter()
        .filter(|g| g.allocated < g.target)
        .filter_map(|g| g.required_per_month)
        .sum();
    (f.spending + f.minimums + f.tax_funding_alone + goals, goals)
}

fn essential(f: &Facts) -> i64 {
    f.spending + f.minimums
}

fn dimensions(f: &Facts, settings: &GuidanceSettings) -> Vec<Dimension> {
    let mut out = Vec::new();
    let mut add = |id, title, value: String, status, formula, inputs| {
        out.push(Dimension {
            id,
            title,
            value,
            status,
            formula,
            inputs,
        })
    };

    let lifestyle = f.spending + f.minimums;
    let spending = f.spending_known.then_some(f.spending);
    match f.baseline.filter(|_| f.spending_known) {
        Some(base) => {
            let margin = base - lifestyle;
            add(
                "lifestyle",
                "Baseline income against lifestyle",
                format!("{} a month to spare", dollars(margin)),
                if margin < 0 {
                    "act"
                } else if ratio_bp(margin, base) < 1_000 {
                    "watch"
                } else {
                    "ok"
                },
                "baseline take-home − spending − required debt payments",
                vec![
                    money("Baseline take-home a month", base),
                    money("Spending a month", f.spending),
                    money("Required debt payments", f.minimums),
                ],
            );
        }
        None => add(
            "lifestyle",
            "Baseline income against lifestyle",
            "Unknown".into(),
            "unknown",
            "baseline take-home − spending − required debt payments",
            vec![
                known_money("Baseline take-home a month", f.baseline),
                known_money("Spending a month", spending),
            ],
        ),
    }

    let need = essential(f);
    let covered_tenths = if need > 0 { f.liquid * 10 / need } else { 0 };
    add(
        "liquidity",
        "Stability and liquidity",
        if need > 0 && f.spending_known {
            format!(
                "{}.{} months of outflow held",
                covered_tenths / 10,
                covered_tenths % 10
            )
        } else {
            "Unknown".into()
        },
        if f.below_zero.is_some() || f.safe_to_spend < 0 {
            "act"
        } else if need == 0 || !f.spending_known {
            "unknown"
        } else if covered_tenths < settings.months() * 10 || f.below_floor.is_some() {
            "watch"
        } else {
            "ok"
        },
        "money in checking, savings and cash ÷ (spending + required payments)",
        vec![
            money("Liquid money", f.liquid),
            known_money("Monthly outflow", f.spending_known.then_some(need)),
            fact("Months wanted", settings.months().to_string()),
            money("Safe to spend today", f.safe_to_spend),
            money("Lowest cautious balance", f.lowest),
        ],
    );

    let funds = f.tax_reserve + f.tax_items_unpaid;
    add(
        "tax",
        "Tax preparedness",
        match f.tax_balance {
            None => "Not forecast".into(),
            Some(b) if b <= 0 => "No balance expected".into(),
            Some(b) => format!(
                "{} of the expected bill set aside",
                percent(ratio_bp(funds.min(b), b))
            ),
        },
        match f.tax_balance {
            None => "unknown",
            Some(b) if b > funds => "act",
            _ if f.safe_harbor_shortfall.is_some_and(|s| s > 0) => "watch",
            _ => "ok",
        },
        "(tax reserve + unpaid tax items) ÷ forecast balance due",
        vec![
            known_money("Forecast balance due", f.tax_balance),
            money("Tax reserve", f.tax_reserve),
            money("Unpaid tax items", f.tax_items_unpaid),
            fact(
                "Rules that are estimates or unofficial copies",
                f.estimated_rules.len().to_string(),
            ),
        ],
    );

    add(
        "limits",
        "Contribution limits",
        if f.limits_checked == 0 {
            "Not known".into()
        } else {
            format!(
                "{} over, {} close",
                f.limits_over.len(),
                f.limits_near.len()
            )
        },
        if !f.limits_over.is_empty() {
            "act"
        } else if !f.limits_near.is_empty() {
            "watch"
        } else if f.limits_checked == 0 {
            "unknown"
        } else {
            "ok"
        },
        "projected contributions for the year against each limit",
        vec![fact("Limits checked", f.limits_checked.to_string())],
    );

    let allocated: i64 = f.goals.iter().map(|g| g.allocated.min(g.target)).sum();
    let target: i64 = f.goals.iter().map(|g| g.target).sum();
    let rate = f
        .recent
        .filter(|(income, _)| *income > 0)
        .map(|(income, spent)| ratio_bp(income - spent, income));
    add(
        "savings",
        "Savings progress and rate",
        format!(
            "{} of goals; savings rate {}",
            if target > 0 {
                percent(ratio_bp(allocated, target))
            } else {
                "none set".into()
            },
            rate.map_or("unknown".into(), percent)
        ),
        if f.goals.iter().any(|g| !g.on_course) || rate.is_some_and(|r| r < 0) {
            "watch"
        } else if target == 0 && rate.is_none() {
            "unknown"
        } else {
            "ok"
        },
        "set aside ÷ targets; (income − spending) ÷ income over the last three full months",
        vec![
            money("Set aside for goals", allocated),
            money("Goal targets", target),
            money("Income, last three months", f.recent.map_or(0, |r| r.0)),
            money("Spending, last three months", f.recent.map_or(0, |r| r.1)),
        ],
    );

    add(
        "debt",
        "Debt reduction",
        match f.debt_year_ago.filter(|_| f.accounts_known) {
            Some(before) => format!(
                "{} owed, {} less than a year ago",
                dollars(f.debt_now),
                dollars(before - f.debt_now)
            ),
            None if !f.accounts_known => "Not known".into(),
            None => format!("{} owed", dollars(f.debt_now)),
        },
        if !f.accounts_known {
            "unknown"
        } else if !f.missed_deadlines.is_empty() {
            "act"
        } else if f.debt_year_ago.is_some_and(|b| f.debt_now > b) {
            "watch"
        } else {
            "ok"
        },
        "card and loan balances now against the same date a year earlier",
        vec![
            money("Owed now", f.debt_now),
            fact(
                "A year ago",
                f.debt_year_ago
                    .map_or("no records that far back".into(), dollars),
            ),
            fact(
                "Projected debt-free",
                f.debt_free
                    .clone()
                    .unwrap_or_else(|| "not within 50 years".into()),
            ),
        ],
    );

    if let Some((gross, kept, tax)) = f.supplemental {
        add(
            "supplemental",
            "Supplemental income kept",
            format!("{} of gross", percent(ratio_bp(kept, gross))),
            if ratio_bp(kept, gross) < 5_000 {
                "watch"
            } else {
                "ok"
            },
            "(take-home − tax not yet withheld) ÷ gross, for an average month",
            vec![
                money("Gross a month", gross),
                money("Kept after tax", kept),
                money("To the tax reserve", tax),
                fact(
                    "In savings and debt forecasts",
                    if f.supplemental_counted { "yes" } else { "no" },
                ),
                fact("In baseline lifestyle spending", "never"),
            ],
        );
    }

    let possible: i64 = f.opportunities.iter().map(|o| o.1).sum();
    add(
        "spending",
        "Spending reduction opportunities",
        format!("{} a month identified", dollars(possible)),
        if f.history_months < 3 {
            "unknown"
        } else if possible > 0 {
            "watch"
        } else {
            "ok"
        },
        "sum of the non-overlapping opportunities on Insights",
        vec![
            fact("Opportunities", f.opportunities.len().to_string()),
            fact("Months of history", f.history_months.to_string()),
        ],
    );

    let income = f.baseline.unwrap_or(0)
        + f.supplemental
            .filter(|_| f.supplemental_counted)
            .map_or(0, |s| s.1);
    let end = f.net_worth + f.months_to_year_end * (income - f.spending)
        - f.interest_to_year_end
        - f.one_off_costs
        - f.tax_uncovered;
    add(
        "yearEnd",
        "Projected year-end position",
        match f.baseline.filter(|_| f.spending_known) {
            Some(_) => format!("net worth {} at {}", dollars(end), f.year_end),
            None => "Unknown".into(),
        },
        match f.baseline.filter(|_| f.spending_known) {
            None => "unknown",
            Some(_) if end < f.net_worth => "watch",
            Some(_) => "ok",
        },
        "net worth now + months × (income − spending) − debt interest − one-off costs − tax not set aside",
        vec![
            money("Net worth now", f.net_worth),
            fact("Months", f.months_to_year_end.to_string()),
            known_money("Income a month", f.baseline.map(|_| income)),
            known_money("Spending a month", spending),
            money("Debt interest", f.interest_to_year_end),
            money("One-off planned costs", f.one_off_costs),
            money("Tax not set aside", f.tax_uncovered),
        ],
    );

    add(
        "wealth",
        "Net worth and investments",
        if f.accounts_known {
            format!("{} net worth", dollars(f.net_worth))
        } else {
            "Not known".into()
        },
        if !f.accounts_known {
            "unknown"
        } else if f.concentrated.is_empty() {
            "ok"
        } else {
            "watch"
        },
        "liquid + retirement (restricted) + property and other assets − debts, each counted once",
        vec![
            money("Liquid: cash and brokerage", f.wealth.0),
            money("Retirement, restricted", f.wealth.1),
            money("Property and other, illiquid", f.wealth.2),
            money("Debts", f.wealth.3),
            fact(
                "Companies over 10% of investments",
                f.concentrated.len().to_string(),
            ),
        ],
    );

    let (requirement, goals) = independence_requirement(f);
    let year_holds = f
        .outlook
        .as_ref()
        .is_none_or(|o| o.covered == o.months && o.shortfall == 0);
    // Anything missing can only raise what is needed, so a shortfall found
    // without it still stands, while "covered" cannot be said.
    let missing: Vec<&str> = [
        (f.baseline.is_some(), "baseline pay"),
        (f.spending_known, "usual spending"),
        (f.tax_known, "a tax forecast"),
        (f.terms_known, "debt payment terms"),
    ]
    .iter()
    .filter(|(known, _)| !known)
    .map(|(_, what)| *what)
    .collect();
    let gap = f.baseline.map(|b| b - requirement);
    let ready = gap
        .filter(|g| *g < 0 || missing.is_empty())
        .map(|g| (g, g >= 0 && f.below_floor.is_none() && year_holds));
    let at_least = if missing.is_empty() { "" } else { "at least " };
    let mut independence = vec![
        known_money("Baseline take-home", f.baseline),
        known_money("Spending", spending),
        known_money(
            "Required debt payments",
            f.terms_known.then_some(f.minimums),
        ),
        known_money(
            "Tax funding without supplemental",
            f.tax_known.then_some(f.tax_funding_alone),
        ),
        money("Saving needed for dated goals", goals),
        known_money(
            "Needed from baseline pay a month",
            missing
                .iter()
                .all(|m| *m == "baseline pay")
                .then_some(requirement),
        ),
        fact("Forecast checked to", f.forecast_until.clone()),
    ];
    if !missing.is_empty() {
        independence.push(fact("Not yet known", missing.join(", ")));
    }
    if let Some(o) = &f.outlook {
        independence.extend([
            fact(
                "Next 12 months without supplemental jobs",
                format!("{} of {} months covered", o.covered, o.months),
            ),
            money("Savings now", o.savings_now),
            money("Savings after 12 months", o.savings_end),
            money("Not covered by savings", o.shortfall),
            fact(
                "First month short",
                o.first_short.clone().unwrap_or_else(|| "none".into()),
            ),
        ]);
    }
    add(
        "independence",
        "Employment independence",
        match ready {
            None => "Unknown".into(),
            Some((_, true)) => "Baseline income covers it".into(),
            Some((gap, false)) if gap < 0 => format!("Short {at_least}{} a month", dollars(-gap)),
            Some(_) if !year_holds => {
                "Covered today, but not through the next 12 months".into()
            }
            Some(_) => "Income covers it, but the cash forecast dips below the floor".into(),
        },
        match ready {
            None => "unknown",
            Some((_, true)) => "ok",
            Some(_) => "watch",
        },
        "baseline take-home ≥ spending + required payments + tax funding + goal saving, without supplemental jobs, in each of the next 12 months, and the cautious forecast stays above the floor",
        independence,
    );
    out
}

struct Item {
    id: String,
    tier: u8,
    title: String,
    rationale: String,
    action: String,
    tradeoff: &'static str,
    impact: Option<i64>,
    basis: &'static str,
    data: Vec<Fact>,
    page: &'static str,
}

fn items(f: &Facts, settings: &GuidanceSettings) -> Vec<Item> {
    let mut out: Vec<Item> = Vec::new();
    let mut add = |item| out.push(item);

    for (company, share, value) in &f.concentrated {
        add(Item {
            id: format!("concentration-{company}"),
            tier: 2,
            title: format!("{company} is {}% of your investments", share / 100),
            rationale: "One company's troubles would move a large part of what you have invested."
                .into(),
            action: "Consider whether you intend to hold this much in one company.".into(),
            tradeoff: "Selling in a taxable account can create a tax bill.",
            impact: Some(*value),
            basis: "held in one company",
            data: vec![
                money("Value", *value),
                fact("Share", format!("{}%", share / 100)),
            ],
            page: "Net worth",
        });
    }

    if let Some(date) = &f.below_zero {
        add(Item {
            id: "cash-shortfall".into(),
            tier: 1,
            title: format!("Cash is forecast to run out on {date}"),
            rationale: "The cautious forecast, counting only confirmed income, goes below zero.".into(),
            action: "Move a due date, hold back planned spending or move money from savings before then.".into(),
            tradeoff: "Using savings slows goals; delaying a bill may cost a fee.",
            impact: Some(-f.lowest.min(0)),
            basis: "needed at the lowest point",
            data: vec![money("Lowest balance", f.lowest), fact("Forecast to", f.forecast_until.clone())],
            page: "Bills and cash flow",
        });
    } else if f.safe_to_spend < 0 {
        add(Item {
            id: "safe-to-spend".into(),
            tier: 1,
            title: "What is due and reserved is more than the cash on hand".into(),
            rationale:
                "Cash less obligations before the next pay, reserves and the floor is negative."
                    .into(),
            action: "Hold discretionary spending until the next pay.".into(),
            tradeoff: "Less to spend now.",
            impact: Some(-f.safe_to_spend),
            basis: "short before next pay",
            data: vec![
                money("Safe to spend", f.safe_to_spend),
                fact("Until", f.safe_until.clone()),
            ],
            page: "Bills and cash flow",
        });
    }
    // With income unknown, a shortfall would only restate the data gap.
    if f.shortfall > 0 && f.baseline.is_some() {
        add(Item {
            id: "monthly-shortfall".into(),
            tier: 1,
            title: "Income does not cover spending, required payments and tax".into(),
            rationale: format!("Binding: {}.", f.binding.join(", ")),
            action: "Lower spending targets, or change what is being funded; required payments come first.".into(),
            tradeoff: "Something planned has to wait.",
            impact: Some(f.shortfall),
            basis: "a month",
            data: vec![
                money("Baseline take-home", f.baseline.unwrap_or(0)),
                money("Spending", f.spending),
                money("Required payments", f.minimums),
                money("Tax funding", f.tax_funding),
            ],
            page: "Savings and debt",
        });
    }
    if !f.overdue.is_empty() {
        add(Item {
            id: "overdue".into(),
            tier: 1,
            title: format!("{} scheduled payment(s) look overdue", f.overdue.len()),
            rationale: "Their dates have passed and no matching ledger entry or mark was found."
                .into(),
            action: "Pay them, or mark them dealt with if already paid.".into(),
            tradeoff: "None beyond the payment itself.",
            impact: Some(f.overdue.iter().map(|o| o.1).sum()),
            basis: "outstanding",
            data: f.overdue.iter().map(|(l, a)| money(l, *a)).collect(),
            page: "Bills and cash flow",
        });
    }
    if let Some(balance) = f.tax_balance {
        let unfunded = balance - f.tax_reserve - f.tax_items_unpaid;
        if unfunded > 0 {
            add(Item {
                id: "tax-unfunded".into(),
                tier: 1,
                title: "The forecast tax bill is not fully set aside".into(),
                rationale: "The balance due exceeds the tax reserve and entered tax items.".into(),
                action: if f.tax_funding > 0 {
                    format!(
                        "Set aside about {} a month until filing, or raise withholding.",
                        dollars(f.tax_funding)
                    )
                } else {
                    "Add it to the tax reserve before filing, or raise withholding.".into()
                },
                tradeoff: "Less is free for savings and debt.",
                impact: Some(unfunded),
                basis: "not yet set aside",
                data: vec![
                    money("Balance due", balance),
                    money("Reserve", f.tax_reserve),
                    money("Tax items", f.tax_items_unpaid),
                ],
                page: "Tax forecast",
            });
        }
    }
    if let Some(short) = f.safe_harbor_shortfall.filter(|s| *s > 0) {
        add(Item {
            id: "safe-harbor".into(),
            tier: 1,
            title: "Payments so far will not meet the safe harbor".into(),
            rationale: "Below the safe harbor an underpayment addition may apply; the amount of the addition is not calculated.".into(),
            action: "Add federal withholding on the remaining paychecks.".into(),
            tradeoff: "Smaller take-home for the rest of the year.",
            impact: Some(short),
            basis: "more to pay in during the year",
            data: vec![money("Shortfall", short)],
            page: "Tax forecast",
        });
    }
    for (name, excess) in &f.limits_over {
        add(Item {
            id: format!("limit-{name}"),
            tier: 1,
            title: format!("{name} is projected over its limit"),
            rationale: "Contributions at the current elections pass the yearly limit.".into(),
            action: "Change the payroll election, or ask the plan to stop at the limit.".into(),
            tradeoff: "Higher take-home now; check that no employer match is lost.",
            impact: Some(*excess),
            basis: "over the limit this year",
            data: vec![money("Projected excess", *excess)],
            page: "Contribution limits",
        });
    }
    for missed in &f.missed_deadlines {
        add(Item {
            id: format!("deadline-{missed}"),
            tier: 1,
            title: "A promotional deadline will be missed".into(),
            rationale: missed.clone(),
            action: "Pay that balance ahead of others before the promotion ends.".into(),
            tradeoff: "Other debts are paid more slowly until then.",
            impact: None,
            basis: "interest charged back",
            data: vec![fact("Debt", missed.clone())],
            page: "Savings and debt",
        });
    }
    for (name, deficit) in &f.deficits {
        add(Item {
            id: format!("deficit-{name}"),
            tier: 1,
            title: format!("More is set aside in {name} than is there"),
            rationale: "Funds and reserves claim more than the account balance.".into(),
            action: "Reduce the amounts set aside, or add money to the account.".into(),
            tradeoff: "Some goal shows less progress.",
            impact: Some(*deficit),
            basis: "missing",
            data: vec![money("Shortfall", *deficit)],
            page: "Savings and debt",
        });
    }

    let need = essential(f) * settings.months();
    if need > f.liquid {
        add(Item {
            id: "buffer".into(),
            tier: 2,
            title: format!(
                "Less than {} months of outflow is liquid",
                settings.months()
            ),
            rationale: "A buffer covers a gap in pay or an unexpected cost without borrowing."
                .into(),
            action: "Put spare money into an emergency fund first.".into(),
            tradeoff: "Debt is repaid more slowly while the fund builds.",
            impact: Some(need - f.liquid),
            basis: "to reach the buffer",
            data: vec![money("Liquid money", f.liquid), money("Wanted", need)],
            page: "Savings and debt",
        });
    }
    for goal in f.goals.iter().filter(|g| !g.on_course) {
        add(Item {
            id: format!("goal-{}", goal.name),
            tier: 2,
            title: format!("{} is not on course", goal.name),
            rationale: "At the planned pace it misses its date or is never reached.".into(),
            action: "Raise its priority or the share going to savings, or move the date.".into(),
            tradeoff: "Other goals or debts get less.",
            impact: goal.required_per_month,
            basis: "a month needed",
            data: vec![
                money("Set aside", goal.allocated),
                money("Target", goal.target),
            ],
            page: "Savings and debt",
        });
    }
    for (name, missed) in f.missed_match.iter().filter(|m| m.1 > 0) {
        add(Item {
            id: format!("match-{name}"),
            tier: 2,
            title: format!("Employer match from {name} is being left unclaimed"),
            rationale: "The election does not reach the match, or stops before it is all paid."
                .into(),
            action: "Adjust the deferral so the full match is received.".into(),
            tradeoff: "Smaller take-home.",
            impact: Some(*missed),
            basis: "a year",
            data: vec![money("Match expected to be missed", *missed)],
            page: "Contribution limits",
        });
    }
    for name in &f.limits_near {
        add(Item {
            id: format!("near-{name}"),
            tier: 2,
            title: format!("{name} is close to its limit"),
            rationale: "A raise or bonus could push it over.".into(),
            action: "Check the election after any change in pay.".into(),
            tradeoff: "None.",
            impact: None,
            basis: "no excess yet",
            data: vec![fact("Limit", name.clone())],
            page: "Contribution limits",
        });
    }
    for gap in &f.data_gaps {
        add(Item {
            id: format!("data-{gap}"),
            tier: 2,
            title: gap.clone(),
            rationale: "Figures that depend on it are missing or understated.".into(),
            action: "Enter the missing information.".into(),
            tradeoff: "None.",
            impact: None,
            basis: "unknown",
            data: vec![fact("Missing", gap.clone())],
            page: gap_page(gap),
        });
    }

    if let Some((_, chosen)) = f.strategy_interest.first() {
        if let Some((name, best)) = f.strategy_interest.iter().min_by_key(|s| s.1) {
            if best < chosen {
                add(Item {
                    id: "strategy".into(),
                    tier: 3,
                    title: format!("{name} would cost less interest than the chosen strategy"),
                    rationale: "Same money, applied in a different order.".into(),
                    action: "Compare the two on Savings and debt.".into(),
                    tradeoff: "Another order may clear a small debt, and free its payment, sooner.",
                    impact: Some(chosen - best),
                    basis: "less interest in total",
                    data: vec![money("Chosen", *chosen), money(name, *best)],
                    page: "Savings and debt",
                });
            }
        }
    }
    for (title, monthly, how) in f.opportunities.iter().filter(|o| o.1 > 0) {
        add(Item {
            id: format!("spend-{title}"),
            tier: 3,
            title: title.clone(),
            rationale: how.clone(),
            action: "Open it to see the payments behind this figure.".into(),
            tradeoff: "Less of something currently bought.",
            impact: Some(monthly * 12),
            basis: "a year",
            data: vec![money("A month", *monthly)],
            page: "Insights",
        });
    }
    if settings.mode == Mode::Optimization && f.surplus > 0 {
        add(Item {
            id: "allocation".into(),
            tier: 3,
            title: format!("{} a month is unallocated spare money", dollars(f.surplus)),
            rationale: "The split between savings and debt changes the payoff date and interest."
                .into(),
            action: "Run scenarios with other savings shares and compare them.".into(),
            tradeoff: "More to debt means a smaller cushion for a while.",
            impact: Some(f.surplus * 12),
            basis: "a year to allocate",
            data: vec![money("Spare a month", f.surplus)],
            page: "Scenarios",
        });
    }
    out
}

/// Where a missing figure is entered.
pub fn gap_page(gap: &str) -> &'static str {
    let has = |word: &str| gap.contains(word);
    if has("bills") {
        "Bills and cash flow"
    } else if has("terms") {
        "Savings and debt"
    } else if has("asset") {
        "Net worth"
    } else if has("Tax") {
        "Tax forecast"
    } else if has("take-home") || has("spending") {
        "Budget"
    } else {
        "Dashboard"
    }
}

pub fn guidance(f: &Facts, settings: &GuidanceSettings) -> Guidance {
    let mut found = items(f, settings);
    found.sort_by(|a, b| {
        (a.tier, -a.impact.unwrap_or(0), &a.id).cmp(&(b.tier, -b.impact.unwrap_or(0), &b.id))
    });
    let advise = settings.mode != Mode::Informational;
    Guidance {
        hidden: Vec::new(),
        path: independence_path(f),
        dimensions: dimensions(f, settings),
        recommendations: found
            .into_iter()
            .map(|i| Recommendation {
                id: i.id,
                tier: i.tier,
                title: i.title,
                action: advise.then_some(i.action),
                tradeoff: advise.then(|| i.tradeoff.to_string()),
                rationale: i.rationale,
                impact: i.impact,
                impact_basis: i.basis,
                data: i.data,
                page: i.page,
            })
            .collect(),
    }
}

#[cfg(test)]
#[path = "guidance_tests.rs"]
mod tests;
