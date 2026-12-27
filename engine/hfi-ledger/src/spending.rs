//! Spending by category and recurring charges. Works on postings to income and
//! expense accounts only, so transfers and card payments never appear. Every
//! total carries the rows it is made of.

use hfi_calc::Date;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// One posting to a category.
#[derive(Clone, Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub txn_id: String,
    pub date: String,
    pub description: String,
    /// The money account on the other side, for display.
    pub account: String,
    #[serde(skip)]
    pub category_id: String,
    /// Positive is spending for an expense category, income for an income one.
    pub amount: i64,
}

#[derive(Clone, Debug, Default)]
pub struct Category {
    pub id: String,
    pub name: String,
    pub income: bool,
    /// "essential", "discretionary" or empty.
    pub necessity: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub category_id: String,
    pub name: String,
    pub necessity: String,
    pub total: i64,
    /// Average of the earlier months that have any records, up to three.
    pub typical: Option<i64>,
    pub rows: Vec<Entry>,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub month: String,
    /// How many of the three earlier months have records.
    pub history_months: usize,
    pub spending: Vec<Line>,
    pub spending_total: i64,
    pub income: Vec<Line>,
    pub income_total: i64,
    pub essential_total: i64,
    pub discretionary_total: i64,
    pub unclassified_total: i64,
}

/// `YYYY-MM` moved back `back` months.
pub fn month_before(month: &str, back: i64) -> Option<String> {
    let date = Date::parse(&format!("{month}-01"))?;
    let (year, m, _) = date.parts();
    let index = year * 12 + i64::from(m) - 1 - back;
    Some(format!(
        "{:04}-{:02}",
        index.div_euclid(12),
        index.rem_euclid(12) + 1
    ))
}

pub fn report(entries: &[Entry], categories: &[Category], month: &str) -> Option<Report> {
    let earlier: Vec<String> = (1..=3)
        .map(|n| month_before(month, n))
        .collect::<Option<_>>()?;
    let months: BTreeSet<&str> = entries.iter().filter_map(|e| e.date.get(..7)).collect();
    let history_months = earlier
        .iter()
        .filter(|m| months.contains(m.as_str()))
        .count();
    let mut out = Report {
        month: month.into(),
        history_months,
        ..Report::default()
    };

    for category in categories {
        let mine = entries.iter().filter(|e| e.category_id == category.id);
        let mut rows: Vec<Entry> = Vec::new();
        let mut before = 0;
        for e in mine {
            match e.date.get(..7) {
                Some(m) if m == month => rows.push(e.clone()),
                Some(m) if earlier.iter().any(|x| x == m) => before += e.amount,
                _ => {}
            }
        }
        if rows.is_empty() && before == 0 {
            continue;
        }
        rows.sort_by(|a, b| a.date.cmp(&b.date));
        let total = rows.iter().map(|r| r.amount).sum();
        let line = Line {
            category_id: category.id.clone(),
            name: category.name.clone(),
            necessity: category.necessity.clone(),
            total,
            typical: (history_months > 0).then(|| before / history_months as i64),
            rows,
        };
        if category.income {
            out.income_total += total;
            out.income.push(line);
        } else {
            out.spending_total += total;
            match category.necessity.as_str() {
                "essential" => out.essential_total += total,
                "discretionary" => out.discretionary_total += total,
                _ => out.unclassified_total += total,
            }
            out.spending.push(line);
        }
    }
    out.spending.sort_by_key(|l| std::cmp::Reverse(l.total));
    out.income.sort_by_key(|l| std::cmp::Reverse(l.total));
    Some(out)
}

/// The words that identify who was paid: letters only, numbers and codes dropped.
pub fn merchant_key(description: &str) -> String {
    let lower = description.to_lowercase();
    let words: Vec<&str> = lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty() && !w.chars().any(|c| c.is_ascii_digit()))
        .take(3)
        .collect();
    if words.is_empty() {
        lower.trim().to_string()
    } else {
        words.join(" ")
    }
}

/// Whether a remembered pattern applies to a description.
pub fn rule_matches(pattern: &str, description: &str) -> bool {
    let key = merchant_key(description);
    !pattern.is_empty() && (key == pattern || key.starts_with(&format!("{pattern} ")))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recurring {
    pub name: String,
    pub cadence: &'static str,
    /// The middle amount seen.
    pub typical: i64,
    pub low: i64,
    pub high: i64,
    pub yearly: i64,
    pub last_date: String,
    pub next_date: String,
    pub rows: Vec<Entry>,
}

/// name, shortest and longest gap in days, payments a year, fewest sightings.
const CADENCES: [(&str, i64, i64, i64, usize); 5] = [
    ("Weekly", 6, 8, 52, 4),
    ("Every two weeks", 12, 16, 26, 3),
    ("Monthly", 26, 35, 12, 3),
    ("Quarterly", 84, 98, 4, 3),
    ("Yearly", 350, 380, 1, 2),
];

/// Charges from one payee at a steady interval. `entries` are expense postings;
/// the parts of one transaction are added together. A series that stopped more
/// than two intervals before `today` is not listed.
pub fn recurring(entries: &[Entry], today: Date) -> Vec<Recurring> {
    let mut by_txn: HashMap<&str, Entry> = HashMap::new();
    for e in entries {
        by_txn
            .entry(&e.txn_id)
            .and_modify(|sum| sum.amount += e.amount)
            .or_insert_with(|| e.clone());
    }
    let mut groups: BTreeMap<String, Vec<(Date, Entry)>> = BTreeMap::new();
    for e in by_txn.into_values().filter(|e| e.amount > 0) {
        if let Some(date) = Date::parse(&e.date) {
            groups
                .entry(merchant_key(&e.description))
                .or_default()
                .push((date, e));
        }
    }

    let mut out = Vec::new();
    for (name, mut list) in groups {
        list.sort_by(|a, b| (a.0, &a.1.txn_id).cmp(&(b.0, &b.1.txn_id)));
        let gaps: Vec<i64> = list.windows(2).map(|w| w[1].0 .0 - w[0].0 .0).collect();
        let Some(&(cadence, low, high, per_year, _)) =
            CADENCES.iter().find(|(_, low, high, _, least)| {
                list.len() >= *least && gaps.iter().all(|g| (*low..=*high).contains(g))
            })
        else {
            continue;
        };
        let mut amounts: Vec<i64> = list.iter().map(|(_, e)| e.amount).collect();
        amounts.sort_unstable();
        let typical = amounts[amounts.len() / 2];
        // Bills drift a little; widely different amounts are ordinary shopping.
        if amounts.iter().any(|a| (a - typical).abs() * 5 > typical) {
            continue;
        }
        let last = list[list.len() - 1].0;
        let step = (low + high) / 2;
        if today.0 - last.0 > step * 2 {
            continue;
        }
        out.push(Recurring {
            name,
            cadence,
            typical,
            low: amounts[0],
            high: amounts[amounts.len() - 1],
            yearly: typical * per_year,
            last_date: last.text(),
            next_date: Date(last.0 + step).text(),
            rows: list.into_iter().map(|(_, e)| e).collect(),
        });
    }
    out.sort_by_key(|r| std::cmp::Reverse(r.yearly));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: &str, date: &str, description: &str, category: &str, amount: i64) -> Entry {
        Entry {
            txn_id: id.into(),
            date: date.into(),
            description: description.into(),
            category_id: category.into(),
            amount,
            ..Entry::default()
        }
    }

    fn category(id: &str, income: bool, necessity: &str) -> Category {
        Category {
            id: id.into(),
            name: id.into(),
            income,
            necessity: necessity.into(),
        }
    }

    /// AT-03c: every total equals the sum of the rows shown for it.
    #[test]
    fn totals_match_their_rows() {
        let entries = [
            entry("1", "2027-01-05", "a", "food", 1_000),
            entry("2", "2027-02-05", "a", "food", 2_000),
            entry("3", "2027-04-02", "a", "food", 5_000),
            entry("4", "2027-04-09", "refund", "food", -500),
            entry("5", "2027-04-10", "b", "fun", 700),
            entry("6", "2027-04-11", "pay", "salary", 9_000),
            entry("7", "2027-05-01", "later", "food", 1),
        ];
        let categories = [
            category("food", false, "essential"),
            category("fun", false, "discretionary"),
            category("salary", true, ""),
            category("unused", false, ""),
        ];
        let r = report(&entries, &categories, "2027-04").expect("month");
        for line in r.spending.iter().chain(&r.income) {
            assert_eq!(line.total, line.rows.iter().map(|e| e.amount).sum::<i64>());
        }
        assert_eq!((r.spending_total, r.income_total), (5_200, 9_000));
        assert_eq!(
            (
                r.essential_total,
                r.discretionary_total,
                r.unclassified_total
            ),
            (4_500, 700, 0)
        );
        // January and February have records, March none.
        assert_eq!(r.history_months, 2);
        assert_eq!(r.spending[0].typical, Some(1_500));
        assert_eq!(month_before("2027-02", 3).as_deref(), Some("2026-11"));
        assert!(report(&entries, &categories, "2027-13").is_none());
    }

    #[test]
    fn merchants_and_rules() {
        assert_eq!(
            merchant_key("SYNTHETIC GROCER #1234 01/05"),
            "synthetic grocer"
        );
        assert_eq!(merchant_key("12345"), "12345");
        assert!(rule_matches(
            "synthetic grocer",
            "Synthetic Grocer Downtown 99"
        ));
        assert!(!rule_matches("synthetic grocer", "Synthetic Grocery"));
        assert!(!rule_matches("", "anything"));
    }

    #[test]
    fn recurring_needs_a_steady_interval_and_amount() {
        let mut entries = vec![
            entry("1", "2027-01-15", "Streaming 001", "x", 1_500),
            entry("2", "2027-02-15", "Streaming 002", "x", 1_500),
            entry("3", "2027-03-15", "Streaming 003", "x", 1_650),
            // Regular visits with very different amounts.
            entry("4", "2027-01-01", "Grocer", "x", 2_000),
            entry("5", "2027-01-08", "Grocer", "x", 9_000),
            entry("6", "2027-01-15", "Grocer", "x", 4_000),
            entry("7", "2027-01-22", "Grocer", "x", 8_000),
            // A split bill: two parts of one payment each time.
            entry("8", "2027-01-03", "Insurer", "x", 300),
            entry("8", "2027-01-03", "Insurer", "y", 700),
            entry("9", "2027-02-03", "Insurer", "x", 1_000),
            entry("10", "2027-03-03", "Insurer", "x", 1_000),
        ];
        let today = Date::parse("2027-03-20").expect("date");
        let found = recurring(&entries, today);
        assert_eq!(
            found.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(),
            ["streaming", "insurer"]
        );
        assert_eq!(
            (found[0].typical, found[0].yearly, found[0].cadence),
            (1_500, 18_000, "Monthly")
        );
        assert_eq!(found[0].next_date, "2027-04-14");
        assert_eq!(found[1].typical, 1_000);
        // Two months with nothing: treated as stopped.
        entries.truncate(3);
        assert!(recurring(&entries, Date::parse("2027-06-01").expect("date")).is_empty());
    }
}
