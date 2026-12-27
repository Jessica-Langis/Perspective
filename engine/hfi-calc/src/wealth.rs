//! Net worth, investments and asset values from records the owner keeps. Each
//! thing is counted once: a statement or valuation replaces the ledger balance
//! of its account, and an asset linked to an account replaces that account.
//! Debts come only from the ledger. No prices are fetched.

use crate::cashflow::add_months;
use crate::date::Date;
use crate::model::MAX_CENTS;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// A single company above this share of invested money is pointed out.
pub const CONCENTRATION_BP: i64 = 1_000;
/// A value older than this is marked as old.
const STALE_DAYS: i64 = 92;
const HISTORY_MONTHS: i64 = 60;
pub const HOLDING_CLASSES: [&str; 7] = [
    "usStock",
    "intlStock",
    "bond",
    "cash",
    "realEstate",
    "singleStock",
    "other",
];
pub const PROJECTION_YEARS: [i64; 4] = [1, 5, 10, 20];

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AssetClass {
    #[default]
    Property,
    Vehicle,
    Other,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Asset {
    pub id: String,
    pub name: String,
    pub class: AssetClass,
    /// The loan against it, shown as equity. The loan itself stays in the ledger.
    pub liability_id: String,
    /// A ledger account this takes the place of.
    pub account_id: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Holding {
    pub symbol: String,
    pub name: String,
    pub class: String,
    pub quantity: String,
    pub value: i64,
    pub cost: i64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Valuation {
    /// An investment account or an asset.
    pub target_id: String,
    pub date: String,
    pub value: i64,
    pub holdings: Vec<Holding>,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FlowKind {
    #[default]
    Contribution,
    Employer,
    Withdrawal,
    /// Dividends and interest kept in the account: part of the return.
    Income,
    /// Part of the return, as a cost.
    Fee,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Flow {
    pub id: String,
    pub account_id: String,
    pub date: String,
    /// Always zero or more; the kind gives the direction.
    pub amount: i64,
    pub kind: FlowKind,
}

/// Yearly rates the owner chooses. Zero means nothing is assumed.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Assumptions {
    pub brokerage_bp: i64,
    pub retirement_bp: i64,
    pub property_bp: i64,
    pub vehicle_loss_bp: i64,
    pub other_bp: i64,
    /// Moved from savings into brokerage each month.
    pub monthly_invest: i64,
}

impl Assumptions {
    pub fn validate(&self) -> Result<(), &'static str> {
        let rates = [
            self.brokerage_bp,
            self.retirement_bp,
            self.property_bp,
            self.vehicle_loss_bp,
            self.other_bp,
        ];
        if rates.iter().any(|r| !(0..=3_000).contains(r)) {
            return Err("Yearly rates must be 0% to 30%");
        }
        if !(0..=MAX_CENTS).contains(&self.monthly_invest) {
            return Err("The monthly investment is out of range");
        }
        Ok(())
    }
}

/// A ledger account: an asset or a debt.
#[derive(Clone, Debug, Default, serde::Deserialize)]
pub struct Ledger {
    pub id: String,
    pub name: String,
    pub liability: bool,
    pub subtype: String,
    /// (date, amount, is the opening balance)
    pub postings: Vec<(String, i64, bool)>,
}

#[derive(Default, serde::Deserialize)]
pub struct Records {
    pub accounts: Vec<Ledger>,
    pub assets: Vec<Asset>,
    pub valuations: Vec<Valuation>,
    pub flows: Vec<Flow>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub id: String,
    pub name: String,
    /// liquid, retirement, property or debt.
    pub group: &'static str,
    /// property, vehicle or other for assets; brokerage and so on for accounts.
    pub class: String,
    pub value: i64,
    pub as_of: Option<String>,
    pub from_statement: bool,
    pub stale: bool,
}

#[derive(Clone, Copy, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Totals {
    pub liquid: i64,
    pub retirement: i64,
    pub property: i64,
    pub debts: i64,
    pub net: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct History {
    pub date: String,
    #[serde(flatten)]
    pub totals: Totals,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Performance {
    pub account: String,
    pub from: String,
    pub to: String,
    pub start: i64,
    pub end: i64,
    pub contributed: i64,
    pub withdrawn: i64,
    pub income: i64,
    pub fees: i64,
    /// Change in value not explained by money put in or taken out.
    pub gain: i64,
    /// Modified Dietz return for the period, not per year.
    pub return_bp: Option<i64>,
    /// "recorded" flows, or "ledger" transfers when none were recorded.
    pub basis: &'static str,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Share {
    pub name: String,
    pub value: i64,
    pub share_bp: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Equity {
    pub name: String,
    pub value: i64,
    pub owed: i64,
    pub equity: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub lines: Vec<Line>,
    pub totals: Totals,
    pub history: Vec<History>,
    pub performance: Vec<Performance>,
    pub allocation: Vec<Share>,
    pub largest: Vec<Share>,
    /// Single companies over the concentration line.
    pub concentrated: Vec<Share>,
    pub equity: Vec<Equity>,
    pub notes: Vec<String>,
}

fn latest<'a>(records: &'a Records, id: &str, on: &str) -> Option<&'a Valuation> {
    records
        .valuations
        .iter()
        .filter(|v| v.target_id == id && v.date.as_str() <= on)
        .max_by(|a, b| a.date.cmp(&b.date))
}

fn balance(account: &Ledger, on: &str) -> i64 {
    account
        .postings
        .iter()
        .filter(|p| p.0.as_str() <= on)
        .map(|p| p.1)
        .sum()
}

fn invested(subtype: &str) -> bool {
    matches!(subtype, "investment" | "retirement")
}

fn lines(records: &Records, on: Date) -> Vec<Line> {
    let day = on.text();
    let old = Date(on.0 - STALE_DAYS).text();
    let mut out = Vec::new();
    let mut line = |id: &str, name: &str, group, class: &str, value, valued: Option<&Valuation>| {
        out.push(Line {
            id: id.into(),
            name: name.into(),
            group,
            class: class.into(),
            value,
            as_of: valued.map(|v| v.date.clone()),
            from_statement: valued.is_some(),
            stale: valued.is_some_and(|v| v.date < old),
        })
    };
    for a in &records.accounts {
        if a.liability {
            let owed = -balance(a, &day);
            if owed < 0 {
                let name = format!("{} (in credit)", a.name);
                line(&a.id, &name, "liquid", "cash", -owed, None);
            } else {
                line(&a.id, &a.name, "debt", &a.subtype, owed, None);
            }
            continue;
        }
        if records.assets.iter().any(|x| x.account_id == a.id) {
            continue;
        }
        let valued = latest(records, &a.id, &day);
        let value = valued.map_or_else(|| balance(a, &day), |v| v.value);
        let (group, class) = match a.subtype.as_str() {
            "retirement" => ("retirement", "retirement"),
            "investment" => ("liquid", "brokerage"),
            "checking" | "savings" | "cash" => ("liquid", "cash"),
            _ => ("property", "other"),
        };
        line(&a.id, &a.name, group, class, value, valued);
    }
    for asset in &records.assets {
        let valued = latest(records, &asset.id, &day);
        let value = valued.map_or_else(
            || {
                records
                    .accounts
                    .iter()
                    .find(|a| a.id == asset.account_id)
                    .map_or(0, |a| balance(a, &day))
            },
            |v| v.value,
        );
        let class = match asset.class {
            AssetClass::Property => "property",
            AssetClass::Vehicle => "vehicle",
            AssetClass::Other => "other",
        };
        line(&asset.id, &asset.name, "property", class, value, valued);
    }
    out
}

fn totals(lines: &[Line]) -> Totals {
    let sum = |group: &str| {
        lines
            .iter()
            .filter(|l| l.group == group)
            .map(|l| l.value)
            .sum::<i64>()
    };
    let mut t = Totals {
        liquid: sum("liquid"),
        retirement: sum("retirement"),
        property: sum("property"),
        debts: sum("debt"),
        net: 0,
    };
    t.net = t.liquid + t.retirement + t.property - t.debts;
    t
}

fn performance(records: &Records, account: &Ledger, today: &str) -> Option<Performance> {
    let mut values: Vec<&Valuation> = records
        .valuations
        .iter()
        .filter(|v| v.target_id == account.id && v.date.as_str() <= today)
        .collect();
    values.sort_by(|a, b| a.date.cmp(&b.date));
    let (first, last) = (*values.first()?, *values.last()?);
    let (from, to) = (Date::parse(&first.date)?, Date::parse(&last.date)?);
    if to <= from {
        return None;
    }
    let within = |date: &str| date > first.date.as_str() && date <= last.date.as_str();
    let recorded: Vec<&Flow> = records
        .flows
        .iter()
        .filter(|f| f.account_id == account.id && within(&f.date))
        .collect();
    let (mut contributed, mut withdrawn, mut income, mut fees) = (0, 0, 0, 0);
    // (date, money in less money out)
    let mut moved: Vec<(String, i64)> = Vec::new();
    let basis = if records.flows.iter().any(|f| f.account_id == account.id) {
        for f in recorded {
            match f.kind {
                FlowKind::Contribution | FlowKind::Employer => {
                    contributed += f.amount;
                    moved.push((f.date.clone(), f.amount));
                }
                FlowKind::Withdrawal => {
                    withdrawn += f.amount;
                    moved.push((f.date.clone(), -f.amount));
                }
                FlowKind::Income => income += f.amount,
                FlowKind::Fee => fees += f.amount,
            }
        }
        "recorded"
    } else {
        for (date, amount, opening) in &account.postings {
            if !opening && within(date) {
                if *amount > 0 {
                    contributed += amount;
                } else {
                    withdrawn -= amount;
                }
                moved.push((date.clone(), *amount));
            }
        }
        "ledger"
    };
    let net: i64 = moved.iter().map(|m| m.1).sum();
    let gain = last.value - first.value - net;
    let days = i128::from(to.0 - from.0);
    let weighted: i128 = moved
        .iter()
        .filter_map(|(date, amount)| {
            Date::parse(date).map(|d| i128::from(*amount) * i128::from(to.0 - d.0) / days)
        })
        .sum();
    let base = i128::from(first.value) + weighted;
    Some(Performance {
        account: account.name.clone(),
        from: first.date.clone(),
        to: last.date.clone(),
        start: first.value,
        end: last.value,
        contributed,
        withdrawn,
        income,
        fees,
        gain,
        return_bp: (base > 0).then(|| (i128::from(gain) * 10_000 / base) as i64),
        basis,
    })
}

fn shares(groups: BTreeMap<String, i64>, total: i64) -> Vec<Share> {
    let mut out: Vec<Share> = groups
        .into_iter()
        .map(|(name, value)| Share {
            name,
            value,
            share_bp: if total > 0 {
                (i128::from(value) * 10_000 / i128::from(total)) as i64
            } else {
                0
            },
        })
        .collect();
    out.sort_by(|a, b| b.value.cmp(&a.value).then_with(|| a.name.cmp(&b.name)));
    out
}

pub fn report(records: &Records, today: Date) -> Report {
    let day = today.text();
    let now = lines(records, today);
    let sum = totals(&now);

    let first = records
        .accounts
        .iter()
        .flat_map(|a| a.postings.iter().map(|p| p.0.as_str()))
        .chain(records.valuations.iter().map(|v| v.date.as_str()))
        .filter_map(Date::parse)
        .min();
    let (y, m, _) = today.parts();
    let this_month = Date::new(y, m, 1).unwrap_or(today);
    let mut history = Vec::new();
    for back in (0..HISTORY_MONTHS).rev() {
        // The last day of each earlier month, then today.
        let date = if back == 0 {
            Some(today)
        } else {
            add_months(this_month, 1 - back, 1).map(|d| Date(d.0 - 1))
        };
        if let Some(date) = date.filter(|d| first.is_some_and(|f| *d >= f)) {
            history.push(History {
                date: date.text(),
                totals: totals(&lines(records, date)),
            });
        }
    }

    let investment: Vec<&Ledger> = records
        .accounts
        .iter()
        .filter(|a| !a.liability && invested(&a.subtype))
        .collect();
    let (mut classes, mut symbols, mut companies) = (
        BTreeMap::<String, i64>::new(),
        BTreeMap::<String, i64>::new(),
        BTreeMap::<String, i64>::new(),
    );
    let mut invested_total = 0;
    for a in &investment {
        let value = now.iter().find(|l| l.id == a.id).map_or(0, |l| l.value);
        invested_total += value;
        let holdings = latest(records, &a.id, &day).map_or(&[][..], |v| &v.holdings);
        for h in holdings {
            *classes.entry(h.class.clone()).or_default() += h.value;
            let key = if h.symbol.is_empty() {
                h.name.clone()
            } else {
                h.symbol.clone()
            };
            *symbols.entry(key.clone()).or_default() += h.value;
            if h.class == "singleStock" {
                *companies.entry(key).or_default() += h.value;
            }
        }
        let listed: i64 = holdings.iter().map(|h| h.value).sum();
        if value != listed {
            *classes.entry("notListed".into()).or_default() += value - listed;
        }
    }
    let largest = shares(symbols, invested_total)
        .into_iter()
        .take(5)
        .collect();
    let concentrated = shares(companies, invested_total)
        .into_iter()
        .filter(|s| s.share_bp > CONCENTRATION_BP)
        .collect();

    let equity = records
        .assets
        .iter()
        .filter(|a| !a.liability_id.is_empty())
        .filter_map(|a| {
            let value = now.iter().find(|l| l.id == a.id)?.value;
            let owed = now.iter().find(|l| l.id == a.liability_id).map(|l| {
                if l.group == "debt" {
                    l.value
                } else {
                    0
                }
            })?;
            Some(Equity {
                name: a.name.clone(),
                value,
                owed,
                equity: value - owed,
            })
        })
        .collect();

    let mut notes = vec![
        "Values are as last entered or imported; no prices are fetched.".to_string(),
        "Retirement balances are before any tax or early-withdrawal cost; property is before selling costs."
            .into(),
    ];
    if now.iter().any(|l| l.stale) {
        notes.push("Some values are more than three months old.".into());
    }
    for asset in &records.assets {
        if asset.account_id.is_empty() && latest(records, &asset.id, &day).is_none() {
            notes.push(format!(
                "{} has no value yet and is not counted.",
                asset.name
            ));
        }
    }
    Report {
        performance: investment
            .iter()
            .filter_map(|a| performance(records, a, &day))
            .collect(),
        allocation: shares(classes, invested_total),
        largest,
        concentrated,
        equity,
        totals: sum,
        history,
        lines: now,
        notes,
    }
}

/// One month of growth at a yearly rate (negative for a loss), plus money added.
pub fn grow(value: i64, rate_bp: i64, added: i64) -> i64 {
    let product = i128::from(value) * i128::from(rate_bp);
    let half = if product < 0 { -60_000 } else { 60_000 };
    value + ((product + half) / 120_000) as i64 + added
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Projection {
    pub years: i64,
    pub brokerage: i64,
    pub retirement: i64,
    pub property: i64,
    pub vehicle: i64,
    pub other: i64,
    /// Money put in over the period, apart from growth.
    pub added: i64,
}

/// Today's values by class: brokerage, retirement, property, vehicle, other.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Invested {
    pub brokerage: i64,
    pub retirement: i64,
    pub property: i64,
    pub vehicle: i64,
    pub other: i64,
}

pub fn invested_now(report: &Report) -> Invested {
    let sum = |class: &str| {
        report
            .lines
            .iter()
            .filter(|l| l.group != "debt" && l.class == class)
            .map(|l| l.value)
            .sum()
    };
    Invested {
        brokerage: sum("brokerage"),
        retirement: sum("retirement"),
        property: sum("property"),
        vehicle: sum("vehicle"),
        other: sum("other"),
    }
}

pub fn project(now: Invested, a: &Assumptions, retirement_per_month: i64) -> Vec<Projection> {
    let mut v = now;
    let mut added = 0;
    let mut out = Vec::new();
    for month in 1..=PROJECTION_YEARS[PROJECTION_YEARS.len() - 1] * 12 {
        v.brokerage = grow(v.brokerage, a.brokerage_bp, a.monthly_invest);
        v.retirement = grow(v.retirement, a.retirement_bp, retirement_per_month);
        v.property = grow(v.property, a.property_bp, 0);
        v.vehicle = grow(v.vehicle, -a.vehicle_loss_bp, 0);
        v.other = grow(v.other, a.other_bp, 0);
        added += a.monthly_invest + retirement_per_month;
        if month % 12 == 0 && PROJECTION_YEARS.contains(&(month / 12)) {
            out.push(Projection {
                years: month / 12,
                brokerage: v.brokerage,
                retirement: v.retirement,
                property: v.property,
                vehicle: v.vehicle,
                other: v.other,
                added,
            });
        }
    }
    out
}

#[cfg(test)]
#[path = "wealth_tests.rs"]
mod tests;
