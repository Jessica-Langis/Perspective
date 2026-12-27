//! Federal income tax forecast for a W-2 household: what will be owed, what has
//! been and will be withheld, the safe harbor, and IRA room. Anything outside
//! what is modelled withholds the figure and says why. Not tax filing software.

use crate::date::Date;
use crate::limits::{additional_medicare, age, excess_social_security};
use crate::model::{Filing, Household, Job, PayKind, Paycheck, Person, Plan};
use crate::rules::{pack_for, RulePack};
use crate::schedule::job_year;
use crate::{dollars, percent_of};
use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
pub struct Item {
    pub label: String,
    pub amount: i64,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SafeHarbor {
    /// Absent while the prior year's figures are unknown.
    pub required: Option<i64>,
    pub current_year_test: i64,
    pub prior_year_test: Option<i64>,
    pub paid: i64,
    pub shortfall: Option<i64>,
    /// The balance due is under the amount at which no addition applies.
    pub under_minimum: bool,
    pub installments: Vec<Item>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IraRow {
    pub who: String,
    pub contributed: i64,
    pub limit: i64,
    pub roth_allowed: i64,
    pub deductible: i64,
    pub warnings: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Supplemental {
    pub gross: i64,
    pub added_tax: i64,
    pub withheld: i64,
    pub take_home: i64,
    /// Take-home less the tax not yet withheld on it.
    pub keep: i64,
}

/// Where the year may end when some job has no paycheck to show what is
/// withheld. Not a balance: every part of it is labelled where shown.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Provisional {
    /// Still to pay if unrecorded jobs withhold their share of the tax by pay.
    pub estimate: i64,
    /// Still to pay if they withhold nothing.
    pub at_most: i64,
    pub assumed_withholding: i64,
    pub jobs: Vec<String>,
}

impl Projection {
    /// The balance, or the provisional estimate and `true`.
    pub fn still_owed(&self) -> Option<(i64, bool)> {
        self.balance
            .map(|b| (b, false))
            .or_else(|| self.provisional.as_ref().map(|p| (p.estimate, true)))
    }
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Projection {
    pub supported: bool,
    pub rule_version: String,
    pub verified_on: String,
    /// Why figures are withheld.
    pub withheld_because: Vec<String>,
    pub agi: Option<i64>,
    pub taxable_income: Option<i64>,
    pub total_tax: Option<i64>,
    /// How the total was reached, in order.
    pub steps: Vec<Item>,
    pub withholding_to_date: i64,
    pub withholding_projected: i64,
    /// Positive is still to pay; negative is a projected refund.
    pub balance: Option<i64>,
    pub provisional: Option<Provisional>,
    pub reserve: i64,
    pub unfunded: Option<i64>,
    pub remaining_paychecks: usize,
    /// Extra federal withholding per remaining paycheck.
    pub extra_for_safe_harbor: Option<i64>,
    pub extra_for_no_balance: Option<i64>,
    pub safe_harbor: Option<SafeHarbor>,
    pub supplemental: Option<Supplemental>,
    pub ira: Vec<IraRow>,
    pub state: crate::state::StateReport,
    pub notes: Vec<String>,
    pub sources: Vec<String>,
    pub provenance: Vec<crate::rules::Provenance>,
}

/// One job's year, entered and projected.
struct Pay {
    person_id: String,
    supplemental: bool,
    plan_active: bool,
    gross: i64,
    wages: i64,
    fica_wages: i64,
    dependent_care: i64,
    withheld_to_date: i64,
    withheld_projected: i64,
    take_home_actual: i64,
    remaining: usize,
    /// No regular paycheck to take withholding from.
    withholding_unknown: bool,
    /// A pay date with no amount to project: never counted as no income.
    pay_unknown: bool,
}

fn pay_for(
    data: &Household,
    job: &Job,
    person: &Person,
    pack: &RulePack,
    today: Date,
) -> Option<Pay> {
    let cap = pack
        .deferral_limit(age(person, pack))
        .min(job.plan_deferral_cap.unwrap_or(i64::MAX));
    let year = job_year(job, &data.paychecks, pack, today, cap)?;
    let prefix = format!("{}-", pack.year);
    let entered: Vec<&Paycheck> = data
        .paychecks
        .iter()
        .filter(|c| c.job_id == job.id && c.pay_date.starts_with(&prefix))
        .collect();
    let last = entered
        .iter()
        .filter(|c| c.kind == PayKind::Regular && c.gross > 0)
        .max_by(|a, b| a.pay_date.cmp(&b.pay_date));
    let pretax =
        |c: &Paycheck| c.traditional + c.hsa + c.health_fsa + c.dependent_care + c.other_pretax;
    let mut pay = Pay {
        person_id: job.person_id.clone(),
        supplemental: job.supplemental,
        plan_active: job.plan != Plan::None
            && year.total(|l| l.traditional + l.roth + l.matched + l.employer_other) > 0,
        gross: 0,
        wages: 0,
        fica_wages: year.total(|l| l.fica_wages),
        dependent_care: year.total(|l| l.dependent_care),
        withheld_to_date: entered.iter().map(|c| c.federal_tax).sum(),
        withheld_projected: 0,
        take_home_actual: entered.iter().map(|c| c.take_home()).sum(),
        remaining: 0,
        withholding_unknown: false,
        pay_unknown: false,
    };
    for c in &entered {
        pay.gross += c.gross;
        pay.wages += c.gross - pretax(c);
    }
    for line in year.lines.iter().filter(|l| !l.actual) {
        pay.pay_unknown |= line.gross <= 0;
        let other = last.map_or(0, |c| c.other_pretax);
        pay.gross += line.gross;
        pay.wages += line.gross
            - line.traditional
            - line.hsa
            - line.health_fsa
            - line.dependent_care
            - other;
        match last {
            // In proportion to pay, from the latest regular paycheck.
            Some(c) => {
                pay.withheld_projected += (i128::from(c.federal_tax) * i128::from(line.gross)
                    / i128::from(c.gross)) as i64;
            }
            None => pay.withholding_unknown = true,
        }
        if line.date >= today.0 {
            pay.remaining += 1;
        }
    }
    pay.wages = pay.wages.max(0);
    Some(pay)
}

fn bracket_tax(taxable: i64, brackets: &[(i64, u32)], top_bp: u32) -> i64 {
    let (mut tax, mut floor) = (0, 0);
    for &(ceiling, rate) in brackets {
        if taxable <= floor {
            return tax;
        }
        tax += percent_of(taxable.min(ceiling) - floor, rate);
        floor = ceiling;
    }
    tax + percent_of((taxable - floor).max(0), top_bp)
}

/// Ordinary rates, with qualified dividends and long-term gains at 0/15/20%.
pub fn income_tax(taxable: i64, gains: i64, filing: Filing, pack: &RulePack) -> Option<i64> {
    let brackets = pack.brackets.get(filing)?;
    let gains = gains.clamp(0, taxable.max(0));
    let ordinary = taxable.max(0) - gains;
    let zero_top = *pack.capital_gain_zero.get(filing)?;
    let fifteen_top = *pack.capital_gain_fifteen.get(filing)?;
    let at_zero = gains.min((zero_top - ordinary).max(0));
    let at_fifteen = (gains - at_zero).min((fifteen_top - ordinary.max(zero_top)).max(0));
    let split = bracket_tax(ordinary, brackets, pack.top_rate_bp)
        + percent_of(at_fifteen, 1_500)
        + percent_of(gains - at_zero - at_fifteen, 2_000);
    Some(split.min(bracket_tax(taxable.max(0), brackets, pack.top_rate_bp)))
}

/// Reduction within a phase-out range: rounded down to $10, never leaving
/// less than $200 until the range is passed (26 U.S.C. 219(g)(2), 408A(c)(3)).
pub fn phased(limit: i64, income: i64, (start, width): (i64, i64)) -> i64 {
    if income <= start {
        return limit;
    }
    if income >= start + width {
        return 0;
    }
    let cut = (i128::from(limit) * i128::from(income - start) / i128::from(width)) as i64;
    (limit - cut / 1_000 * 1_000).max(20_000.min(limit))
}

/// The amount that must be paid in during the year to avoid an addition to tax.
pub fn safe_harbor(
    tax: i64,
    withheld: i64,
    estimated: i64,
    prior_tax: Option<i64>,
    prior_agi: Option<i64>,
    filing: Filing,
    pack: &RulePack,
) -> SafeHarbor {
    let current = percent_of(tax, pack.safe_harbor_current_bp);
    let high = if filing == Filing::Separate {
        pack.safe_harbor_high_agi_separate
    } else {
        pack.safe_harbor_high_agi
    };
    let prior = prior_tax.zip(prior_agi).map(|(t, agi)| {
        let rate = if agi > high {
            pack.safe_harbor_prior_high_bp
        } else {
            pack.safe_harbor_prior_bp
        };
        percent_of(t, rate)
    });
    let required = prior.map(|p| p.min(current));
    let paid = withheld + estimated;
    let under_minimum = tax - withheld < pack.safe_harbor_minimum;
    let shortfall = required.map(|r| if under_minimum { 0 } else { (r - paid).max(0) });
    let installments = required
        .filter(|_| !under_minimum)
        .map(|r| {
            // Withholding counts as paid evenly; the rest is due by date.
            let each = ((r - withheld).max(0) + 3) / 4;
            [
                format!("{}-04-15", pack.year),
                format!("{}-06-15", pack.year),
                format!("{}-09-15", pack.year),
                format!("{}-01-15", pack.year + 1),
            ]
            .into_iter()
            .map(|label| Item {
                label,
                amount: each,
            })
            .filter(|i| i.amount > 0)
            .collect()
        })
        .unwrap_or_default();
    SafeHarbor {
        required,
        current_year_test: current,
        prior_year_test: prior,
        paid,
        shortfall,
        under_minimum,
        installments,
    }
}

/// `amount` spread over `pays` paychecks, rounded up.
fn per_pay(amount: i64, pays: i64) -> Option<i64> {
    (pays > 0).then(|| (amount.max(0) + pays - 1) / pays)
}

struct Liability {
    agi: i64,
    taxable: i64,
    total: i64,
    steps: Vec<Item>,
}

fn liability(data: &Household, pays: &[&Pay], pack: &RulePack) -> Option<Liability> {
    let filing = data.preferences.filing;
    let p = &data.tax;
    let mut steps = Vec::new();
    let mut add = |label: String, amount: i64| steps.push(Item { label, amount });

    let wages: i64 = pays.iter().map(|x| x.wages).sum();
    let care_cap = if filing == Filing::Separate {
        pack.dependent_care_separate
    } else {
        pack.dependent_care
    };
    let care_excess = (pays.iter().map(|x| x.dependent_care).sum::<i64>() - care_cap).max(0);
    let investment = p.interest_dividends + p.qualified_gains;
    let income = wages + care_excess + investment + p.other_income;
    add("Taxable wages".into(), wages);
    if care_excess > 0 {
        add("Dependent care above the exclusion".into(), care_excess);
    }
    add(
        "Investment and other income".into(),
        investment + p.other_income,
    );

    let before_ira = (income - p.hsa_outside).max(0);
    let ira_deduction: i64 = data
        .people
        .iter()
        .map(|person| ira(data, person, pays, before_ira, pack).deductible)
        .sum();
    let agi = (before_ira - ira_deduction).max(0);
    if p.hsa_outside > 0 {
        add(
            "Less HSA contributions outside payroll".into(),
            -p.hsa_outside,
        );
    }
    if ira_deduction > 0 {
        add("Less deductible IRA contributions".into(), -ira_deduction);
    }
    add("Adjusted gross income".into(), agi);
    let standard = *pack.standard_deduction.get(filing)?;
    let deduction = standard.max(p.itemized);
    let kind = if p.itemized > standard {
        "itemized"
    } else {
        "standard"
    };
    add(format!("Less {kind} deduction"), -deduction);
    let taxable = (agi - deduction).max(0);
    add("Taxable income".into(), taxable);
    let tax = income_tax(taxable, p.qualified_gains, filing, pack)?;
    add("Income tax".into(), tax);

    let threshold = if filing == Filing::Joint {
        pack.child_credit_phaseout_joint
    } else {
        pack.child_credit_phaseout_other
    };
    // $50 for each $1,000, or part of it, over the threshold.
    let reduction = (agi - threshold).max(0).div_ceil_positive(100_000) * 5_000;
    let children = i64::from(p.children) * pack.child_credit;
    let credit =
        (children + i64::from(p.other_dependents) * pack.other_dependent_credit - reduction).max(0);
    let used = credit.min(tax);
    let earned: i64 = pays.iter().map(|x| x.gross).sum();
    let refundable = (credit - used)
        .min(children)
        .min(i64::from(p.children) * pack.child_credit_refundable)
        .min(percent_of((earned - 250_000).max(0), 1_500));
    if used > 0 {
        add("Less child and dependent credits".into(), -used);
    }
    if refundable > 0 {
        add("Less refundable child credit".into(), -refundable);
    }

    let niit_over = match filing {
        Filing::Joint => pack.niit_joint,
        Filing::Separate => pack.niit_separate,
        _ => pack.niit_other,
    };
    let niit = percent_of(investment.min((agi - niit_over).max(0)), pack.niit_rate_bp);
    if niit > 0 {
        add("Net investment income tax".into(), niit);
    }
    let medicare_wages: Vec<i64> = pays.iter().map(|x| x.fica_wages).collect();
    let extra_medicare = additional_medicare(&medicare_wages, filing, pack)?.0;
    if extra_medicare > 0 {
        add("Additional Medicare tax".into(), extra_medicare);
    }
    let total = tax - used - refundable + niit + extra_medicare;
    add("Total federal tax".into(), total);
    Some(Liability {
        agi,
        taxable,
        total,
        steps,
    })
}

trait DivCeil {
    fn div_ceil_positive(self, by: i64) -> i64;
}

impl DivCeil for i64 {
    fn div_ceil_positive(self, by: i64) -> i64 {
        (self + by - 1) / by
    }
}

/// IRA room for one person. `income` stands in for modified AGI.
fn ira(data: &Household, person: &Person, pays: &[&Pay], income: i64, pack: &RulePack) -> IraRow {
    let filing = data.preferences.filing;
    let mine = pays.iter().filter(|p| p.person_id == person.id);
    let own_pay: i64 = mine.clone().map(|p| p.wages).sum();
    let compensation = if filing == Filing::Joint {
        pays.iter().map(|p| p.wages).sum()
    } else {
        own_pay
    };
    let by_age = pack.ira_limit
        + if age(person, pack) >= 50 {
            pack.ira_catch_up
        } else {
            0
        };
    let limit = by_age.min(compensation);
    let roth_allowed = pack
        .roth_phaseout
        .get(filing)
        .map_or(0, |range| phased(limit, income, *range));
    let covered = mine.clone().any(|p| p.plan_active);
    let spouse_covered = filing == Filing::Joint
        && pays
            .iter()
            .any(|p| p.person_id != person.id && p.plan_active);
    let allowed = if covered {
        pack.ira_deduction_phaseout
            .get(filing)
            .map_or(0, |range| phased(limit, income, *range))
    } else if spouse_covered {
        phased(limit, income, pack.ira_deduction_spouse_covered)
    } else {
        limit
    };
    let contributed = person.traditional_ira + person.roth_ira;
    let mut warnings = Vec::new();
    if contributed > limit {
        warnings.push(format!(
            "Contributions exceed the limit by {}.",
            dollars(contributed - limit)
        ));
    }
    if person.roth_ira > roth_allowed {
        warnings.push(format!(
            "Roth IRA contributions exceed what this income allows by {}.",
            dollars(person.roth_ira - roth_allowed)
        ));
    }
    IraRow {
        who: person.name.clone(),
        contributed,
        limit,
        roth_allowed,
        deductible: person.traditional_ira.min(allowed),
        warnings,
    }
}

pub fn project(data: &Household, year: i64, today: Date) -> Projection {
    let mut out = Projection {
        reserve: data.preferences.tax_reserve,
        ..Projection::default()
    };
    let Some(pack) = pack_for(year) else {
        out.withheld_because.push(format!(
            "There are no verified {year} rules in this version."
        ));
        return out;
    };
    out.supported = true;
    out.rule_version = pack.version.clone();
    out.verified_on = pack.verified_on.clone();
    out.sources = pack.sources.clone();
    out.provenance = pack.provenance.clone();
    out.state = crate::state::state_report(data, &pack, today);
    out.notes = vec![
        "The figures above are federal. State items are listed separately.".into(),
        "Future pay uses each job's election; future withholding follows the latest regular paycheck.".into(),
        "Other pre-tax deductions are assumed to reduce taxable wages.".into(),
        "Alternative minimum tax and other credits are not calculated. Not tax advice or filing software.".into(),
    ];

    let filing = data.preferences.filing;
    let mut stop = Vec::new();
    if filing == Filing::Unset {
        stop.push("Choose a filing status.".to_string());
    }
    if data.tax.self_employed || data.tax.rental_or_business {
        stop.push("Self-employment, rental and business income are not covered.".into());
    }
    for person in &data.people {
        if age(person, &pack) >= 65 {
            stop.push(format!(
                "{} is 65 or older at year end; the added deductions for that are not covered.",
                person.name
            ));
        }
    }
    if data.jobs.is_empty() {
        stop.push("Enter at least one job.".into());
    }
    let mut pays = Vec::new();
    for job in &data.jobs {
        let pay = data
            .people
            .iter()
            .find(|p| p.id == job.person_id)
            .and_then(|person| pay_for(data, job, person, &pack, today));
        match pay {
            Some(p) if p.pay_unknown => stop.push(format!(
                "The gross pay for {} is not entered, so its income is unknown.",
                job.employer
            )),
            Some(p) => pays.push(p),
            None => stop.push(format!(
                "The pay schedule for {} is incomplete.",
                job.employer
            )),
        }
    }
    if !stop.is_empty() {
        out.withheld_because = stop;
        return out;
    }
    let all: Vec<&Pay> = pays.iter().collect();
    let Some(result) = liability(data, &all, &pack) else {
        return out;
    };
    out.ira = data
        .people
        .iter()
        .map(|p| ira(data, p, &all, (result.agi).max(0), &pack))
        .collect();
    out.agi = Some(result.agi);
    out.taxable_income = Some(result.taxable);
    out.total_tax = Some(result.total);
    out.steps = result.steps;

    let medicare_wages: Vec<i64> = pays.iter().map(|x| x.fica_wages).collect();
    let social = excess_social_security(&medicare_wages, &pack);
    let medicare_withheld = additional_medicare(&medicare_wages, filing, &pack).map_or(0, |m| m.1);
    out.withholding_to_date = pays.iter().map(|p| p.withheld_to_date).sum();
    out.withholding_projected = pays.iter().map(|p| p.withheld_projected).sum();
    out.remaining_paychecks = pays.iter().map(|p| p.remaining).sum();
    if pays.iter().any(|p| p.withholding_unknown) {
        // A labelled range instead of a balance.
        let known =
            out.withholding_to_date + out.withholding_projected + social + medicare_withheld;
        let at_most = result.total - known - data.tax.estimated_paid;
        let all: i64 = pays.iter().map(|p| p.gross).sum();
        let unrecorded: i64 = pays
            .iter()
            .filter(|p| p.withholding_unknown)
            .map(|p| p.gross)
            .sum();
        let assumed = if all > 0 {
            (i128::from(result.total.max(0)) * i128::from(unrecorded) / i128::from(all)) as i64
        } else {
            0
        };
        out.provisional = Some(Provisional {
            estimate: at_most - assumed,
            at_most,
            assumed_withholding: assumed,
            jobs: data
                .jobs
                .iter()
                .zip(&pays)
                .filter(|(_, p)| p.withholding_unknown)
                .map(|(j, _)| j.employer.clone())
                .collect(),
        });
        out.withheld_because.push(
            "Enter a regular paycheck for every job: without it, withholding is unknown, so no balance is shown.".into(),
        );
        return out;
    }
    // Both are credited on the return alongside income tax withheld.
    let credits = social + medicare_withheld;
    if social > 0 {
        out.steps.push(Item {
            label: "Credit: excess Social Security withheld".into(),
            amount: -social,
        });
    }
    if medicare_withheld > 0 {
        out.steps.push(Item {
            label: "Credit: additional Medicare withheld".into(),
            amount: -medicare_withheld,
        });
    }
    let withheld = out.withholding_to_date + out.withholding_projected + credits;
    let balance = result.total - withheld - data.tax.estimated_paid;
    out.balance = Some(balance);
    out.unfunded = Some((balance - out.reserve).max(0));
    let harbor = safe_harbor(
        result.total,
        withheld,
        data.tax.estimated_paid,
        data.tax.prior_year_tax,
        data.tax.prior_year_agi,
        filing,
        &pack,
    );
    if harbor.required.is_none() {
        out.notes.push(
            "Safe harbor is incomplete: enter last year's total tax and adjusted gross income."
                .into(),
        );
    }
    let n = out.remaining_paychecks as i64;
    out.extra_for_no_balance = per_pay(balance, n);
    out.extra_for_safe_harbor = harbor.shortfall.and_then(|s| per_pay(s, n));
    out.safe_harbor = Some(harbor);

    // Supplemental jobs: the tax with their pay, less the tax without it.
    if pays.iter().any(|p| p.supplemental) {
        let base: Vec<&Pay> = pays.iter().filter(|p| !p.supplemental).collect();
        let extra = pays.iter().filter(|p| p.supplemental);
        if let Some(without) = liability(data, &base, &pack) {
            let added = result.total - without.total;
            let paid: i64 = extra.clone().map(|p| p.withheld_to_date).sum();
            let coming: i64 = extra.clone().map(|p| p.withheld_projected).sum();
            let take_home: i64 = extra.clone().map(|p| p.take_home_actual).sum();
            out.supplemental = Some(Supplemental {
                gross: extra.clone().map(|p| p.gross).sum(),
                added_tax: added,
                withheld: paid + coming,
                take_home,
                keep: take_home - (added - paid - coming).max(0),
            });
            out.notes.push(
                "Supplemental take-home covers entered paychecks only; work costs are not deducted."
                    .into(),
            );
        }
    }
    out
}

/// Vested share of employer money at the end of the year; `None` if unknown.
pub fn vested_bp(job: &Job, year: i64) -> Option<u32> {
    if job.vesting.is_empty() {
        return None;
    }
    let hired = Date::parse(job.hire_date.as_deref()?)?;
    // Every anniversary in a year has passed by 31 December.
    let service = (year - hired.parts().0).max(0) as u32;
    Some(
        job.vesting
            .iter()
            .filter(|v| v.years <= service)
            .map(|v| v.percent_bp)
            .max()
            .unwrap_or(0),
    )
}

#[cfg(test)]
#[path = "projection_tests.rs"]
mod tests;
