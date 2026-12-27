//! Accounts and balanced transactions. A positive posting adds to an asset or
//! expense and reduces a liability, income or equity balance. Money is cents.

pub mod import;
pub mod insights;
pub mod ofx;
pub mod spending;

use hfi_calc::Date;
use serde::{Deserialize, Serialize};

pub const MAX_CENTS: i64 = 100_000_000_000;
const MAX_POSTINGS: usize = 50;

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    #[default]
    Asset,
    Liability,
    Income,
    Expense,
    Equity,
}

impl Kind {
    /// An account that holds money or debt, as opposed to a category.
    pub fn is_balance_sheet(self) -> bool {
        matches!(self, Self::Asset | Self::Liability)
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Account {
    pub id: String,
    pub name: String,
    pub kind: Kind,
    /// checking, savings, cash, creditCard, loan, investment, other or empty.
    pub subtype: String,
    pub closed: bool,
    /// For expense categories: essential, discretionary or empty.
    pub necessity: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Posting {
    pub account_id: String,
    pub amount: i64,
    /// What the money was for: household, children and so on.
    pub tags: Vec<String>,
    /// Optional receipt detail. It describes this part and is never added to
    /// any total, so it cannot count the money a second time.
    pub items: Vec<Item>,
}

/// One line of a receipt, in cents; a discount is negative.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Item {
    pub name: String,
    pub amount: i64,
}

const MAX_ITEMS: usize = 200;

pub const PURPOSES: [&str; 5] = [
    "household",
    "personal",
    "work",
    "children",
    "home improvement",
];

/// Trimmed, lower case, no repeats.
pub fn clean_tags(tags: &[String]) -> Result<Vec<String>, &'static str> {
    let mut out: Vec<String> = Vec::new();
    for tag in tags {
        let tag = tag
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase();
        if tag.chars().count() > 40 || tag.chars().any(|c| c.is_control() || c == ',') {
            return Err("A purpose tag is at most 40 characters, without commas");
        }
        if !tag.is_empty() && !out.contains(&tag) {
            out.push(tag);
        }
    }
    if out.len() > 8 {
        return Err("Use at most 8 purpose tags on one part");
    }
    Ok(out)
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Txn {
    pub id: String,
    pub date: String,
    pub description: String,
    pub memo: String,
    pub pending: bool,
    /// Voided transactions stay visible but count for nothing.
    pub voided: bool,
    /// The import that created it; empty for manual entries.
    pub batch_id: String,
    /// Set by the register: part of it is on a reconciled statement.
    pub reconciled: bool,
    pub postings: Vec<Posting>,
}

type Check = Result<(), &'static str>;

impl Account {
    pub fn validate(&self) -> Check {
        if self.name.trim().is_empty() || self.name.chars().count() > 100 {
            return Err("A name of 1 to 100 characters is required");
        }
        if ![
            "",
            "checking",
            "savings",
            "cash",
            "creditCard",
            "loan",
            "investment",
            "retirement",
            "other",
        ]
        .contains(&self.subtype.as_str())
        {
            return Err("Unknown account type");
        }
        if !["", "essential", "discretionary"].contains(&self.necessity.as_str()) {
            return Err("Unknown necessity tag");
        }
        Ok(())
    }
}

impl Txn {
    pub fn validate(&self) -> Check {
        if Date::parse(&self.date).is_none() {
            return Err("Dates must be real dates written YYYY-MM-DD");
        }
        if self.description.chars().count() > 500 || self.memo.chars().count() > 500 {
            return Err("Text is limited to 500 characters");
        }
        if !(2..=MAX_POSTINGS).contains(&self.postings.len()) {
            return Err("A transaction needs at least two sides");
        }
        let mut total: i64 = 0;
        for (i, p) in self.postings.iter().enumerate() {
            if p.amount == 0 || p.amount.unsigned_abs() > MAX_CENTS as u64 {
                return Err("Amounts must not be zero, and must be below one billion dollars");
            }
            if self.postings[..i]
                .iter()
                .any(|q| q.account_id == p.account_id)
            {
                return Err("The two sides must be different accounts");
            }
            if p.items.len() > MAX_ITEMS {
                return Err("A receipt part holds at most 200 items");
            }
            let mut itemized: i64 = 0;
            for item in &p.items {
                let name = item.name.trim();
                if name.is_empty() || name.chars().count() > 120 {
                    return Err("Each receipt item needs a name of 1 to 120 characters");
                }
                if item.amount == 0 || item.amount.unsigned_abs() > MAX_CENTS as u64 {
                    return Err("Each receipt item needs an amount");
                }
                itemized += item.amount;
            }
            if !p.items.is_empty() && !(0..=p.amount.abs()).contains(&itemized) {
                return Err("Receipt items cannot add up to more than their part of the payment");
            }
            total += p.amount;
        }
        if total != 0 {
            return Err("The sides of a transaction must add up to zero");
        }
        Ok(())
    }
}
