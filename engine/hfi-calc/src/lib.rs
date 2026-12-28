//! The one calculation engine for payroll, contribution limits and the tax
//! reserve. Pure functions: records and today's date in, a report out.

pub mod budget;
pub mod cashflow;
pub mod date;
pub mod estimate;
pub mod guidance;
pub mod limits;
pub mod model;
pub mod optimize;
pub mod plan;
pub mod projection;
pub mod retirement;
pub mod retirement_rules;
pub mod rules;
pub mod scenario;
pub mod schedule;
pub mod social_security;
pub mod state;
pub mod tax;
pub mod wealth;

#[cfg(test)]
mod tests;

pub use date::Date;
pub use limits::{report, Report};
pub use model::*;
pub use tax::{tax_report, TaxReport};

/// `amount` x `bp` basis points, rounded half up to the cent.
pub fn percent_of(amount: i64, bp: u32) -> i64 {
    let product = i128::from(amount) * i128::from(bp);
    ((product + 5_000) / 10_000) as i64
}

/// Dollars and cents with thousands separators.
pub fn dollars(cents: i64) -> String {
    let sign = if cents < 0 { "-" } else { "" };
    let abs = cents.unsigned_abs();
    let digits = (abs / 100).to_string();
    let mut grouped = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            grouped.push(',');
        }
        grouped.push(c);
    }
    format!("{sign}${grouped}.{:02}", abs % 100)
}
