//! Social Security retirement, spousal and survivor benefits, in today's wage
//! level. Reductions and credits follow 42 U.S.C. 402 as implemented by Open
//! Social Security (MIT). Child, parent, disability and divorced-spouse
//! benefits and the family maximum are not computed.

use crate::retirement_rules::RetirementRules;

/// Full retirement age in months, by year of birth.
pub fn full_retirement_months(birth_year: i64) -> i64 {
    match birth_year {
        ..=1937 => 780,
        1938..=1942 => 780 + 2 * (birth_year - 1937),
        1943..=1954 => 792,
        1955..=1959 => 792 + 2 * (birth_year - 1954),
        _ => 804,
    }
}

/// Survivor full retirement age lags the retirement one by two birth years.
pub fn survivor_full_retirement_months(birth_year: i64) -> i64 {
    full_retirement_months(birth_year - 2)
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pia {
    /// Average indexed monthly earnings.
    pub aime: i64,
    /// Primary insurance amount per month.
    pub pia: i64,
    pub years_counted: usize,
    /// The formula used is the one published for the year the worker turns 62.
    pub published_formula: bool,
}

/// Primary insurance amount from an earnings record. `earnings` is
/// (calendar year, covered earnings in cents). For someone who turns 62 after
/// the last published year, the latest wage index and bend points are used, so
/// the result is in today's wage level.
pub fn primary_insurance(earnings: &[(i64, i64)], birth_year: i64, rules: &RetirementRules) -> Pia {
    let eligibility = (birth_year + 62).clamp(1979, rules.year);
    let index_year = eligibility - 2;
    let index_wage = rules.wage_index(index_year);
    let mut indexed: Vec<i128> = earnings
        .iter()
        .filter(|(year, amount)| *year >= 1951 && *amount > 0)
        .map(|(year, amount)| {
            let capped = i128::from((*amount).min(rules.wage_base(*year)));
            if *year < index_year {
                capped * i128::from(index_wage) / i128::from(rules.wage_index(*year))
            } else {
                capped
            }
        })
        .collect();
    indexed.sort_unstable_by(|a, b| b.cmp(a));
    // Years after 21 (or 1950) and before 62, less five: 35 for anyone born
    // after 1928.
    let years = (birth_year + 61 - (birth_year + 21).max(1950) - 5).clamp(2, 35) as usize;
    indexed.truncate(years);
    let total: i128 = indexed.iter().sum();
    // Rounded down to the dollar.
    let aime = (total / (12 * years as i128) / 100 * 100) as i64;
    let (first, second) = rules.bend_points(eligibility);
    let tenths = 9_000 * i128::from(aime.min(first))
        + 3_200 * i128::from((aime.min(second) - first).max(0))
        + 1_500 * i128::from((aime - second).max(0));
    Pia {
        aime,
        pia: dime((tenths / 10_000) as i64),
        years_counted: indexed.len(),
        published_formula: birth_year + 62 == eligibility,
    }
}

fn dime(cents: i64) -> i64 {
    cents / 10 * 10
}

fn part(amount: i64, numerator: i64, denominator: i64) -> i64 {
    (i128::from(amount) * i128::from(numerator) / i128::from(denominator)) as i64
}

/// Delayed credit per month in twenty-fourths of 1% (20 CFR 404.313).
fn delayed_credit(birth_year: i64) -> i64 {
    match birth_year {
        ..=1916 => 2,
        1917..=1924 => 6,
        1925..=1942 => 7 + (birth_year - 1925) / 2,
        _ => 16,
    }
}

/// A worker's own monthly benefit when claimed at `claim_months` of age.
/// 5/9 of 1% off for each of the first 36 early months, 5/12 beyond;
/// 2/3 of 1% added for each month waited, to age 70.
pub fn retirement_benefit(pia: i64, birth_year: i64, claim_months: i64) -> i64 {
    let fra = full_retirement_months(birth_year);
    let claim = claim_months.clamp(744, 840);
    let early = fra - claim;
    let amount = if early > 36 {
        part(pia, 720 - 144 - 3 * (early - 36), 720)
    } else if early > 0 {
        part(pia, 720 - 4 * early, 720)
    } else {
        // The credit is in twenty-fourths of 1% a month.
        part(pia, 2_400 - early * delayed_credit(birth_year), 2_400)
    };
    dime(amount)
}

/// The amount added to a spouse's own benefit: half the worker's primary
/// insurance amount less the spouse's own, reduced 25/36 of 1% for each of the
/// first 36 months early and 5/12 beyond. Delayed credits never raise it.
pub fn spousal_excess(
    worker_pia: i64,
    own_pia: i64,
    own_benefit: i64,
    spouse_birth_year: i64,
    entitled_months: i64,
) -> i64 {
    let excess = (worker_pia / 2 - own_pia.max(own_benefit)).max(0);
    let early = (full_retirement_months(spouse_birth_year) - entitled_months.max(744)).max(0);
    let amount = if early > 36 {
        part(excess, 720 - 180 - 3 * (early - 36), 720)
    } else {
        part(excess, 720 - 5 * early, 720)
    };
    dime(amount)
}

/// What a widow or widower is entitled to on the worker's record, before
/// taking their own benefit into account. `claimed` is the age in months at
/// which the worker had claimed, if they had.
pub fn survivor_benefit(
    worker_pia: i64,
    worker_birth_year: i64,
    claimed: Option<i64>,
    died_months: i64,
    survivor_birth_year: i64,
    survivor_claim_months: i64,
) -> i64 {
    if survivor_claim_months < 720 {
        return 0;
    }
    let worker_fra = full_retirement_months(worker_birth_year);
    let worker_benefit = match claimed {
        Some(at) => retirement_benefit(worker_pia, worker_birth_year, at),
        None if died_months > worker_fra => {
            retirement_benefit(worker_pia, worker_birth_year, died_months)
        }
        None => worker_pia,
    };
    let base = worker_benefit.max(worker_pia);
    let fra = survivor_full_retirement_months(survivor_birth_year);
    let early = (fra - survivor_claim_months).max(0);
    // 28.5% off at 60, pro rata to nothing at full retirement age.
    let reduced = base - part(base, 285 * early, 1_000 * (fra - 720));
    let limited = if claimed.is_some_and(|at| at < worker_fra) {
        reduced.min(worker_benefit.max(part(worker_pia, 825, 1_000)))
    } else {
        reduced
    };
    dime(limited)
}

/// Benefits held back in a year because of earnings before full retirement age.
pub fn earnings_withheld(
    benefit: i64,
    earnings: i64,
    reaches_full_age_this_year: bool,
    rules: &RetirementRules,
) -> i64 {
    let (exempt, per) = if reaches_full_age_this_year {
        (rules.earnings_test_year_of_fra, 3)
    } else {
        (rules.earnings_test_under_fra, 2)
    };
    ((earnings - exempt).max(0) / per).min(benefit)
}
