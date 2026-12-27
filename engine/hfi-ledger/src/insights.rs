//! Longer-range spending analysis: anomalies, seasons, creep, merchants, price
//! increases and reduction opportunities. Every rule is a plain threshold,
//! states how much history it had, and carries the transactions behind it.
//! Nothing is claimed when the history is too short.

use crate::spending::{merchant_key, month_before, Category, Entry};
use hfi_calc::{dollars, Date};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashSet};

/// Seasons need each calendar month to have been seen at least once.
const SEASON_MONTHS: usize = 12;
/// Fewer earlier purchases than this says nothing about what is usual.
const ANOMALY_PURCHASES: usize = 8;
const ANOMALY_MONTHS: usize = 6;
/// Smallest excess worth reporting.
const ANOMALY_FLOOR: i64 = 5_000;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Anomaly {
    /// "purchase" or "month".
    pub kind: &'static str,
    pub title: String,
    pub amount: i64,
    pub usual: i64,
    pub why: String,
    pub rows: Vec<Entry>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Peak {
    pub category: String,
    /// 1 to 12.
    pub month: u32,
    pub typical: i64,
    pub other_months: i64,
    pub years_seen: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Forecast {
    pub month: String,
    pub expected: i64,
    /// Lowest and highest seen for the same calendar month; equal with one year.
    pub low: i64,
    pub high: i64,
    pub years_seen: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Creep {
    pub category: String,
    pub before: i64,
    pub now: i64,
    pub change_bp: i64,
    pub compared: String,
    pub confidence: &'static str,
    pub rows: Vec<Entry>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Merchant {
    pub name: String,
    pub purchases: usize,
    pub total: i64,
    pub average: i64,
    /// Purchases a month, times one hundred.
    pub per_month_hundredths: i64,
    /// The same figures for the period before, when it is fully recorded.
    pub previous_purchases: Option<usize>,
    pub previous_total: Option<i64>,
    pub rows: Vec<Entry>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Increase {
    pub name: String,
    pub old: i64,
    pub new: i64,
    pub since: String,
    pub per_year: i64,
    pub extra_per_year: i64,
    pub rows: Vec<Entry>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opportunity {
    pub title: String,
    pub monthly: i64,
    pub annual: i64,
    /// The arithmetic in words.
    pub how: String,
    pub confidence: &'static str,
    pub rows: Vec<Entry>,
    /// The payee to ask about. Until answered it counts toward no saving.
    pub ask: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    pub month: String,
    pub spent: i64,
    /// Share of the baseline take-home recorded for that month, in basis points.
    pub of_baseline_bp: Option<i64>,
    /// Spending in budgeted categories less the targets of that month.
    pub over_targets: Option<i64>,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Insights {
    /// Whole months with records before this one.
    pub months: usize,
    pub first_month: String,
    pub history_note: String,
    pub anomalies: Vec<Anomaly>,
    pub peaks: Vec<Peak>,
    pub forecast: Vec<Forecast>,
    pub season_note: String,
    pub creep: Vec<Creep>,
    pub creep_note: String,
    pub merchants: Vec<Merchant>,
    pub increases: Vec<Increase>,
    pub opportunities: Vec<Opportunity>,
    pub savings_monthly: i64,
    pub savings_annual: i64,
    pub comparisons: Vec<Comparison>,
    pub notes: Vec<String>,
}

/// Targets and baseline take-home in force in one month.
#[derive(Clone, Debug, Default)]
pub struct Past {
    pub targets: BTreeMap<String, i64>,
    pub baseline: Option<i64>,
}

pub struct Inputs<'a> {
    /// Postings to spending categories only.
    pub entries: &'a [Entry],
    pub categories: &'a [Category],
    /// This month's targets by category id.
    pub targets: &'a BTreeMap<String, i64>,
    /// What was in force in each earlier month.
    pub past: &'a BTreeMap<String, Past>,
    pub today: Date,
}

fn median(values: &[i64]) -> i64 {
    let mut v = values.to_vec();
    v.sort_unstable();
    match v.len() {
        0 => 0,
        n if n % 2 == 1 => v[n / 2],
        n => (v[n / 2 - 1] + v[n / 2]) / 2,
    }
}

/// Above this, a value is unlike the others: twice the middle one, or further
/// from it than five typical deviations, whichever is higher.
fn threshold(values: &[i64]) -> (i64, i64) {
    let middle = median(values);
    let spread: Vec<i64> = values.iter().map(|v| (v - middle).abs()).collect();
    (middle, (middle * 2).max(middle + 5 * median(&spread)))
}

fn mean(values: &[i64]) -> i64 {
    if values.is_empty() {
        0
    } else {
        values.iter().sum::<i64>() / values.len() as i64
    }
}

fn calendar_month(month: &str) -> u32 {
    month.get(5..7).and_then(|m| m.parse().ok()).unwrap_or(0)
}

fn month_of(e: &Entry) -> &str {
    e.date.get(..7).unwrap_or("")
}

struct History<'a> {
    entries: &'a [Entry],
    current: String,
    /// Recorded whole months, oldest first.
    months: Vec<String>,
}

impl History<'_> {
    /// Total for a category in a month; `None` if the month has no records.
    fn total(&self, category: &str, month: &str) -> i64 {
        self.entries
            .iter()
            .filter(|e| e.category_id == category && month_of(e) == month)
            .map(|e| e.amount)
            .sum()
    }

    fn rows(&self, category: &str, months: &[String]) -> Vec<Entry> {
        self.entries
            .iter()
            .filter(|e| e.category_id == category && months.iter().any(|m| m == month_of(e)))
            .cloned()
            .collect()
    }

    fn last(&self, n: usize) -> &[String] {
        &self.months[self.months.len().saturating_sub(n)..]
    }
}

pub fn analyze(input: &Inputs) -> Insights {
    let current = input.today.text()[..7].to_string();
    let recorded: BTreeSet<String> = input
        .entries
        .iter()
        .map(|e| month_of(e).to_string())
        .filter(|m| !m.is_empty() && *m < current)
        .collect();
    let history = History {
        entries: input.entries,
        current,
        months: recorded.into_iter().collect(),
    };
    let count = history.months.len();
    let mut out = Insights {
        months: count,
        first_month: history.months.first().cloned().unwrap_or_default(),
        history_note: match count {
            0..=2 => format!("{count} whole month(s) recorded: too little to say what is usual."),
            3..=11 => {
                format!("{count} months recorded: no seasons yet, and findings are low confidence.")
            }
            12..=23 => format!(
                "{count} months recorded: each season has been seen once, so treat it with caution."
            ),
            _ => format!("{count} months recorded."),
        },
        ..Insights::default()
    };
    if let (Some(first), Some(last)) = (history.months.first(), history.months.last()) {
        let span = (1..=1200)
            .take_while(|n| month_before(last, n - 1).is_some_and(|m| m >= *first))
            .count();
        if span > count {
            out.notes.push(format!(
                "{} month(s) inside the history have no records and are left out, not counted as zero.",
                span - count
            ));
        }
    }

    out.anomalies = anomalies(input, &history);
    seasons(input, &history, &mut out);
    creep(input, &history, &mut out);
    out.merchants = merchants(&history);
    out.increases = increases(input.entries, input.today);
    out.opportunities = opportunities(input, &history, &out.increases);
    out.total_savings();
    out.comparisons = comparisons(input, &history);
    out.notes.push(
        "Each month is compared with the pay and targets recorded for it; a dash means none were."
            .into(),
    );
    out
}

fn anomalies(input: &Inputs, history: &History) -> Vec<Anomaly> {
    // The current month and the six before it.
    let mut recent: Vec<String> = history.last(6).to_vec();
    recent.push(history.current.clone());
    let mut out = Vec::new();
    let mut flagged: HashSet<(String, String)> = HashSet::new();

    for category in input.categories.iter().filter(|c| !c.income) {
        let mine: Vec<&Entry> = input
            .entries
            .iter()
            .filter(|e| e.category_id == category.id && e.amount > 0)
            .collect();
        for e in mine
            .iter()
            .filter(|e| e.amount >= ANOMALY_FLOOR && recent.iter().any(|m| m == month_of(e)))
        {
            let from = month_before(month_of(e), 12).unwrap_or_default();
            let earlier: Vec<i64> = mine
                .iter()
                .filter(|o| o.date < e.date && month_of(o) >= from.as_str())
                .map(|o| o.amount)
                .collect();
            if earlier.len() < ANOMALY_PURCHASES {
                continue;
            }
            let (usual, limit) = threshold(&earlier);
            // Most purchases are ordinary; skip the history scans for them.
            if e.amount <= limit || e.amount - usual < ANOMALY_FLOOR {
                continue;
            }
            // Something as large at this time of year before is a season.
            let seasonal = mine.iter().any(|o| {
                o.date < e.date
                    && month_of(o) != month_of(e)
                    && calendar_month(month_of(o)) == calendar_month(month_of(e))
                    && o.amount * 10 >= e.amount * 7
            });
            // The same payee charging a similar amount before is not news.
            let repeat = mine.iter().any(|o| {
                o.date < e.date
                    && merchant_key(&o.description) == merchant_key(&e.description)
                    && o.amount * 10 >= e.amount * 8
            });
            if !seasonal && !repeat {
                flagged.insert((e.txn_id.clone(), category.id.clone()));
                out.push(Anomaly {
                    kind: "purchase",
                    title: format!("{} on {}", e.description, e.date),
                    amount: e.amount,
                    usual,
                    why: format!(
                        "Above {}, the limit for {} from {} earlier purchases (middle one {}).",
                        dollars(limit),
                        category.name,
                        earlier.len(),
                        dollars(usual)
                    ),
                    rows: vec![(*e).clone()],
                });
            }
        }
        for month in &recent {
            let before: Vec<&String> = history.months.iter().filter(|m| *m < month).collect();
            let before = &before[before.len().saturating_sub(12)..];
            if before.len() < ANOMALY_MONTHS {
                continue;
            }
            let totals: Vec<i64> = before
                .iter()
                .map(|m| history.total(&category.id, m))
                .collect();
            let (usual, limit) = threshold(&totals);
            // Purchases already reported do not count a second time.
            let total: i64 = input
                .entries
                .iter()
                .filter(|e| e.category_id == category.id && month_of(e) == month)
                .filter(|e| !flagged.contains(&(e.txn_id.clone(), category.id.clone())))
                .map(|e| e.amount)
                .sum();
            let seasonal = history.months.iter().any(|m| {
                m < month
                    && calendar_month(m) == calendar_month(month)
                    && history.total(&category.id, m) * 10 >= total * 7
            });
            if total > limit && total - usual >= 2 * ANOMALY_FLOOR && !seasonal {
                out.push(Anomaly {
                    kind: "month",
                    title: format!("{} in {month}", category.name),
                    amount: total,
                    usual,
                    why: if usual == 0 {
                        format!(
                            "In most of the {} months before, nothing was spent here.",
                            before.len()
                        )
                    } else {
                        format!(
                            "Above {}, the limit from the {} months before (middle one {}).",
                            dollars(limit),
                            before.len(),
                            dollars(usual)
                        )
                    },
                    rows: history.rows(&category.id, std::slice::from_ref(month)),
                });
            }
        }
    }
    out.sort_by_key(|a| std::cmp::Reverse(a.amount - a.usual));
    out
}

fn seasons(input: &Inputs, history: &History, out: &mut Insights) {
    if history.months.len() < SEASON_MONTHS {
        out.season_note = format!(
            "Seasons and forecasts need {SEASON_MONTHS} months; {} recorded.",
            history.months.len()
        );
        return;
    }
    let spending: Vec<&Category> = input.categories.iter().filter(|c| !c.income).collect();
    for category in &spending {
        let totals: Vec<(&String, i64)> = history
            .months
            .iter()
            .map(|m| (m, history.total(&category.id, m)))
            .collect();
        for month in 1..=12 {
            let (same, other): (Vec<_>, Vec<_>) =
                totals.iter().partition(|(m, _)| calendar_month(m) == month);
            if same.is_empty() {
                continue;
            }
            let same: Vec<i64> = same.iter().map(|(_, v)| *v).collect();
            let other: Vec<i64> = other.iter().map(|(_, v)| *v).collect();
            let rest = median(&other);
            // Every year seen must show it, or it was a one-off.
            if same
                .iter()
                .all(|v| *v * 4 >= rest * 5 && v - rest >= ANOMALY_FLOOR)
            {
                out.peaks.push(Peak {
                    category: category.name.clone(),
                    month,
                    typical: mean(&same),
                    other_months: rest,
                    years_seen: same.len(),
                });
            }
        }
    }
    out.peaks
        .sort_by_key(|p| std::cmp::Reverse(p.typical - p.other_months));

    for ahead in 0..12 {
        let month = month_before(&history.current, -ahead).unwrap_or_default();
        let seen: Vec<i64> = history
            .months
            .iter()
            .filter(|m| calendar_month(m) == calendar_month(&month))
            .map(|m| {
                spending
                    .iter()
                    .map(|c| history.total(&c.id, m))
                    .sum::<i64>()
            })
            .collect();
        if let (Some(low), Some(high)) = (seen.iter().min(), seen.iter().max()) {
            // Recent years count: the latest is weighted as much as all before.
            let latest = seen[seen.len() - 1];
            let expected = if seen.len() > 1 {
                (mean(&seen[..seen.len() - 1]) + latest) / 2
            } else {
                latest
            };
            out.forecast.push(Forecast {
                month,
                expected,
                low: *low,
                high: *high,
                years_seen: seen.len(),
            });
        }
    }
    out.season_note = if history.months.len() < 24 {
        "Low confidence: each calendar month has been seen only once, so there is no range."
    } else {
        "A forecast repeats what the same month cost before. It does not know about changes of plan."
    }
    .into();
}

fn creep(input: &Inputs, history: &History, out: &mut Insights) {
    let count = history.months.len();
    let (now, before, compared, confidence) = if count >= 24 {
        let now = history.last(12).to_vec();
        let before = history.months[count - 24..count - 12].to_vec();
        (now, before, "last 12 months with the 12 before", "moderate")
    } else if count >= 15 {
        // The same season a year apart, so a season does not look like creep.
        let now = history.last(3).to_vec();
        let before = history.months[count - 15..count - 12].to_vec();
        (
            now,
            before,
            "last 3 months with the same 3 a year earlier",
            "low",
        )
    } else {
        out.creep_note =
            format!("Lifestyle creep needs 15 months, to compare like seasons; {count} recorded.");
        return;
    };
    for category in input
        .categories
        .iter()
        .filter(|c| !c.income && c.necessity != "essential")
    {
        let average = |months: &[String]| {
            mean(
                &months
                    .iter()
                    .map(|m| history.total(&category.id, m))
                    .collect::<Vec<_>>(),
            )
        };
        let (was, is) = (average(&before), average(&now));
        if was > 0 && is * 100 >= was * 115 && is - was >= ANOMALY_FLOOR / 2 {
            out.creep.push(Creep {
                category: category.name.clone(),
                before: was,
                now: is,
                change_bp: (is - was) * 10_000 / was,
                compared: compared.into(),
                confidence,
                rows: history.rows(&category.id, &now),
            });
        }
    }
    out.creep
        .sort_by_key(|c| std::cmp::Reverse(c.now - c.before));
    out.creep_note = format!(
        "Compares the {compared}; a rise of 15% or more in non-essential categories is listed."
    );
}

/// One row per transaction and payee, its categories added together.
fn purchases<'a>(entries: impl Iterator<Item = &'a Entry>) -> BTreeMap<String, Vec<Entry>> {
    let mut by_txn: BTreeMap<&str, Entry> = BTreeMap::new();
    for e in entries {
        by_txn
            .entry(&e.txn_id)
            .and_modify(|sum| sum.amount += e.amount)
            .or_insert_with(|| e.clone());
    }
    let mut out: BTreeMap<String, Vec<Entry>> = BTreeMap::new();
    for e in by_txn.into_values().filter(|e| e.amount > 0) {
        out.entry(merchant_key(&e.description)).or_default().push(e);
    }
    for list in out.values_mut() {
        list.sort_by(|a, b| a.date.cmp(&b.date));
    }
    out
}

fn merchants(history: &History) -> Vec<Merchant> {
    let window = history.last(12);
    if window.is_empty() {
        return Vec::new();
    }
    let in_months = |months: &[String]| {
        purchases(
            history
                .entries
                .iter()
                .filter(|e| months.iter().any(|m| m == month_of(e))),
        )
    };
    let earlier = (history.months.len() >= 24)
        .then(|| in_months(&history.months[history.months.len() - 24..history.months.len() - 12]));
    let mut out: Vec<Merchant> = in_months(window)
        .into_iter()
        .map(|(name, rows)| {
            let total: i64 = rows.iter().map(|r| r.amount).sum();
            let previous = earlier
                .as_ref()
                .map(|e| e.get(&name).cloned().unwrap_or_default());
            Merchant {
                purchases: rows.len(),
                total,
                average: total / rows.len() as i64,
                per_month_hundredths: rows.len() as i64 * 100 / window.len() as i64,
                previous_purchases: previous.as_ref().map(Vec::len),
                previous_total: previous.map(|p| p.iter().map(|r| r.amount).sum()),
                name,
                rows,
            }
        })
        .collect();
    out.sort_by_key(|m| std::cmp::Reverse(m.total));
    out.truncate(15);
    out
}

/// Payments a year if the dates are steadily spaced.
fn steady(rows: &[Entry]) -> Option<i64> {
    let dates: Vec<Date> = rows.iter().filter_map(|r| Date::parse(&r.date)).collect();
    let gaps: Vec<i64> = dates.windows(2).map(|w| w[1].0 - w[0].0).collect();
    [
        (6, 8, 52, 6),
        (12, 16, 26, 4),
        (26, 35, 12, 4),
        (84, 98, 4, 3),
        (350, 380, 1, 2),
    ]
    .iter()
    .find(|(low, high, _, least)| {
        rows.len() >= *least && gaps.iter().all(|g| (*low..=*high).contains(g))
    })
    .map(|(_, _, per_year, _)| *per_year)
}

/// A subscription charges the same each time. Shopping at one place on a
/// regular rhythm, for differing amounts, is not something to cancel. Looks at
/// the last three charges and allows 2%, for exchange rates and small taxes.
fn same_charge(rows: &[Entry]) -> bool {
    let Some(last) = rows.last() else {
        return false;
    };
    rows.iter()
        .rev()
        .take(3)
        .all(|r| (r.amount - last.amount).abs() * 50 <= last.amount)
}

/// Steady charges whose price went up and stayed up. Charges that vary every
/// time, such as metered bills, are not prices and are left alone.
fn increases(entries: &[Entry], today: Date) -> Vec<Increase> {
    let mut out = Vec::new();
    for (name, rows) in purchases(entries.iter()) {
        let Some(per_year) = steady(&rows) else {
            continue;
        };
        let last = &rows[rows.len() - 1];
        let stale = Date::parse(&last.date).is_none_or(|d| today.0 - d.0 > 2 * 365 / per_year);
        let unchanged = rows
            .windows(2)
            .filter(|w| w[0].amount == w[1].amount)
            .count();
        if stale || unchanged * 10 < (rows.len() - 1) * 6 {
            continue;
        }
        let new = last.amount;
        let Some(at) = rows.iter().rposition(|r| r.amount != new) else {
            continue;
        };
        let old = rows[at].amount;
        let since = rows[at + 1].date.clone();
        // Only changes within about a year are news.
        let fresh = Date::parse(&since).is_some_and(|d| today.0 - d.0 <= 400);
        // A monthly or faster price must be seen twice, or it is one odd bill.
        let held = per_year < 12 || rows.len() > at + 2;
        if new > old && fresh && held {
            out.push(Increase {
                name,
                old,
                new,
                since,
                per_year,
                extra_per_year: (new - old) * per_year,
                rows,
            });
        }
    }
    out.sort_by_key(|i| std::cmp::Reverse(i.extra_per_year));
    out
}

/// Ideas in order of how concrete they are. Each purchase can support one idea
/// only, so the savings never count the same money twice.
const ASK: &str = "Still using it: ";

impl Insights {
    /// Adds up the savings that need no answer first.
    pub fn total_savings(&mut self) {
        let known = || self.opportunities.iter().filter(|o| o.ask.is_none());
        let (monthly, annual) = (
            known().map(|o| o.monthly).sum(),
            known().map(|o| o.annual).sum(),
        );
        self.savings_monthly = monthly;
        self.savings_annual = annual;
    }

    /// Applies the household's answers: true keeps a charge, false ends it.
    pub fn answer(&mut self, answers: &std::collections::BTreeMap<String, bool>) {
        self.opportunities
            .retain(|o| o.ask.as_ref().is_none_or(|n| answers.get(n) != Some(&true)));
        for o in &mut self.opportunities {
            if o.ask
                .as_ref()
                .is_some_and(|n| answers.get(n) == Some(&false))
            {
                o.title = format!("Cancel: {}", o.ask.take().unwrap_or_default());
            }
        }
        self.total_savings();
    }
}

fn opportunities(input: &Inputs, history: &History, increases: &[Increase]) -> Vec<Opportunity> {
    let count = history.months.len();
    if count < 3 {
        return Vec::new();
    }
    let confidence = if count < 12 { "low" } else { "moderate" };
    let window = history.last(3).to_vec();
    let discretionary: HashSet<&str> = input
        .categories
        .iter()
        .filter(|c| !c.income && c.necessity == "discretionary")
        .map(|c| c.id.as_str())
        .collect();
    // Payees already claimed by an earlier idea, and categories likewise.
    let mut claimed: HashSet<String> = HashSet::new();
    let mut out = Vec::new();
    let mut push = |title: String, monthly: i64, how: String, rows: Vec<Entry>| {
        let title_ask = title
            .strip_prefix(ASK)
            .and_then(|t| t.strip_suffix('?'))
            .map(str::to_string);
        if monthly >= 100 {
            out.push(Opportunity {
                title,
                monthly,
                annual: monthly * 12,
                how,
                confidence,
                rows,
                ask: title_ask,
            });
        }
    };

    for i in increases {
        claimed.insert(i.name.clone());
        push(
            format!("Ask for the old price, or switch: {}", i.name),
            i.extra_per_year / 12,
            format!(
                "({} - {}) x {} payments a year / 12",
                dollars(i.new),
                dollars(i.old),
                i.per_year
            ),
            i.rows.clone(),
        );
    }

    let extras = input
        .entries
        .iter()
        .filter(|e| discretionary.contains(e.category_id.as_str()));
    for (name, rows) in purchases(extras.clone()) {
        if claimed.contains(&name) {
            continue;
        }
        let Some(per_year) = steady(&rows) else {
            continue;
        };
        let last = &rows[rows.len() - 1];
        let stale =
            Date::parse(&last.date).is_none_or(|d| input.today.0 - d.0 > 2 * 365 / per_year);
        // Weekly habits are handled as frequency below.
        if stale || per_year > 12 || !same_charge(&rows) {
            continue;
        }
        claimed.insert(name.clone());
        push(
            format!("{ASK}{name}?"),
            last.amount * per_year / 12,
            format!("{} x {per_year} payments a year / 12", dollars(last.amount)),
            rows,
        );
    }

    // Frequent small purchases: one in four fewer.
    let recent = extras.filter(|e| window.iter().any(|m| m == month_of(e)));
    for (name, rows) in purchases(recent) {
        if claimed.contains(&name) || rows.len() < 4 * window.len() {
            continue;
        }
        claimed.insert(name.clone());
        let total: i64 = rows.iter().map(|r| r.amount).sum();
        push(
            format!("Go one time in four less often: {name}"),
            total / window.len() as i64 / 4,
            format!(
                "{} over {} months / {} / 4",
                dollars(total),
                window.len(),
                window.len()
            ),
            rows,
        );
    }

    // A category above its target, or above its own usual level.
    for category in input
        .categories
        .iter()
        .filter(|c| discretionary.contains(c.id.as_str()))
    {
        let rows: Vec<Entry> = history
            .rows(&category.id, &window)
            .into_iter()
            .filter(|e| !claimed.contains(&merchant_key(&e.description)))
            .collect();
        let average = rows.iter().map(|r| r.amount).sum::<i64>() / window.len() as i64;
        // What the unclaimed payees usually cost in the year before.
        let earlier: Vec<String> = history.months[..count - window.len()]
            .iter()
            .rev()
            .take(12)
            .cloned()
            .collect();
        let usual = (earlier.len() >= ANOMALY_MONTHS).then(|| {
            median(
                &earlier
                    .iter()
                    .map(|m| {
                        history
                            .rows(&category.id, std::slice::from_ref(m))
                            .iter()
                            .filter(|e| !claimed.contains(&merchant_key(&e.description)))
                            .map(|e| e.amount)
                            .sum()
                    })
                    .collect::<Vec<i64>>(),
            )
        });
        let target = input.targets.get(&category.id).copied();
        let (goal, name) = match (target, usual) {
            (Some(t), _) => (t, "target"),
            (None, Some(u)) => (u, "usual level"),
            (None, None) => continue,
        };
        if average > goal {
            push(
                format!("Bring {} back to its {name}", category.name),
                average - goal,
                format!(
                    "{} a month over the last {} months - {} {name} (payees listed above are left out)",
                    dollars(average),
                    window.len(),
                    dollars(goal)
                ),
                rows,
            );
        }
    }
    out.sort_by_key(|o| std::cmp::Reverse(o.annual));
    out
}

fn comparisons(input: &Inputs, history: &History) -> Vec<Comparison> {
    history
        .last(12)
        .iter()
        .map(|month| {
            let spending = input.categories.iter().filter(|c| !c.income);
            let spent: i64 = spending.map(|c| history.total(&c.id, month)).sum();
            let past = input.past.get(month);
            let over = past.filter(|p| !p.targets.is_empty()).map(|p| {
                p.targets
                    .iter()
                    .map(|(id, t)| history.total(id, month) - t)
                    .sum()
            });
            Comparison {
                month: month.clone(),
                spent,
                of_baseline_bp: past
                    .and_then(|p| p.baseline)
                    .filter(|b| *b > 0)
                    .map(|b| spent * 10_000 / b),
                over_targets: over,
            }
        })
        .collect()
}

#[cfg(test)]
#[path = "insights_tests.rs"]
mod tests;
