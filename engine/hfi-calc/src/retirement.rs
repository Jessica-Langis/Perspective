//! Year-by-year retirement projection. Every amount is in 2027 dollars: returns
//! are net of inflation, inflation-indexed tax figures stay put, and figures
//! the law does not index are shrunk by inflation instead. Each year is run in
//! two parts: a timeline that markets cannot change (work, contributions,
//! Social Security, spending), then a walk of the account balances over it.

use crate::date::Date;
use crate::model::{Filing, Household, Plan};
use crate::percent_of;
use crate::projection::income_tax;
use crate::retirement_rules::{Provenance, RetirementRules};
use crate::rules::{pack_for, RulePack};
use crate::scenario::run_rate;
use crate::schedule::job_year;
use crate::social_security as ss;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

const FIRST_YEAR: i64 = 2027;
/// Largest number of simulated market paths.
pub const MAX_RUNS: u32 = 5_000;

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TaxKind {
    #[default]
    Traditional,
    Roth,
    Taxable,
    /// Not money for retirement.
    Excluded,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Sequence {
    #[default]
    TaxableFirst,
    TraditionalFirst,
    Proportional,
    /// Traditional money up to the top of a chosen bracket, then the rest.
    BracketFill,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Earning {
    pub year: i64,
    pub amount: i64,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Coverage {
    /// Assumed to qualify, with a warning when it matters.
    #[default]
    Unknown,
    /// A group plan through current work at an employer with 20 or more.
    Qualifying,
    /// No such plan: Medicare starts at 65 even while working.
    NotQualifying,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PersonPlan {
    pub person_id: String,
    pub birth_month: i64,
    pub retire_age: i64,
    pub longevity_age: i64,
    /// Age in months at which Social Security is claimed.
    pub claim_months: i64,
    /// Age in years at which a survivor benefit would be claimed, 60 to 67.
    pub survivor_claim_age: i64,
    /// Pay per year from part-time work after retiring, and the age it stops.
    pub part_time_income: i64,
    pub part_time_until: i64,
    /// Monthly estimate at full retirement age from an SSA statement. When
    /// present it is used in place of the earnings record.
    pub statement_full_age: i64,
    pub earnings: Vec<Earning>,
    /// Health cover from this job after 65: decides whether Medicare can wait.
    pub coverage_while_working: Coverage,
    /// Covered by the other person's job plan while they work full time.
    pub on_spouse_plan: bool,
    /// A shared copy whose sender left the earnings record out.
    pub earnings_withheld: bool,
    /// Yearly IRA contributions while working.
    pub ira_traditional: i64,
    pub ira_roth: i64,
    /// Disability or substantially equal payments: no early-withdrawal tax.
    pub penalty_exempt: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AccountPlan {
    /// An account on the books, or empty for a balance entered here.
    pub account_id: String,
    pub name: String,
    pub owner: String,
    pub tax: TaxKind,
    /// A 401(k) or 403(b) rather than an IRA.
    pub employer_plan: bool,
    pub balance: i64,
    /// Roth contributions or taxable cost already taxed.
    pub basis: i64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Income {
    pub name: String,
    pub person_id: String,
    pub annual: i64,
    pub from_age: i64,
    pub taxable: bool,
    /// Whether it rises with inflation.
    pub inflates: bool,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Conversion {
    pub from_year: i64,
    pub to_year: i64,
    pub annual: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RetirementPlan {
    pub people: Vec<PersonPlan>,
    pub accounts: Vec<AccountPlan>,
    pub other_income: Vec<Income>,
    /// Household spending per year once retired, in today's dollars.
    pub spending: i64,
    pub survivor_spending_bp: u32,
    pub inflation_bp: i64,
    pub return_before_bp: i64,
    pub return_after_bp: i64,
    pub volatility_bp: i64,
    /// How far the conservative and optimistic returns sit from the expected.
    pub spread_bp: i64,
    /// Saved outside retirement accounts each year while everyone works.
    pub taxable_savings: i64,
    pub sequence: Sequence,
    pub fill_rate_bp: u32,
    pub conversion: Conversion,
    pub ss_cut_bp: u32,
    pub ss_cut_year: i64,
    pub seed: u64,
    pub runs: u32,
    /// Charge Medicare premiums from 65 once no longer working full time.
    pub include_medicare: bool,
    /// Per person per month, today's money: the drug plan, any supplement or
    /// Advantage premium, and health cover between retiring and 65. Not to be
    /// included in spending as well.
    pub part_d_monthly: i64,
    pub supplement_monthly: i64,
    pub before_65_monthly: i64,
    /// How much faster premiums rise than prices.
    pub health_extra_bp: i64,
    /// Ask Medicare to set income-related amounts without the pay that has
    /// stopped (a life-changing event).
    pub new_determination_after_retiring: bool,
}

impl Default for RetirementPlan {
    fn default() -> Self {
        Self {
            people: Vec::new(),
            accounts: Vec::new(),
            other_income: Vec::new(),
            spending: 0,
            survivor_spending_bp: 7_500,
            inflation_bp: 250,
            return_before_bp: 600,
            return_after_bp: 500,
            volatility_bp: 1_200,
            spread_bp: 200,
            taxable_savings: 0,
            sequence: Sequence::TaxableFirst,
            fill_rate_bp: 1_200,
            conversion: Conversion::default(),
            ss_cut_bp: 0,
            ss_cut_year: 0,
            seed: 2027,
            runs: 1_000,
            include_medicare: true,
            part_d_monthly: 0,
            supplement_monthly: 0,
            before_65_monthly: 0,
            health_extra_bp: 200,
            new_determination_after_retiring: false,
        }
    }
}

impl RetirementPlan {
    pub fn validate(&self) -> Result<(), &'static str> {
        let money = |v: i64| (0..=crate::model::MAX_CENTS).contains(&v);
        if self.people.is_empty() || self.people.len() > 2 {
            return Err("Enter retirement settings for one or two adults.");
        }
        for (i, p) in self.people.iter().enumerate() {
            if self.people[..i].iter().any(|o| o.person_id == p.person_id) {
                return Err("Each person can be entered only once.");
            }
            if !(1..=12).contains(&p.birth_month) {
                return Err("Birth month must be 1 to 12.");
            }
            if !(40..=80).contains(&p.retire_age) {
                return Err("Retirement age must be between 40 and 80.");
            }
            if !(p.retire_age..=115).contains(&p.longevity_age) {
                return Err("Plan-to age must be at or after retirement and at most 115.");
            }
            if !(744..=840).contains(&p.claim_months) {
                return Err("Social Security can be claimed from 62 to 70.");
            }
            if !(60..=70).contains(&p.survivor_claim_age) {
                return Err("A survivor benefit is claimed from 60 to 70.");
            }
            if !(money(p.part_time_income)
                && money(p.statement_full_age)
                && money(p.ira_traditional)
                && money(p.ira_roth)
                && p.earnings.iter().all(|e| money(e.amount)))
            {
                return Err("Amounts cannot be negative or implausibly large.");
            }
            if p.earnings.len() > 80
                || p.earnings
                    .iter()
                    .enumerate()
                    .any(|(i, e)| p.earnings[..i].iter().any(|o| o.year == e.year))
            {
                return Err("Enter each earnings year once.");
            }
        }
        for (i, a) in self.accounts.iter().enumerate() {
            if !self.people.iter().any(|p| p.person_id == a.owner) {
                return Err("Each account needs an owner with retirement settings.");
            }
            if !money(a.balance) || !money(a.basis) {
                return Err("Amounts cannot be negative or implausibly large.");
            }
            if !a.account_id.is_empty()
                && self.accounts[..i]
                    .iter()
                    .any(|o| o.account_id == a.account_id)
            {
                return Err("An account on the books can be counted only once.");
            }
        }
        if self
            .other_income
            .iter()
            .any(|o| !money(o.annual) || !self.people.iter().any(|p| p.person_id == o.person_id))
        {
            return Err("Other income needs an amount and a person.");
        }
        if !money(self.spending) || !money(self.taxable_savings) || !money(self.conversion.annual) {
            return Err("Amounts cannot be negative or implausibly large.");
        }
        let rate = |v: i64| (-500..=2_000).contains(&v);
        if !(0..=1_500).contains(&self.inflation_bp)
            || !rate(self.return_before_bp)
            || !rate(self.return_after_bp)
            || !(0..=5_000).contains(&self.volatility_bp)
            || !(0..=1_000).contains(&self.spread_bp)
        {
            return Err("A rate is outside the range the projection accepts.");
        }
        if !money(self.part_d_monthly)
            || !money(self.supplement_monthly)
            || !money(self.before_65_monthly)
            || !(0..=1_000).contains(&self.health_extra_bp)
        {
            return Err("Health premiums or their growth are out of range.");
        }
        if self.survivor_spending_bp > 10_000 || self.ss_cut_bp > 10_000 {
            return Err("A share cannot be more than 100%.");
        }
        if !(1..=MAX_RUNS).contains(&self.runs) {
            return Err("Simulation runs must be between 1 and 5,000.");
        }
        Ok(())
    }
}

/// One year of one path, in 2027 dollars.
#[derive(Clone, Copy, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub year: i64,
    /// Ages at year end; zero once a person is no longer counted.
    pub age_first: i64,
    pub age_second: i64,
    pub spending: i64,
    pub social_security: i64,
    pub other_income: i64,
    pub earned: i64,
    pub contributions: i64,
    pub from_traditional: i64,
    pub from_roth: i64,
    pub from_taxable: i64,
    pub required_distribution: i64,
    pub conversion: i64,
    pub tax: i64,
    pub penalty: i64,
    /// Health and Medicare premiums.
    pub premiums: i64,
    pub shortfall: i64,
    pub traditional: i64,
    pub roth: i64,
    pub taxable: i64,
    pub total: i64,
    /// What a 2027 dollar costs that year, in basis points of 2027.
    pub price_index_bp: i64,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub label: String,
    pub rows: Vec<Row>,
    pub depleted_year: Option<i64>,
    pub total_shortfall: i64,
    pub lifetime_tax: i64,
    pub lifetime_penalty: i64,
    pub lifetime_premiums: i64,
    pub ending: i64,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Band {
    pub year: i64,
    pub low: i64,
    pub median: i64,
    pub high: i64,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MonteCarlo {
    pub runs: u32,
    pub seed: u64,
    /// Share of paths that met every year's spending.
    pub success_bp: u32,
    pub ending_low: i64,
    pub ending_median: i64,
    pub ending_high: i64,
    /// Median year money first ran short, among paths where it did.
    pub median_depletion: Option<i64>,
    /// 10th, 50th and 90th percentile of savings, year by year.
    pub bands: Vec<Band>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimAge {
    pub age: i64,
    pub monthly: i64,
    /// Own benefit collected up to the plan-to age.
    pub lifetime: i64,
    /// Savings left, and unmet spending, in the expected case.
    pub ending: i64,
    pub shortfall: i64,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Benefit {
    pub person_id: String,
    pub name: String,
    pub from_statement: bool,
    pub aime: i64,
    pub pia: i64,
    pub years_counted: usize,
    pub published_formula: bool,
    pub full_age_months: i64,
    pub claim_months: i64,
    pub monthly: i64,
    pub spousal_monthly: i64,
    /// What this person would receive each month if widowed, at the chosen age.
    pub survivor_monthly: i64,
    pub ages: Vec<ClaimAge>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    pub group: &'static str,
    pub label: String,
    pub current: bool,
    pub success_bp: u32,
    pub ending: i64,
    pub depleted_year: Option<i64>,
    pub shortfall: i64,
    pub lifetime_tax: i64,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Analysis {
    pub start_year: i64,
    /// Balances counted, by tax treatment.
    pub traditional: i64,
    pub roth: i64,
    pub taxable: i64,
    pub contributions_first_year: i64,
    pub employer_first_year: i64,
    /// First year with everyone fully retired: need against steady income.
    pub gap_year: Option<i64>,
    pub gap_spending: i64,
    pub gap_income: i64,
    pub expected: Run,
    pub conservative: Run,
    pub optimistic: Run,
    pub stress: Vec<Run>,
    pub monte_carlo: MonteCarlo,
    pub benefits: Vec<Benefit>,
    pub comparisons: Vec<Comparison>,
    pub warnings: Vec<String>,
    pub assumptions: Vec<String>,
    pub provenance: Vec<Provenance>,
    pub not_covered: Vec<String>,
}

// ---------------------------------------------------------------- setup

#[derive(Clone, Copy, Default)]
struct Saving {
    traditional: i64,
    roth: i64,
    employer: i64,
    ira_traditional: i64,
    ira_roth: i64,
}

#[derive(Clone, Copy, Default)]
struct Job {
    wages: i64,
    cafeteria: i64,
}

struct Person<'a> {
    plan: &'a PersonPlan,
    name: String,
    birth_year: i64,
    pay: Job,
    pia: ss::Pia,
    from_statement: bool,
}

impl Person<'_> {
    /// Month count of the claim from year zero.
    fn claim_index(&self, claim_months: i64) -> i64 {
        self.birth_year * 12 + self.plan.birth_month - 1 + claim_months
    }

    fn age(&self, year: i64) -> i64 {
        year - self.birth_year
    }

    fn alive(&self, year: i64) -> bool {
        self.age(year) <= self.plan.longevity_age
    }

    /// Share of the year spent in full-time work.
    fn working(&self, year: i64) -> f64 {
        match self.age(year) {
            a if a < self.plan.retire_age => 1.0,
            a if a == self.plan.retire_age => (self.plan.birth_month - 1) as f64 / 12.0,
            _ => 0.0,
        }
    }

    fn part_time(&self, year: i64) -> f64 {
        let age = self.age(year);
        if self.plan.part_time_income == 0 || age > self.plan.part_time_until {
            return 0.0;
        }
        if age == self.plan.part_time_until {
            let until = (self.plan.birth_month - 1) as f64 / 12.0;
            return (until - self.working(year)).max(0.0);
        }
        1.0 - self.working(year)
    }
}

/// Months of benefits payable in `year` for a claim beginning at `index`.
fn months_paid(index: i64, year: i64) -> i64 {
    (year * 12 + 12 - index).clamp(0, 12)
}

#[derive(Clone, Default)]
struct Year {
    year: i64,
    ages: [i64; 2],
    alive: [bool; 2],
    filing: Filing,
    retired_share: f64,
    wages: [i64; 2],
    part_time: [i64; 2],
    cafeteria: [i64; 2],
    saving: [Saving; 2],
    social_security: i64,
    other_taxable: i64,
    other_free: i64,
    spending: i64,
    extra_savings: i64,
    /// Survivor who takes over the other's accounts this year.
    heir: Option<usize>,
    price_index: f64,
    /// Months this year each person pays Medicare, and pre-65 cover.
    medicare_months: [i64; 2],
    before_65_months: [i64; 2],
}

struct Model<'a> {
    plan: &'a RetirementPlan,
    pack: RulePack,
    rules: RetirementRules,
    people: Vec<Person<'a>>,
    years: Vec<Year>,
    start: Balances,
    /// Income for Medicare before the projection begins.
    prior_income: i64,
}

fn scaled(amount: i64, share: f64) -> i64 {
    (amount as f64 * share).round() as i64
}

fn pays_a_year(job: &crate::model::Job) -> i64 {
    match job.frequency {
        crate::model::Frequency::Weekly => 52,
        crate::model::Frequency::Biweekly => 26,
        crate::model::Frequency::Semimonthly => 24,
        crate::model::Frequency::Monthly => 12,
    }
}

fn yearly_gross(job: &crate::model::Job) -> i64 {
    job.gross_per_pay * pays_a_year(job)
}

/// Deferrals and employer money for one person in one year of work.
fn saving_for(household: &Household, pack: &RulePack, person_id: &str, age: i64) -> Saving {
    let mut out = Saving::default();
    let mut deferred = 0;
    let Some(start) = Date::new(pack.year, 1, 1) else {
        return out;
    };
    let limit = pack.deferral_limit(age);
    for job in household.jobs.iter().filter(|j| j.person_id == person_id) {
        if !matches!(job.plan, Plan::K401 | Plan::B403) {
            continue;
        }
        let cap = (limit - deferred)
            .max(0)
            .min(job.plan_deferral_cap.unwrap_or(i64::MAX));
        let Some(year) = job_year(job, &[], pack, start, cap) else {
            continue;
        };
        // The person's limit holds across employers whatever a payroll does.
        let traditional = year.total(|l| l.traditional).min(cap);
        let roth = year.total(|l| l.roth).min(cap - traditional);
        deferred += traditional + roth;
        let catch_up = (deferred - pack.elective_deferral).clamp(0, traditional + roth);
        let room = (pack.annual_additions - (traditional + roth - catch_up)).max(0);
        let employer = year.total(|l| l.matched + l.employer_other).min(room);
        let after_tax = year.total(|l| l.after_tax).min(room - employer);
        out.traditional += traditional;
        out.roth += roth + after_tax;
        out.employer += employer;
    }
    out
}

#[derive(Clone, Copy, Default)]
struct Own {
    plan: i64,
    ira: i64,
    roth: i64,
    basis: i64,
}

#[derive(Clone, Default)]
struct Balances {
    own: [Own; 2],
    /// Conversions not yet five years old: (year, person, amount left).
    converted: Vec<(i64, usize, i64)>,
    taxable: i64,
    taxable_basis: i64,
}

impl Balances {
    fn traditional(&self) -> i64 {
        self.own.iter().map(|o| o.plan + o.ira).sum()
    }
    fn roth(&self) -> i64 {
        self.own.iter().map(|o| o.roth).sum()
    }
    fn total(&self) -> i64 {
        self.traditional() + self.roth() + self.taxable
    }
    fn unseasoned(&self, person: usize) -> i64 {
        self.converted
            .iter()
            .filter(|c| c.1 == person)
            .map(|c| c.2)
            .sum()
    }
}

// ---------------------------------------------------------------- tax

struct Taxed {
    tax: i64,
    /// Adjusted gross income.
    agi: i64,
}

/// Federal income tax for a year of this projection, using the current
/// forecast's brackets and capital gain rates.
#[allow(clippy::too_many_arguments)]
fn federal_tax(
    pack: &RulePack,
    rules: &RetirementRules,
    filing: Filing,
    year: i64,
    price_index: f64,
    over_65: i64,
    ordinary: i64,
    gains: i64,
    benefits: i64,
) -> Taxed {
    let joint = filing == Filing::Joint;
    // Thresholds the law leaves unindexed lose value every year.
    let fixed = |v: i64| (v as f64 / price_index).round() as i64;
    let (low, high) = match filing {
        Filing::Joint => rules.benefit_tax_joint,
        Filing::Separate => (0, 0),
        _ => rules.benefit_tax_single,
    };
    let (low, high) = (fixed(low), fixed(high));
    let provisional = ordinary + gains + benefits / 2;
    let taxable_benefits = if provisional <= low {
        0
    } else if provisional <= high {
        (benefits / 2).min((provisional - low) / 2)
    } else {
        percent_of(benefits, 8_500)
            .min(percent_of(provisional - high, 8_500) + (benefits / 2).min((high - low) / 2))
    };
    let agi = ordinary + gains + taxable_benefits;
    let married = matches!(filing, Filing::Joint | Filing::Separate);
    let addition = if married {
        rules.age65_married
    } else {
        rules.age65_unmarried
    };
    let mut deduction =
        pack.standard_deduction.get(filing).copied().unwrap_or(0) + addition * over_65;
    if year <= rules.senior_deduction_last_year && filing != Filing::Separate {
        let threshold = fixed(if joint {
            rules.senior_phaseout_joint
        } else {
            rules.senior_phaseout_single
        });
        let each = (fixed(rules.senior_deduction)
            - percent_of((agi - threshold).max(0), rules.senior_phaseout_bp))
        .max(0);
        deduction += each * over_65;
    }
    let taxable = (agi - deduction).max(0);
    let mut tax = income_tax(taxable, gains, filing, pack).unwrap_or(0);
    let niit_threshold = fixed(match filing {
        Filing::Joint => pack.niit_joint,
        Filing::Separate => pack.niit_separate,
        _ => pack.niit_other,
    });
    tax += percent_of(gains.min((agi - niit_threshold).max(0)), pack.niit_rate_bp);
    Taxed { tax, agi }
}

// ---------------------------------------------------------------- one path

#[derive(Clone, Copy, Default)]
struct Drawn {
    traditional: i64,
    roth: i64,
    taxable: i64,
    /// Added to ordinary income and to gains.
    ordinary: i64,
    gains: i64,
    penalised: i64,
}

#[derive(Clone, Copy)]
enum Source {
    Taxable,
    Ira(usize),
    EmployerPlan(usize),
    Roth(usize),
}

impl Model<'_> {
    fn penalty_free(&self, i: usize, year: i64) -> bool {
        let p = &self.people[i];
        let age = p.age(year);
        p.plan.penalty_exempt || age >= 60 || (age == 59 && p.plan.birth_month <= 6)
    }

    /// Leaving an employer in or after the year of turning 55 frees its plan.
    fn plan_free(&self, i: usize, year: i64) -> bool {
        let p = &self.people[i];
        self.penalty_free(i, year) || (p.plan.retire_age >= 55 && p.age(year) >= p.plan.retire_age)
    }

    fn order(&self) -> Vec<Source> {
        let people = 0..self.people.len();
        let traditional: Vec<Source> = people
            .clone()
            .flat_map(|i| [Source::Ira(i), Source::EmployerPlan(i)])
            .collect();
        let roth: Vec<Source> = people.map(Source::Roth).collect();
        match self.plan.sequence {
            Sequence::TraditionalFirst => [traditional, vec![Source::Taxable], roth].concat(),
            _ => [vec![Source::Taxable], traditional, roth].concat(),
        }
    }

    /// Takes up to `want` from one source. With `penalised` false only money
    /// free of the additional tax is taken.
    fn take(
        &self,
        balances: &mut Balances,
        source: Source,
        year: i64,
        want: i64,
        penalised: bool,
        drawn: &mut Drawn,
    ) -> i64 {
        if want <= 0 {
            return 0;
        }
        match source {
            Source::Taxable => {
                let amount = want.min(balances.taxable);
                if amount <= 0 {
                    return 0;
                }
                let basis = (i128::from(balances.taxable_basis) * i128::from(amount)
                    / i128::from(balances.taxable)) as i64;
                balances.taxable -= amount;
                balances.taxable_basis -= basis;
                drawn.taxable += amount;
                drawn.gains += (amount - basis).max(0);
                amount
            }
            Source::Ira(i) | Source::EmployerPlan(i) => {
                let employer = matches!(source, Source::EmployerPlan(_));
                let free = if employer {
                    self.plan_free(i, year)
                } else {
                    self.penalty_free(i, year)
                };
                if !free && !penalised {
                    return 0;
                }
                let own = &mut balances.own[i];
                let pot = if employer {
                    &mut own.plan
                } else {
                    &mut own.ira
                };
                let amount = want.min(*pot).max(0);
                *pot -= amount;
                drawn.traditional += amount;
                drawn.ordinary += amount;
                if !free {
                    drawn.penalised += amount;
                }
                amount
            }
            Source::Roth(i) => {
                let free = self.penalty_free(i, year);
                // Contributions come out first, then conversions oldest first,
                // then earnings.
                let available = if free || penalised {
                    balances.own[i].roth
                } else {
                    let seasoned = balances.own[i].roth - balances.unseasoned(i);
                    balances.own[i].basis.min(seasoned).max(0)
                };
                let amount = want.min(available).max(0);
                let from_basis = amount.min(balances.own[i].basis);
                balances.own[i].basis -= from_basis;
                balances.own[i].roth -= amount;
                let mut rest = amount - from_basis;
                for lot in balances.converted.iter_mut().filter(|c| c.1 == i) {
                    let used = rest.min(lot.2);
                    lot.2 -= used;
                    rest -= used;
                    if !free {
                        drawn.penalised += used;
                    }
                }
                if !free {
                    drawn.penalised += rest;
                    drawn.ordinary += rest;
                }
                drawn.roth += amount;
                amount
            }
        }
    }

    /// Takes `want` in the chosen order, leaving anything that would bear the
    /// additional tax until everything else is gone.
    fn withdraw(&self, balances: &mut Balances, year: i64, want: i64, bracket_room: i64) -> Drawn {
        let mut drawn = Drawn::default();
        let mut left = want;
        let order = self.order();
        match self.plan.sequence {
            Sequence::Proportional => {
                let sizes: Vec<i64> = order
                    .iter()
                    .map(|s| {
                        let mut copy = balances.clone();
                        self.take(&mut copy, *s, year, i64::MAX, false, &mut Drawn::default())
                    })
                    .collect();
                let whole: i64 = sizes.iter().sum();
                if whole > 0 {
                    for (source, size) in order.iter().zip(sizes) {
                        let share =
                            (i128::from(want) * i128::from(size) / i128::from(whole)) as i64;
                        left -= self.take(balances, *source, year, share, false, &mut drawn);
                    }
                }
            }
            Sequence::BracketFill => {
                let mut room = bracket_room;
                for source in &order {
                    if matches!(source, Source::Ira(_) | Source::EmployerPlan(_)) {
                        let got =
                            self.take(balances, *source, year, left.min(room), false, &mut drawn);
                        room -= got;
                        left -= got;
                    }
                }
            }
            _ => {}
        }
        for penalised in [false, true] {
            for source in &order {
                left -= self.take(balances, *source, year, left, penalised, &mut drawn);
            }
        }
        drawn
    }

    /// Ordinary income that still fits under the top of the chosen bracket.
    fn bracket_room(&self, filing: Filing, over_65: i64, ordinary: i64) -> i64 {
        let top = self
            .pack
            .brackets
            .get(filing)
            .and_then(|b| b.iter().find(|(_, rate)| *rate == self.plan.fill_rate_bp))
            .map_or(0, |(top, _)| *top);
        if top == 0 {
            return 0;
        }
        let addition = if filing == Filing::Joint {
            self.rules.age65_married
        } else {
            self.rules.age65_unmarried
        };
        let deduction = self
            .pack
            .standard_deduction
            .get(filing)
            .copied()
            .unwrap_or(0)
            + addition * over_65;
        (top + deduction - ordinary).max(0)
    }

    fn rmd(&self, balances: &mut Balances, y: &Year) -> i64 {
        let mut total = 0;
        for (i, p) in self.people.iter().enumerate() {
            if !y.alive[i] {
                continue;
            }
            let age = y.ages[i];
            let own = &mut balances.own[i];
            // An employer plan can wait while its owner still works there.
            let working = p.working(y.year) >= 1.0;
            let ira = self
                .rules
                .required_distribution(own.ira, p.birth_year, age)
                .min(own.ira);
            let plan = if working {
                0
            } else {
                self.rules
                    .required_distribution(own.plan, p.birth_year, age)
                    .min(own.plan)
            };
            own.ira -= ira;
            own.plan -= plan;
            total += ira + plan;
        }
        total
    }

    /// Walks the balances through the timeline. `returns` gives each year's
    /// return after inflation.
    fn path(&self, returns: &dyn Fn(usize) -> f64, label: &str, keep: bool) -> Run {
        let mut b = self.start.clone();
        let mut out = Run {
            label: label.to_string(),
            ..Run::default()
        };
        let inflation = 1.0 + self.plan.inflation_bp as f64 / 10_000.0;
        let conversion = self.plan.conversion;
        // Adjusted gross income of each year so far, for Medicare.
        let mut incomes: Vec<i64> = Vec::with_capacity(self.years.len());
        for (index, y) in self.years.iter().enumerate() {
            if let Some(heir) = y.heir {
                let other = 1 - heir;
                let gone = b.own[other];
                b.own[other] = Own::default();
                b.own[heir].ira += gone.ira + gone.plan;
                b.own[heir].roth += gone.roth;
                b.own[heir].basis += gone.basis;
                for lot in &mut b.converted {
                    lot.1 = heir;
                }
            }
            b.converted.retain(|c| y.year - c.0 < 5 && c.2 > 0);
            // Cost basis is fixed in the dollars it was paid in.
            if index > 0 {
                b.taxable_basis = (b.taxable_basis as f64 / inflation) as i64;
                for own in &mut b.own {
                    own.basis = (own.basis as f64 / inflation) as i64;
                }
                for lot in &mut b.converted {
                    lot.2 = (lot.2 as f64 / inflation) as i64;
                }
            }

            let rmd = self.rmd(&mut b, y);
            let mut converted = 0;
            if (conversion.from_year..=conversion.to_year).contains(&y.year) {
                for i in 0..self.people.len() {
                    if !y.alive[i] {
                        continue;
                    }
                    let want = conversion.annual - converted;
                    let own = &mut b.own[i];
                    let from_ira = want.min(own.ira).max(0);
                    own.ira -= from_ira;
                    let from_plan = if self.people[i].working(y.year) >= 1.0 {
                        0
                    } else {
                        (want - from_ira).min(own.plan).max(0)
                    };
                    own.plan -= from_plan;
                    own.roth += from_ira + from_plan;
                    if from_ira + from_plan > 0 {
                        b.converted.push((y.year, i, from_ira + from_plan));
                    }
                    converted += from_ira + from_plan;
                }
            }

            let over_65 = (0..self.people.len())
                .filter(|i| y.alive[*i] && y.ages[*i] >= 65)
                .count() as i64;
            let wages: i64 = y.wages.iter().sum();
            let part_time: i64 = y.part_time.iter().sum();
            let pretax: i64 = y
                .saving
                .iter()
                .map(|s| s.traditional + s.ira_traditional)
                .sum();
            let cafeteria: i64 = y.cafeteria.iter().sum();
            let after_tax_saving: i64 = y.saving.iter().map(|s| s.roth + s.ira_roth).sum();
            let ordinary_base =
                (wages + part_time - pretax - cafeteria).max(0) + y.other_taxable + rmd + converted;
            let fica_on = |pay: i64| {
                let pay = pay.max(0);
                percent_of(
                    pay.min(self.pack.social_security_wage_base),
                    self.pack.social_security_rate_bp,
                ) + percent_of(pay, self.rules.medicare_rate_bp)
            };
            let fica: i64 = (0..self.people.len())
                .map(|i| fica_on(y.wages[i] + y.part_time[i] - y.cafeteria[i]))
                .sum();
            let premiums = {
                let lookback = self.rules.medicare.lookback_years;
                let income = if index >= lookback {
                    let then = &self.years[index - lookback];
                    // After work stops, a new determination leaves that pay out.
                    let stopped: i64 = (0..y.wages.len())
                        .filter(|i| self.plan.new_determination_after_retiring && y.wages[*i] == 0)
                        .map(|i| then.wages[i])
                        .sum();
                    (incomes[index - lookback] - stopped).max(0)
                } else {
                    self.prior_income
                };
                let each = self.rules.medicare_monthly(
                    income,
                    y.filing == Filing::Joint,
                    y.filing == Filing::Separate,
                ) + self.plan.part_d_monthly
                    + self.plan.supplement_monthly;
                let medicare: i64 = y.medicare_months.iter().sum::<i64>() * each;
                let before: i64 =
                    y.before_65_months.iter().sum::<i64>() * self.plan.before_65_monthly;
                let growth = 1.0 + self.plan.health_extra_bp as f64 / 10_000.0;
                scaled(medicare + before, growth.powi((y.year - FIRST_YEAR) as i32))
            };
            let taxed = |drawn: &Drawn| {
                federal_tax(
                    &self.pack,
                    &self.rules,
                    y.filing,
                    y.year,
                    y.price_index,
                    over_65,
                    ordinary_base + drawn.ordinary,
                    drawn.gains,
                    y.social_security,
                )
            };
            let tax_of = |drawn: &Drawn| {
                taxed(drawn).tax + percent_of(drawn.penalised, self.rules.early_penalty_bp)
            };
            // While everyone works full time, pay covers life as it is now and
            // only tax the plan itself causes needs finding.
            let working = y.retired_share <= 0.0;
            let inflows =
                wages + part_time + y.social_security + y.other_taxable + y.other_free + rmd;
            let outflows = y.spending + premiums + pretax + cafeteria + after_tax_saving + fica;
            let wages_only = federal_tax(
                &self.pack,
                &self.rules,
                y.filing,
                y.year,
                y.price_index,
                over_65,
                (wages + part_time - pretax - cafeteria).max(0),
                0,
                0,
            )
            .tax;
            // In the year someone stops, the pay from before covered life
            // before, so it is not counted toward retirement spending.
            let used_up = {
                let (mut pay, mut pre, mut kept, mut payroll) = (0, 0, 0, 0);
                for (i, p) in self.people.iter().enumerate() {
                    let share = p.working(y.year);
                    if y.alive[i] && share > 0.0 && share < 1.0 {
                        let s = &y.saving[i];
                        pay += y.wages[i];
                        pre += s.traditional + s.ira_traditional + y.cafeteria[i];
                        kept += s.roth + s.ira_roth;
                        payroll += fica_on(y.wages[i] - y.cafeteria[i]);
                    }
                }
                let tax = federal_tax(
                    &self.pack,
                    &self.rules,
                    y.filing,
                    y.year,
                    y.price_index,
                    over_65,
                    (pay - pre).max(0),
                    0,
                    0,
                )
                .tax;
                (pay - pre - kept - payroll - tax).max(0)
            };
            let need = |tax: i64| {
                if working {
                    tax - wages_only - rmd
                } else {
                    outflows + tax + used_up - inflows
                }
            };
            let room = self.bracket_room(y.filing, over_65, ordinary_base);
            let mut want = need(tax_of(&Drawn::default())).max(0);
            let (mut after, mut drawn) = (b.clone(), Drawn::default());
            for _ in 0..40 {
                after = b.clone();
                drawn = self.withdraw(&mut after, y.year, want, room);
                let next = need(tax_of(&drawn)).max(0);
                if (next - want).abs() <= 100 {
                    break;
                }
                want = next;
            }
            b = after;
            incomes.push(taxed(&drawn).agi);
            let tax_and_penalty = tax_of(&drawn);
            let penalty = percent_of(drawn.penalised, self.rules.early_penalty_bp);
            let got = drawn.traditional + drawn.roth + drawn.taxable;
            let balance = need(tax_and_penalty) - got;
            let shortfall = if balance > 100 { balance } else { 0 };
            // Required distributions and other money not needed are reinvested.
            let surplus = if working {
                (rmd - (tax_and_penalty - wages_only).max(0)).max(0) + y.extra_savings
            } else {
                (-balance).max(0)
            };

            let r = returns(index);
            let grow = |v: i64| ((v as f64) * (1.0 + r)).round().clamp(0.0, 1e16) as i64;
            let half = |v: i64| ((v as f64) * (1.0 + r / 2.0)).round().clamp(0.0, 1e16) as i64;
            for own in &mut b.own {
                own.plan = grow(own.plan);
                own.ira = grow(own.ira);
                own.roth = grow(own.roth);
            }
            b.taxable = grow(b.taxable) + half(surplus);
            b.taxable_basis += surplus;
            let mut contributed = y.extra_savings;
            for (i, s) in y.saving.iter().enumerate() {
                b.own[i].plan += half(s.traditional + s.employer);
                b.own[i].ira += half(s.ira_traditional);
                b.own[i].roth += half(s.roth + s.ira_roth);
                b.own[i].basis += s.roth + s.ira_roth;
                contributed += s.traditional + s.roth + s.employer + s.ira_traditional + s.ira_roth;
            }
            // Earnings cannot leave a basis above what is there.
            for own in &mut b.own {
                own.basis = own.basis.min(own.roth);
            }

            let tax = tax_and_penalty - penalty;
            out.lifetime_tax += if working {
                (tax - wages_only).max(0)
            } else {
                tax
            };
            out.lifetime_penalty += penalty;
            out.lifetime_premiums += premiums;
            out.total_shortfall += shortfall;
            if shortfall > 0 && out.depleted_year.is_none() {
                out.depleted_year = Some(y.year);
            }
            if keep {
                out.rows.push(Row {
                    year: y.year,
                    age_first: if y.alive[0] { y.ages[0] } else { 0 },
                    age_second: if y.alive[1] { y.ages[1] } else { 0 },
                    spending: y.spending,
                    social_security: y.social_security,
                    other_income: y.other_taxable + y.other_free,
                    earned: wages + part_time,
                    contributions: contributed,
                    from_traditional: drawn.traditional + rmd,
                    from_roth: drawn.roth,
                    from_taxable: drawn.taxable,
                    required_distribution: rmd,
                    conversion: converted,
                    tax,
                    penalty,
                    premiums,
                    shortfall,
                    traditional: b.traditional(),
                    roth: b.roth(),
                    taxable: b.taxable,
                    total: b.total(),
                    price_index_bp: (y.price_index * 10_000.0).round() as i64,
                });
            }
        }
        out.ending = b.total();
        out
    }

    /// The return after inflation for a nominal return.
    fn real(&self, nominal_bp: f64) -> f64 {
        (1.0 + nominal_bp / 10_000.0) / (1.0 + self.plan.inflation_bp as f64 / 10_000.0) - 1.0
    }

    fn nominal_bp(&self, index: usize) -> f64 {
        if self.years[index].retired_share > 0.0 {
            self.plan.return_after_bp as f64
        } else {
            self.plan.return_before_bp as f64
        }
    }

    fn steady(&self, shift_bp: i64, label: &str, keep: bool) -> Run {
        self.path(
            &|i| self.real(self.nominal_bp(i) + shift_bp as f64),
            label,
            keep,
        )
    }

    /// A crash of 20% then 10% starting `after` years into retirement.
    fn downturn(&self, after: usize, label: &str) -> Run {
        let first = self
            .years
            .iter()
            .position(|y| y.retired_share > 0.0)
            .unwrap_or(0)
            + after;
        self.path(
            &|i| {
                if i == first {
                    self.real(-2_000.0)
                } else if i == first + 1 {
                    self.real(-1_000.0)
                } else {
                    self.real(self.nominal_bp(i))
                }
            },
            label,
            true,
        )
    }

    fn monte_carlo(&self, runs: u32, seed: u64) -> MonteCarlo {
        let count = self.years.len();
        let mut endings = Vec::with_capacity(runs as usize);
        let mut totals: Vec<Vec<i64>> = vec![Vec::with_capacity(runs as usize); count];
        let mut depleted = Vec::new();
        for run in 0..runs {
            // Each path has its own stream, so comparisons meet the same markets.
            let mut rng = Rng::new(seed, u64::from(run));
            let draws: Vec<f64> = (0..count).map(|_| rng.normal()).collect();
            let result = self.path(
                &|i| {
                    let nominal = self.nominal_bp(i) + draws[i] * self.plan.volatility_bp as f64;
                    self.real(nominal.max(-9_000.0))
                },
                "",
                true,
            );
            for (slot, row) in totals.iter_mut().zip(&result.rows) {
                slot.push(row.total);
            }
            endings.push(result.ending);
            if let Some(year) = result.depleted_year {
                depleted.push(year);
            }
        }
        let met = runs as usize - depleted.len();
        endings.sort_unstable();
        depleted.sort_unstable();
        let at = |v: &[i64], percent: usize| {
            v.get((v.len().saturating_sub(1)) * percent / 100)
                .copied()
                .unwrap_or(0)
        };
        MonteCarlo {
            runs,
            seed,
            success_bp: (met as u64 * 10_000 / u64::from(runs.max(1))) as u32,
            ending_low: at(&endings, 10),
            ending_median: at(&endings, 50),
            ending_high: at(&endings, 90),
            median_depletion: (!depleted.is_empty()).then(|| at(&depleted, 50)),
            bands: totals
                .into_iter()
                .zip(&self.years)
                .map(|(mut v, y)| {
                    v.sort_unstable();
                    Band {
                        year: y.year,
                        low: at(&v, 10),
                        median: at(&v, 50),
                        high: at(&v, 90),
                    }
                })
                .collect(),
        }
    }
}

/// SplitMix64 with Box-Muller: the same seed gives the same paths.
struct Rng(u64);

impl Rng {
    fn new(seed: u64, stream: u64) -> Self {
        let mut mix = Rng(seed);
        let base = mix.next();
        Rng(base ^ stream.wrapping_mul(0xD1B5_4A32_D192_ED03))
    }

    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// Uniform in (0, 1].
    fn unit(&mut self) -> f64 {
        ((self.next() >> 11) + 1) as f64 / (1u64 << 53) as f64
    }

    fn normal(&mut self) -> f64 {
        let (a, b) = (self.unit(), self.unit());
        (-2.0 * a.ln()).sqrt() * (std::f64::consts::TAU * b).cos()
    }
}

// ---------------------------------------------------------------- building

fn build<'a>(
    household: &Household,
    plan: &'a RetirementPlan,
    balances: &HashMap<String, i64>,
    today: Date,
    warnings: &mut Vec<String>,
) -> Result<Model<'a>, String> {
    plan.validate().map_err(str::to_string)?;
    let pack = pack_for(FIRST_YEAR).ok_or("No tax rules for the first projection year.")?;
    let rules = RetirementRules::load().ok_or("The retirement rules could not be read.")?;
    let filing = household.preferences.filing;
    if filing == Filing::Unset {
        return Err("Set the tax filing status on the Tax forecast screen first.".into());
    }
    let start_year = today.year().max(FIRST_YEAR);
    let on = Date::new(start_year, 1, 1).unwrap_or(today);
    let household = run_rate(household, on.max(today), &[]);

    let mut people = Vec::new();
    for p in &plan.people {
        let person = household
            .people
            .iter()
            .find(|h| h.id == p.person_id)
            .ok_or("A person in the retirement settings no longer exists.")?;
        if !(1900..=start_year - 16).contains(&person.birth_year) {
            return Err(format!("Enter a birth year for {}.", person.name));
        }
        let mut pay = Job::default();
        for job in household.jobs.iter().filter(|j| j.person_id == p.person_id) {
            let count = pays_a_year(job);
            pay.wages += job.gross_per_pay * count;
            pay.cafeteria +=
                (job.hsa_per_pay + job.health_fsa_per_pay + job.dependent_care_per_pay) * count;
        }
        let pia = if p.statement_full_age > 0 {
            ss::Pia {
                pia: p.statement_full_age,
                published_formula: true,
                ..ss::Pia::default()
            }
        } else {
            let mut record: Vec<(i64, i64)> =
                p.earnings.iter().map(|e| (e.year, e.amount)).collect();
            // Current pay is assumed to continue, in today's wage level.
            let last = record.iter().map(|r| r.0).max().unwrap_or(start_year - 1);
            for year in (last + 1)..=(person.birth_year + p.retire_age) {
                let share = if year == person.birth_year + p.retire_age {
                    (p.birth_month - 1) as f64 / 12.0
                } else {
                    1.0
                };
                record.push((year, scaled(pay.wages - pay.cafeteria, share)));
            }
            ss::primary_insurance(&record, person.birth_year, &rules)
        };
        if pia.pia == 0 {
            warnings.push(format!(
                "No Social Security is included for {}: enter earnings or a statement estimate.",
                person.name
            ));
        } else if p.statement_full_age == 0 && pia.years_counted < 35 {
            warnings.push(format!(
                "{}'s estimate counts {} of 35 years. Missing years count as zero, so enter the full record from the SSA statement.",
                person.name, pia.years_counted
            ));
        }
        if p.earnings_withheld && p.statement_full_age == 0 {
            warnings.push(format!(
                "The sender did not include {}'s earnings record, so their Social Security estimate is far too low or missing.",
                person.name
            ));
        }
        if plan.include_medicare
            && p.retire_age > 65
            && p.coverage_while_working == Coverage::Unknown
        {
            warnings.push(format!(
                "{} is planned to work past 65. Medicare is assumed to wait, which needs a group plan through current work at an employer with 20 or more people. Confirm the coverage; COBRA and retiree plans do not count, and HSA contributions must stop once Medicare begins.",
                person.name
            ));
        }
        if p.statement_full_age > 0 {
            warnings.push(format!(
                "{}'s statement estimate usually assumes work continues to the claim. Retiring earlier can lower it.",
                person.name
            ));
        }
        people.push(Person {
            plan: p,
            name: person.name.clone(),
            birth_year: person.birth_year,
            pay,
            pia,
            from_statement: p.statement_full_age > 0,
        });
    }

    let mut start = Balances::default();
    for a in &plan.accounts {
        if a.tax == TaxKind::Excluded {
            continue;
        }
        let Some(i) = people.iter().position(|p| p.plan.person_id == a.owner) else {
            continue;
        };
        let value = if a.account_id.is_empty() {
            a.balance
        } else {
            match balances.get(&a.account_id) {
                Some(v) => (*v).max(0),
                None => {
                    warnings.push(format!(
                        "{} is no longer on the books and was left out.",
                        a.name
                    ));
                    continue;
                }
            }
        };
        match a.tax {
            TaxKind::Traditional if a.employer_plan => start.own[i].plan += value,
            TaxKind::Traditional => start.own[i].ira += value,
            TaxKind::Roth => {
                start.own[i].roth += value;
                start.own[i].basis += a.basis.min(value);
            }
            TaxKind::Taxable => {
                start.taxable += value;
                if a.basis == 0 {
                    start.taxable_basis += value;
                    warnings.push(format!(
                        "No cost basis for {}: its current value is treated as already taxed.",
                        a.name
                    ));
                } else {
                    start.taxable_basis += a.basis;
                }
            }
            TaxKind::Excluded => {}
        }
    }

    let end_year = people
        .iter()
        .map(|p| p.birth_year + p.plan.longevity_age)
        .max()
        .unwrap_or(start_year);
    if end_year < start_year {
        return Err("The plan-to age has already passed.".into());
    }
    let mut model = Model {
        plan,
        pack,
        rules,
        people,
        years: Vec::new(),
        start,
        prior_income: household
            .tax
            .prior_year_agi
            .unwrap_or_else(|| household.jobs.iter().map(yearly_gross).sum()),
    };
    model.years = timeline(&model, &household, filing, start_year, end_year);
    Ok(model)
}

fn timeline(
    m: &Model<'_>,
    household: &Household,
    filing: Filing,
    start_year: i64,
    end_year: i64,
) -> Vec<Year> {
    let plan = m.plan;
    let inflation = 1.0 + plan.inflation_bp as f64 / 10_000.0;
    let mut withheld_months = [0i64; 2];
    let mut out = Vec::new();
    for year in start_year..=end_year {
        let mut y = Year {
            year,
            filing,
            price_index: inflation.powi((year - FIRST_YEAR) as i32),
            ..Year::default()
        };
        for (i, p) in m.people.iter().enumerate() {
            y.ages[i] = p.age(year);
            y.alive[i] = p.alive(year);
        }
        let living = y.alive.iter().filter(|a| **a).count();
        if living == 0 {
            break;
        }
        let widowed = m.people.len() == 2 && living == 1;
        if widowed {
            let survivor = usize::from(!y.alive[0]);
            y.heir = Some(survivor);
            if filing == Filing::Joint {
                y.filing = Filing::Single;
            }
        }
        for (i, p) in m.people.iter().enumerate() {
            if !y.alive[i] {
                continue;
            }
            let working = p.working(year);
            y.wages[i] = scaled(p.pay.wages, working);
            y.cafeteria[i] = scaled(p.pay.cafeteria, working);
            y.part_time[i] = scaled(p.plan.part_time_income, p.part_time(year));
            y.retired_share = y.retired_share.max(1.0 - working);
            if plan.include_medicare {
                // Months from the month of the 65th birthday, not working.
                let turned = match y.ages[i] {
                    a if a > 65 => 12,
                    65 => 13 - p.plan.birth_month,
                    _ => 0,
                };
                let own_free = scaled(12, 1.0 - working);
                // Not covered by any current job's plan.
                let other = m.people.get(1 - i).filter(|_| m.people.len() == 2);
                let free = match other {
                    Some(o) if p.plan.on_spouse_plan && o.alive(year) => {
                        own_free.min(scaled(12, 1.0 - o.working(year)))
                    }
                    _ => own_free,
                };
                y.medicare_months[i] = if p.plan.coverage_while_working == Coverage::NotQualifying {
                    turned
                } else {
                    turned.min(free)
                };
                y.before_65_months[i] = free.min(12 - turned);
            }
            if working > 0.0 {
                let s = saving_for(household, &m.pack, &p.plan.person_id, y.ages[i]);
                let catch_up = if y.ages[i] >= 50 {
                    m.pack.ira_catch_up
                } else {
                    0
                };
                let room = m.pack.ira_limit + catch_up;
                let ira_traditional = p.plan.ira_traditional.min(room);
                y.saving[i] = Saving {
                    traditional: scaled(s.traditional, working),
                    roth: scaled(s.roth, working),
                    employer: scaled(s.employer, working),
                    ira_traditional: scaled(ira_traditional, working),
                    ira_roth: scaled(p.plan.ira_roth.min(room - ira_traditional), working),
                };
            }
        }
        y.extra_savings = if y.retired_share <= 0.0 {
            plan.taxable_savings
        } else {
            0
        };
        let survivor_share = if widowed {
            f64::from(plan.survivor_spending_bp) / 10_000.0
        } else {
            1.0
        };
        y.spending = scaled(plan.spending, y.retired_share * survivor_share);

        // Social Security.
        let claim: Vec<i64> = m.people.iter().map(|p| p.plan.claim_months).collect();
        for (i, p) in m.people.iter().enumerate() {
            if !y.alive[i] {
                continue;
            }
            let fra = ss::full_retirement_months(p.birth_year);
            // At full retirement age, months lost to the earnings test are
            // given back by treating the claim as that much later.
            let reached = (year - p.birth_year) * 12 + 12 - p.plan.birth_month >= fra;
            let effective = if reached {
                (claim[i] + withheld_months[i]).min(fra.max(claim[i]))
            } else {
                claim[i]
            };
            let own_monthly = ss::retirement_benefit(p.pia.pia, p.birth_year, effective);
            let own_months = months_paid(p.claim_index(claim[i]), year);
            let mut amount = own_monthly * own_months;
            if m.people.len() == 2 {
                let other = &m.people[1 - i];
                if y.alive[1 - i] {
                    // A spouse's benefit needs both to have claimed.
                    let from = p.claim_index(claim[i]).max(other.claim_index(claim[1 - i]));
                    let entitled = from - (p.birth_year * 12 + p.plan.birth_month - 1);
                    let excess = ss::spousal_excess(
                        other.pia.pia,
                        p.pia.pia,
                        ss::retirement_benefit(p.pia.pia, p.birth_year, claim[i]),
                        p.birth_year,
                        entitled,
                    );
                    amount += excess * months_paid(from, year);
                } else {
                    let death_year = other.birth_year + other.plan.longevity_age;
                    let age_at_death = (death_year - p.birth_year) * 12 + 12 - p.plan.birth_month;
                    let at = (p.plan.survivor_claim_age * 12).max(age_at_death + 1);
                    let died = other.plan.longevity_age * 12;
                    let claimed = (claim[1 - i] <= died).then_some(claim[1 - i]);
                    let survivor = ss::survivor_benefit(
                        other.pia.pia,
                        other.birth_year,
                        claimed,
                        died,
                        p.birth_year,
                        at,
                    );
                    let months = months_paid(p.claim_index(at), year);
                    amount +=
                        (survivor - if own_months > 0 { own_monthly } else { 0 }).max(0) * months;
                }
            }
            if plan.ss_cut_year > 0 && year >= plan.ss_cut_year {
                amount -= percent_of(amount, plan.ss_cut_bp);
            }
            let earned = y.wages[i] + y.part_time[i];
            let age_months_start = (year - p.birth_year) * 12 - (p.plan.birth_month - 1);
            if amount > 0 && age_months_start < fra {
                let reaches = age_months_start + 12 > fra;
                let held = ss::earnings_withheld(amount, earned, reaches, &m.rules);
                if held > 0 && own_monthly > 0 {
                    withheld_months[i] += (held / own_monthly).min(12);
                }
                amount -= held;
            }
            y.social_security += amount;
        }

        for income in &plan.other_income {
            let Some(i) = m
                .people
                .iter()
                .position(|p| p.plan.person_id == income.person_id)
            else {
                continue;
            };
            if !y.alive[i] || y.ages[i] < income.from_age {
                continue;
            }
            let amount = if income.inflates {
                income.annual
            } else {
                scaled(income.annual, 1.0 / y.price_index)
            };
            if income.taxable {
                y.other_taxable += amount;
            } else {
                y.other_free += amount;
            }
        }
        out.push(y);
    }
    out
}

fn compare(
    household: &Household,
    plan: &RetirementPlan,
    balances: &HashMap<String, i64>,
    today: Date,
    group: &'static str,
    label: String,
    current: bool,
) -> Option<Comparison> {
    let model = build(household, plan, balances, today, &mut Vec::new()).ok()?;
    let steady = model.steady(0, "", false);
    let simulated = model.monte_carlo(plan.runs, plan.seed);
    Some(Comparison {
        group,
        label,
        current,
        success_bp: simulated.success_bp,
        ending: steady.ending,
        depleted_year: steady.depleted_year,
        shortfall: steady.total_shortfall,
        lifetime_tax: steady.lifetime_tax,
    })
}

/// Retirement dates, contribution strategies, withdrawal orders and claiming
/// ages against the plan as entered, all facing the same simulated markets.
fn comparisons(
    household: &Household,
    plan: &RetirementPlan,
    balances: &HashMap<String, i64>,
    today: Date,
) -> Vec<Comparison> {
    let mut tried = Vec::new();
    let mut add = |h: &Household, p: &RetirementPlan, group, label: String, current: bool| {
        tried.push((h.clone(), p.clone(), group, label, current));
    };
    for shift in [-3, -1, 0, 1, 3] {
        let mut p = plan.clone();
        for person in &mut p.people {
            person.retire_age += shift;
        }
        let label = match shift {
            0 => "Retire as entered".to_string(),
            -1 => "Retire 1 year earlier".into(),
            1 => "Retire 1 year later".into(),
            s if s < 0 => format!("Retire {} years earlier", -s),
            s => format!("Retire {s} years later"),
        };
        add(household, &p, "Retirement date", label, shift == 0);
    }

    add(household, plan, "Contributions", "As elected".into(), true);
    for (extra, label) in [
        (200, "2% more of pay, traditional"),
        (500, "5% more of pay, traditional"),
    ] {
        let mut h = household.clone();
        for job in &mut h.jobs {
            job.traditional_bp += extra;
            for change in &mut job.changes {
                change.traditional_bp += extra;
            }
        }
        add(&h, plan, "Contributions", label.into(), false);
    }
    for (to_roth, label) in [
        (true, "Same rate, all Roth"),
        (false, "Same rate, all traditional"),
    ] {
        let mut h = household.clone();
        let shift = |traditional: &mut u32, roth: &mut u32| {
            let both = *traditional + *roth;
            (*traditional, *roth) = if to_roth { (0, both) } else { (both, 0) };
        };
        for job in &mut h.jobs {
            shift(&mut job.traditional_bp, &mut job.roth_bp);
            for change in &mut job.changes {
                shift(&mut change.traditional_bp, &mut change.roth_bp);
            }
        }
        add(&h, plan, "Contributions", label.into(), false);
    }

    for (sequence, label) in [
        (
            Sequence::TaxableFirst,
            "Taxable, then traditional, then Roth",
        ),
        (
            Sequence::TraditionalFirst,
            "Traditional, then taxable, then Roth",
        ),
        (Sequence::Proportional, "Proportionally from all"),
        (Sequence::BracketFill, "Fill a low bracket with traditional"),
    ] {
        let p = RetirementPlan {
            sequence,
            ..plan.clone()
        };
        add(
            household,
            &p,
            "Withdrawal order",
            label.into(),
            sequence == plan.sequence,
        );
    }

    let none = RetirementPlan {
        conversion: Conversion::default(),
        ..plan.clone()
    };
    let chosen = plan.conversion.annual > 0;
    add(
        household,
        &none,
        "Roth conversion",
        "No conversions".into(),
        !chosen,
    );
    if chosen {
        add(
            household,
            plan,
            "Roth conversion",
            "As entered".into(),
            true,
        );
    } else if let Some(last) = plan
        .people
        .iter()
        .filter_map(|p| {
            let born = household.people.iter().find(|h| h.id == p.person_id)?;
            Some((born.birth_year + p.retire_age + 1, born.birth_year + 72))
        })
        .min()
    {
        for annual in [2_000_000, 5_000_000] {
            let p = RetirementPlan {
                conversion: Conversion {
                    from_year: last.0,
                    to_year: last.1,
                    annual,
                },
                ..plan.clone()
            };
            let label = format!(
                "Convert {} a year, {} to {}",
                crate::dollars(annual),
                last.0,
                last.1
            );
            add(household, &p, "Roth conversion", label, false);
        }
    }

    for (months, label) in [
        (Some(744), "Everyone claims at 62"),
        (None, "As entered"),
        (Some(840), "Everyone claims at 70"),
    ] {
        let mut p = plan.clone();
        if let Some(months) = months {
            for person in &mut p.people {
                person.claim_months = months;
            }
        }
        add(
            household,
            &p,
            "Social Security claiming",
            label.into(),
            months.is_none(),
        );
    }
    // WebAssembly in a browser has no threads: run the same simulations in turn.
    #[cfg(target_arch = "wasm32")]
    return tried
        .into_iter()
        .filter_map(|(h, p, group, label, current)| {
            compare(&h, &p, balances, today, group, label, current)
        })
        .collect();
    // Each is a full simulation of its own, so they run side by side.
    #[cfg(not(target_arch = "wasm32"))]
    std::thread::scope(|scope| {
        let running: Vec<_> = tried
            .into_iter()
            .map(|(h, p, group, label, current)| {
                scope.spawn(move || compare(&h, &p, balances, today, group, label, current))
            })
            .collect();
        running
            .into_iter()
            .filter_map(|r| r.join().ok().flatten())
            .collect()
    })
}

fn benefits(
    household: &Household,
    plan: &RetirementPlan,
    balances: &HashMap<String, i64>,
    today: Date,
    model: &Model<'_>,
) -> Vec<Benefit> {
    let mut out = Vec::new();
    for (i, p) in model.people.iter().enumerate() {
        let monthly = ss::retirement_benefit(p.pia.pia, p.birth_year, p.plan.claim_months);
        let mut b = Benefit {
            person_id: p.plan.person_id.clone(),
            name: p.name.clone(),
            from_statement: p.from_statement,
            aime: p.pia.aime,
            pia: p.pia.pia,
            years_counted: p.pia.years_counted,
            published_formula: p.pia.published_formula,
            full_age_months: ss::full_retirement_months(p.birth_year),
            claim_months: p.plan.claim_months,
            monthly,
            ..Benefit::default()
        };
        if model.people.len() == 2 {
            let other = &model.people[1 - i];
            let from = p
                .claim_index(p.plan.claim_months)
                .max(other.claim_index(other.plan.claim_months));
            b.spousal_monthly = ss::spousal_excess(
                other.pia.pia,
                p.pia.pia,
                monthly,
                p.birth_year,
                from - (p.birth_year * 12 + p.plan.birth_month - 1),
            );
            let died = other.plan.longevity_age * 12;
            let survivor = ss::survivor_benefit(
                other.pia.pia,
                other.birth_year,
                (other.plan.claim_months <= died).then_some(other.plan.claim_months),
                died,
                p.birth_year,
                p.plan.survivor_claim_age * 12,
            );
            b.survivor_monthly = survivor.max(monthly);
        }
        for age in 62..=70 {
            let mut other = plan.clone();
            other.people[i].claim_months = age * 12;
            let Ok(changed) = build(household, &other, balances, today, &mut Vec::new()) else {
                continue;
            };
            let run = changed.steady(0, "", false);
            let amount = ss::retirement_benefit(p.pia.pia, p.birth_year, age * 12);
            b.ages.push(ClaimAge {
                age,
                monthly: amount,
                lifetime: amount * (p.plan.longevity_age - age).max(0) * 12,
                ending: run.ending,
                shortfall: run.total_shortfall,
            });
        }
        out.push(b);
    }
    out
}

/// The whole retirement analysis. `balances` holds today's value of each
/// account on the books.
pub fn analyze(
    household: &Household,
    plan: &RetirementPlan,
    balances: &HashMap<String, i64>,
    today: Date,
) -> Result<Analysis, String> {
    let mut warnings = Vec::new();
    let model = build(household, plan, balances, today, &mut warnings)?;
    let expected = model.steady(0, "Expected", true);
    if plan.spending == 0 {
        warnings.push("Enter yearly retirement spending; with none, nothing is withdrawn.".into());
    }
    if household.jobs.iter().any(|j| j.plan == Plan::Other) {
        warnings.push(
            "Contributions to 457(b), SIMPLE and other unchecked plans are not projected.".into(),
        );
    }
    let gap = model
        .years
        .iter()
        .position(|y| {
            (0..model.people.len()).all(|i| !y.alive[i] || model.people[i].working(y.year) == 0.0)
        })
        .and_then(|i| expected.rows.get(i));
    let first = model.years.first().cloned().unwrap_or_default();
    let spread = plan.spread_bp;
    let percent = |bp: i64| format!("{:.2}%", bp as f64 / 100.0);
    let assumptions = vec![
        format!("All amounts are in {FIRST_YEAR} dollars; inflation {} a year.", percent(plan.inflation_bp)),
        format!(
            "Returns before inflation: {} while working, {} in retirement; conservative and optimistic are {} lower and higher.",
            percent(plan.return_before_bp),
            percent(plan.return_after_bp),
            percent(spread)
        ),
        format!(
            "Simulated returns are normally distributed with a spread of {}, independent from year to year. Real markets are not.",
            percent(plan.volatility_bp)
        ),
        "Success means every year's spending was met. It is not a promise.".into(),
        "Spending, pay and tax law are held at today's levels in real terms; no raises.".into(),
        "Withdrawals happen at the start of a year and contributions mid-year. Benefits start the month of the claiming age.".into(),
        "Required distributions are taken in the year they are first due.".into(),
        "Employer contributions are treated as fully vested and as traditional money.".into(),
        "A Roth workplace balance is treated like a Roth IRA rolled over long enough ago.".into(),
        if plan.include_medicare {
            format!(
                "Medicare Part B and income-related amounts are charged from 65 when no current job's plan covers the person, rising {} a year faster than prices, on income from two years earlier{}. Enrolment is assumed in time (eight months after job cover ends), so no late penalty.",
                percent(plan.health_extra_bp),
                if plan.new_determination_after_retiring {
                    ", less pay that has since stopped"
                } else {
                    ""
                }
            )
        } else {
            "Medicare and health premiums are left out.".into()
        },
    ];
    Ok(Analysis {
        start_year: first.year,
        traditional: model.start.traditional(),
        roth: model.start.roth(),
        taxable: model.start.taxable,
        contributions_first_year: first
            .saving
            .iter()
            .map(|s| s.traditional + s.roth + s.ira_traditional + s.ira_roth)
            .sum(),
        employer_first_year: first.saving.iter().map(|s| s.employer).sum(),
        gap_year: gap.map(|r| r.year),
        gap_spending: gap.map_or(0, |r| r.spending),
        gap_income: gap.map_or(0, |r| r.social_security + r.other_income + r.earned),
        conservative: model.steady(-spread, "Conservative", true),
        optimistic: model.steady(spread, "Optimistic", true),
        stress: vec![
            model.downturn(0, "Downturn as retirement starts"),
            model.downturn(10, "Same downturn ten years in"),
        ],
        monte_carlo: model.monte_carlo(plan.runs, plan.seed),
        benefits: benefits(household, plan, balances, today, &model),
        comparisons: comparisons(household, plan, balances, today),
        expected,
        warnings,
        assumptions,
        provenance: model.rules.provenance.clone(),
        not_covered: model.rules.not_covered.clone(),
    })
}

#[cfg(test)]
#[path = "retirement_tests.rs"]
mod tests;
