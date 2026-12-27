//! Retirement and Social Security rules, effective 2027, compiled in. They sit
//! beside the federal rule pack, which supplies brackets and plan limits.

use serde::{Deserialize, Serialize};

pub use crate::rules::Provenance;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct RetirementRules {
    pub version: String,
    pub year: i64,
    /// National average wage index, 1951 on.
    pub wage_index_cents: Vec<i64>,
    /// Contribution and benefit base, 1951 on.
    pub wage_base_dollars: Vec<i64>,
    /// PIA bend points by eligibility year, 1979 on.
    pub bend_first_dollars: Vec<i64>,
    pub bend_second_dollars: Vec<i64>,
    pub earnings_test_under_fra: i64,
    pub earnings_test_year_of_fra: i64,
    /// Uniform Lifetime Table, ages 72 on, in tenths of a year.
    pub rmd_divisor_tenths: Vec<i64>,
    pub age65_married: i64,
    pub age65_unmarried: i64,
    pub senior_deduction: i64,
    pub senior_deduction_last_year: i64,
    pub senior_phaseout_single: i64,
    pub senior_phaseout_joint: i64,
    pub senior_phaseout_bp: u32,
    pub benefit_tax_single: (i64, i64),
    pub benefit_tax_joint: (i64, i64),
    pub medicare_rate_bp: u32,
    pub early_penalty_bp: u32,
    pub medicare: Medicare,
    pub provenance: Vec<Provenance>,
    pub not_covered: Vec<String>,
}

/// Monthly Medicare amounts. A tier applies when income is over its line.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Medicare {
    pub part_b_monthly: i64,
    pub lookback_years: usize,
    pub single_over: Vec<i64>,
    pub joint_over: Vec<i64>,
    pub part_b_add: Vec<i64>,
    pub part_d_add: Vec<i64>,
    pub separate_over: Vec<i64>,
    pub separate_part_b_add: Vec<i64>,
    pub separate_part_d_add: Vec<i64>,
}

fn pick(series: &[i64], first_year: i64, year: i64) -> i64 {
    let last = series.len().saturating_sub(1);
    let index = usize::try_from(year - first_year).unwrap_or(0).min(last);
    series.get(index).copied().unwrap_or(0)
}

impl RetirementRules {
    pub fn load() -> Option<Self> {
        serde_json::from_str(include_str!("../rules/us-retirement-2027.json")).ok()
    }

    pub fn wage_index(&self, year: i64) -> i64 {
        pick(&self.wage_index_cents, 1951, year)
    }

    /// In cents. Years past the last published one use the last.
    pub fn wage_base(&self, year: i64) -> i64 {
        pick(&self.wage_base_dollars, 1951, year) * 100
    }

    pub fn bend_points(&self, eligibility_year: i64) -> (i64, i64) {
        (
            pick(&self.bend_first_dollars, 1979, eligibility_year) * 100,
            pick(&self.bend_second_dollars, 1979, eligibility_year) * 100,
        )
    }

    /// Age from which distributions are required.
    pub fn distribution_age(&self, birth_year: i64) -> i64 {
        match birth_year {
            ..=1950 => 72,
            1951..=1959 => 73,
            _ => 75,
        }
    }

    /// One person's monthly Part B premium with the income-related amounts
    /// for Parts B and D.
    pub fn medicare_monthly(&self, income: i64, joint: bool, separate: bool) -> i64 {
        let m = &self.medicare;
        let (over, b, d) = if separate {
            (
                &m.separate_over,
                &m.separate_part_b_add,
                &m.separate_part_d_add,
            )
        } else if joint {
            (&m.joint_over, &m.part_b_add, &m.part_d_add)
        } else {
            (&m.single_over, &m.part_b_add, &m.part_d_add)
        };
        let tier = over.iter().filter(|line| income > **line).count();
        let extra = tier
            .checked_sub(1)
            .map_or(0, |t| b.get(t).unwrap_or(&0) + d.get(t).unwrap_or(&0));
        m.part_b_monthly + extra
    }

    /// Required distribution for the year from a prior year-end balance.
    pub fn required_distribution(&self, balance: i64, birth_year: i64, age: i64) -> i64 {
        if age < self.distribution_age(birth_year) || balance <= 0 {
            return 0;
        }
        let divisor = pick(&self.rmd_divisor_tenths, 72, age);
        ((i128::from(balance) * 10 + i128::from(divisor) - 1) / i128::from(divisor)) as i64
    }
}
