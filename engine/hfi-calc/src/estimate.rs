//! Take-home worked out from gross pay, for a job with no paystub yet. Federal
//! income tax is the household's tax on all wages, shared between jobs by pay,
//! with no credits or other income. Always shown as an estimate.

use crate::date::Date;
use crate::model::{Filing, Household, Job};
use crate::percent_of;
use crate::projection::income_tax;
use crate::rules::RulePack;

fn periods(job: &Job) -> i64 {
    crate::budget::pays_per_year(job.frequency)
}

/// Wages for income tax from one pay.
fn taxable_pay(job: &Job) -> i64 {
    (job.gross_per_pay
        - percent_of(job.gross_per_pay, job.traditional_bp)
        - job.hsa_per_pay
        - job.health_fsa_per_pay
        - job.dependent_care_per_pay)
        .max(0)
}

pub fn take_home(household: &Household, job: &Job, pack: &RulePack, today: Date) -> Option<i64> {
    if job.gross_per_pay <= 0 {
        return None;
    }
    let n = periods(job);
    let filing = match household.preferences.filing {
        Filing::Unset => Filing::Single,
        set => set,
    };
    let working = |j: &Job| {
        j.end_date
            .as_deref()
            .and_then(Date::parse)
            .is_none_or(|end| end >= today)
    };
    let others: i64 = household
        .jobs
        .iter()
        .filter(|j| j.id != job.id && working(j))
        .map(|j| taxable_pay(j) * periods(j))
        .sum();
    let mine = taxable_pay(job) * n;
    let total = mine + others;
    let taxable = (total - pack.standard_deduction.get(filing)?).max(0);
    let tax = income_tax(taxable, 0, filing, pack)?;
    let federal = if total > 0 {
        (i128::from(tax) * i128::from(mine) / i128::from(total)) as i64 / n
    } else {
        0
    };
    let fica_wages = (job.gross_per_pay
        - job.hsa_per_pay
        - job.health_fsa_per_pay
        - job.dependent_care_per_pay)
        .max(0);
    let social_security =
        percent_of((fica_wages * n).min(pack.social_security_wage_base), pack.social_security_rate_bp) / n;
    let medicare = percent_of(fica_wages, 145)
        + percent_of(
            (fica_wages * n - pack.additional_medicare_withholding).max(0),
            pack.additional_medicare_rate_bp,
        ) / n;
    let state = if crate::state::works_in(household, job) == "WA" {
        let (leave, cares) = pack.washington.premiums(job.gross_per_pay, 0, pack.social_security_wage_base);
        leave + if job.wa_cares_exempt { 0 } else { cares }
    } else {
        0
    };
    let taken = federal
        + social_security
        + medicare
        + state
        + percent_of(job.gross_per_pay, job.traditional_bp + job.roth_bp + job.after_tax_bp)
        + job.hsa_per_pay
        + job.health_fsa_per_pay
        + job.dependent_care_per_pay;
    Some((job.gross_per_pay - taken).max(0))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Frequency;
    use crate::rules::pack_for;

    #[test]
    fn takes_tax_and_deferrals_off_gross() {
        let pack = pack_for(2027).expect("pack");
        let today = Date::parse("2027-01-02").unwrap();
        let mut job = Job {
            id: "a".into(),
            frequency: Frequency::Biweekly,
            gross_per_pay: 400_000,
            work_state: "OR".into(),
            ..Job::default()
        };
        let mut house = Household {
            jobs: vec![job.clone()],
            ..Household::default()
        };
        let plain = take_home(&house, &job, &pack, today).unwrap();
        // Social Security 248.00 and Medicare 58.00, then federal tax on top.
        assert!(plain > 250_000 && plain < 400_000 - 30_600, "{plain}");
        job.traditional_bp = 1_000;
        house.jobs = vec![job.clone()];
        let saving = take_home(&house, &job, &pack, today).unwrap();
        // Saving 400.00 costs less than 400.00 of take-home.
        assert!(saving < plain && plain - saving < 40_000);
        job.gross_per_pay = 0;
        assert_eq!(take_home(&house, &job, &pack, today), None);
    }
}
