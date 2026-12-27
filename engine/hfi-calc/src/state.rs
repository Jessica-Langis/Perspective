//! State residency. Washington is the only state with rules: it has no tax on
//! wages in 2027, two payroll premiums, and a separate excise tax on long-term
//! capital gains. Other states get no figures rather than a guess.

use crate::date::Date;
use crate::model::{Household, Job};
use crate::rules::RulePack;
use crate::schedule::job_year;
use serde::{Deserialize, Serialize};

pub const DEFAULT_STATE: &str = "WA";

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Washington {
    /// Parts per million of gross pay.
    pub paid_leave_ppm: i64,
    /// Employee's share of the Paid Leave premium, parts per million.
    pub paid_leave_employee_ppm: i64,
    pub cares_ppm: i64,
    pub capital_gains_deduction: i64,
    /// The year the deduction was published for.
    pub capital_gains_deduction_year: i64,
    pub capital_gains_rate_bp: i64,
    pub capital_gains_extra_bp: i64,
    pub capital_gains_extra_over: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PremiumRow {
    pub employer: String,
    pub expected_paid_leave: i64,
    pub expected_cares: i64,
    pub entered_paid_leave: i64,
    pub entered_cares: i64,
    pub note: String,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StateReport {
    pub state: String,
    pub supported: bool,
    pub premiums: Vec<PremiumRow>,
    /// Washington excise on long-term gains; not part of any income tax figure.
    pub capital_gains_excise: Option<i64>,
    pub notes: Vec<String>,
}

pub fn residence(data: &Household) -> String {
    let state = data.tax.state.trim().to_uppercase();
    if state.is_empty() {
        DEFAULT_STATE.into()
    } else {
        state
    }
}

pub(crate) fn works_in(data: &Household, job: &Job) -> String {
    let state = job.work_state.trim().to_uppercase();
    if state.is_empty() {
        residence(data)
    } else {
        state
    }
}

/// `amount` x parts per million, rounded half up.
fn ppm(amount: i64, rate: i64) -> i64 {
    ((i128::from(amount) * i128::from(rate) + 500_000) / 1_000_000) as i64
}

impl Washington {
    /// The employee's (Paid Leave, WA Cares) premiums on one pay, given wages
    /// already paid by this employer in the year. Only Paid Leave is capped.
    pub fn premiums(&self, pay: i64, paid_before: i64, wage_base: i64) -> (i64, i64) {
        let counted = pay.min((wage_base - paid_before).max(0));
        // Kept to a hundred-millionth so the split is not rounded twice.
        let exact = i128::from(counted)
            * i128::from(self.paid_leave_ppm)
            * i128::from(self.paid_leave_employee_ppm);
        let leave = ((exact + 500_000_000_000) / 1_000_000_000_000) as i64;
        (leave, ppm(pay, self.cares_ppm))
    }

    pub fn capital_gains_excise(&self, gains: i64) -> i64 {
        let taxable = (gains - self.capital_gains_deduction).max(0);
        let base = (taxable * self.capital_gains_rate_bp + 5_000) / 10_000;
        let extra = ((taxable - self.capital_gains_extra_over).max(0)
            * self.capital_gains_extra_bp
            + 5_000)
            / 10_000;
        base + extra
    }
}

pub fn state_report(data: &Household, pack: &RulePack, today: Date) -> StateReport {
    let state = residence(data);
    let mut out = StateReport {
        supported: state == "WA",
        state,
        ..StateReport::default()
    };
    let wa = &pack.washington;
    for job in data.jobs.iter().filter(|j| works_in(data, j) == "WA") {
        let Some(year) = job_year(job, &data.paychecks, pack, today, i64::MAX) else {
            continue;
        };
        let (mut leave, mut cares, mut paid) = (0, 0, 0);
        for line in &year.lines {
            let (l, c) = wa.premiums(line.gross, paid, pack.social_security_wage_base);
            paid += line.gross;
            leave += l;
            cares += c;
        }
        let entered = data
            .paychecks
            .iter()
            .filter(|c| c.job_id == job.id && c.pay_date.starts_with(&format!("{}-", pack.year)));
        out.premiums.push(PremiumRow {
            employer: job.employer.clone(),
            expected_paid_leave: leave,
            expected_cares: if job.wa_cares_exempt { 0 } else { cares },
            entered_paid_leave: entered.clone().map(|c| c.wa_paid_leave).sum(),
            entered_cares: entered.map(|c| c.wa_cares).sum(),
            note: if job.wa_cares_exempt {
                "Marked exempt from WA Cares.".into()
            } else {
                String::new()
            },
        });
    }
    if !out.premiums.is_empty() {
        out.notes.push(
            "Expected premiums are for the whole year at the employee's share; an employer may pay some of it."
                .into(),
        );
    }
    if out.supported {
        out.notes.push(
            "Washington has no tax on wages for 2027. A separate income tax on income over $1,000,000 begins in 2028."
                .into(),
        );
        let gains = data.tax.wa_capital_gains;
        out.capital_gains_excise = Some(wa.capital_gains_excise(gains));
        if gains > 0 {
            out.notes.push(format!(
                "Capital gains excise uses the {} standard deduction; the {} amount is not yet published, so treat it as an estimate.",
                wa.capital_gains_deduction_year, pack.year
            ));
        }
    } else {
        out.notes.push(format!(
            "There are no rules for {} in this version, so no state tax figure is shown.",
            out.state
        ));
    }
    out
}

#[cfg(test)]
mod tests {
    use crate::rules::pack_for;

    #[test]
    fn washington_premiums_and_excise() {
        let p = pack_for(2027).expect("pack");
        let wa = &p.washington;
        // 4,000 x 1.2% x 70.7% = 33.94; 4,000 x 0.58% = 23.20.
        assert_eq!(
            wa.premiums(400_000, 0, p.social_security_wage_base),
            (3_394, 2_320)
        );
        // Paid Leave stops at the Social Security wage base; WA Cares does not.
        assert_eq!(
            wa.premiums(400_000, 19_230_000, p.social_security_wage_base),
            (0, 2_320)
        );
        assert_eq!(wa.capital_gains_excise(29_000_000), 0);
        // 1,290,000 of gains: 1,000,000 taxable at 7%.
        assert_eq!(wa.capital_gains_excise(129_000_000), 7_000_000);
        // Another 100,000 is taxed at 9.9%.
        assert_eq!(wa.capital_gains_excise(139_000_000), 7_990_000);
    }
}
