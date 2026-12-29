//! Records entered by the household. Money is integer cents; percentages are
//! basis points (1% = 100).

use crate::date::Date;
use serde::{Deserialize, Serialize};

pub(crate) const MAX_CENTS: i64 = 100_000_000_000;

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Coverage {
    #[default]
    None,
    SelfOnly,
    Family,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Person {
    pub id: String,
    pub name: String,
    pub birth_year: i64,
    pub hsa_coverage: Coverage,
    /// Months of HSA eligibility in the year. Unknown is not twelve.
    pub hsa_months: Option<u32>,
    /// Put into IRAs for the year, outside payroll.
    pub traditional_ira: i64,
    pub roth_ira: i64,
}

/// A raise or a new election from a date on.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct PayChange {
    pub from: String,
    pub gross_per_pay: i64,
    pub traditional_bp: u32,
    pub roth_bp: u32,
    /// Take-home after the change: typed by the owner, or estimated.
    pub take_home_per_pay: Option<i64>,
    pub take_home_estimated: bool,
}

/// Share of employer money owned after this many full years of service.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct VestStep {
    pub years: u32,
    pub percent_bp: u32,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Frequency {
    Weekly,
    #[default]
    Biweekly,
    Semimonthly,
    Monthly,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Plan {
    #[default]
    None,
    K401,
    B403,
    /// 457(b), SIMPLE and other plans this version does not check.
    Other,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Tri {
    #[default]
    Unknown,
    Yes,
    No,
}

/// Whether this employer shares a plan limit with the person's other employers.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Relation {
    #[default]
    Unknown,
    Unrelated,
    Related,
}

/// Employer pays `rate_bp` of deferrals, for the slice of pay up to `up_to_bp`.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct MatchTier {
    pub rate_bp: u32,
    pub up_to_bp: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Job {
    pub id: String,
    pub person_id: String,
    pub employer: String,
    pub frequency: Frequency,
    /// First pay date at this job in or before the year; later dates follow it.
    pub first_pay_date: String,
    /// Semi-monthly only: the other day of the month (31 means month end).
    pub second_day: Option<u32>,
    pub end_date: Option<String>,
    pub gross_per_pay: i64,
    pub plan: Plan,
    pub traditional_bp: u32,
    pub roth_bp: u32,
    pub after_tax_bp: u32,
    pub match_tiers: Vec<MatchTier>,
    pub true_up: Tri,
    pub nonelective_bp: u32,
    /// The plan's own cap on this employee's deferrals for the year.
    pub plan_deferral_cap: Option<i64>,
    /// Payroll stops this job's deferrals at the annual limit.
    pub stops_at_limit: bool,
    pub relation: Relation,
    pub prior_year_wages: Option<i64>,
    pub hsa_per_pay: i64,
    pub employer_hsa_per_pay: i64,
    pub health_fsa_per_pay: i64,
    pub health_fsa_limit: Option<i64>,
    pub dependent_care_per_pay: i64,
    pub funds_tax_reserve: bool,
    /// Its pay is left out of baseline income.
    pub supplemental: bool,
    pub changes: Vec<PayChange>,
    pub hire_date: Option<String>,
    /// Empty means the schedule has not been entered.
    pub vesting: Vec<VestStep>,
    /// Two-letter state where the work is done; empty means the state of residence.
    pub work_state: String,
    pub wa_cares_exempt: bool,
    /// Used until a paystub is entered: given by the owner, or estimated.
    pub take_home_per_pay: Option<i64>,
    pub take_home_estimated: bool,
}

impl Default for Job {
    fn default() -> Self {
        Self {
            id: String::new(),
            person_id: String::new(),
            employer: String::new(),
            frequency: Frequency::default(),
            first_pay_date: String::new(),
            second_day: None,
            end_date: None,
            gross_per_pay: 0,
            plan: Plan::default(),
            traditional_bp: 0,
            roth_bp: 0,
            after_tax_bp: 0,
            match_tiers: Vec::new(),
            true_up: Tri::default(),
            nonelective_bp: 0,
            plan_deferral_cap: None,
            stops_at_limit: false,
            relation: Relation::default(),
            prior_year_wages: None,
            hsa_per_pay: 0,
            employer_hsa_per_pay: 0,
            health_fsa_per_pay: 0,
            health_fsa_limit: None,
            dependent_care_per_pay: 0,
            funds_tax_reserve: true,
            supplemental: false,
            changes: Vec::new(),
            hire_date: None,
            vesting: Vec::new(),
            work_state: String::new(),
            wa_cares_exempt: false,
            take_home_per_pay: None,
            take_home_estimated: false,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PayKind {
    #[default]
    Regular,
    Bonus,
    /// Year-to-date totals up to the pay date, for starting mid-year.
    Summary,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Paycheck {
    pub id: String,
    pub job_id: String,
    pub pay_date: String,
    pub kind: PayKind,
    pub gross: i64,
    pub federal_tax: i64,
    pub social_security_tax: i64,
    pub medicare_tax: i64,
    pub state_tax: i64,
    pub traditional: i64,
    pub roth: i64,
    pub after_tax: i64,
    pub employer_match: i64,
    pub employer_other: i64,
    pub hsa: i64,
    pub employer_hsa: i64,
    pub health_fsa: i64,
    pub dependent_care: i64,
    pub other_pretax: i64,
    pub other_posttax: i64,
    pub net: Option<i64>,
    pub wa_paid_leave: i64,
    pub wa_cares: i64,
}

impl Paycheck {
    fn deductions(&self) -> i64 {
        [
            self.federal_tax,
            self.social_security_tax,
            self.medicare_tax,
            self.state_tax,
            self.traditional,
            self.roth,
            self.after_tax,
            self.hsa,
            self.health_fsa,
            self.dependent_care,
            self.other_pretax,
            self.other_posttax,
            self.wa_paid_leave,
            self.wa_cares,
        ]
        .iter()
        .sum()
    }

    /// The entered net, else gross less every deduction entered.
    pub fn take_home(&self) -> i64 {
        self.net.unwrap_or_else(|| self.gross - self.deductions())
    }

    /// Entered net minus the net implied by the other lines; `None` without net.
    pub fn net_difference(&self) -> Option<i64> {
        self.net.map(|net| net - (self.gross - self.deductions()))
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TaxItem {
    pub id: String,
    pub label: String,
    pub due_date: String,
    /// Expected to be owed at the deadline, after withholding.
    pub amount: i64,
    pub paid: i64,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Filing {
    #[default]
    Unset,
    Single,
    Joint,
    Separate,
    Head,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Preferences {
    pub filing: Filing,
    /// Warn when a projected total reaches this share of a limit.
    pub warn_percent: u32,
    pub tax_reserve: i64,
    pub planned_per_paycheck: i64,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            filing: Filing::Unset,
            warn_percent: 90,
            tax_reserve: 0,
            planned_per_paycheck: 0,
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Household {
    pub people: Vec<Person>,
    pub jobs: Vec<Job>,
    pub paychecks: Vec<Paycheck>,
    pub tax_items: Vec<TaxItem>,
    pub preferences: Preferences,
    pub tax: TaxProfile,
}

/// What the forecast needs beyond payroll. Unknown amounts stay absent.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TaxProfile {
    /// Children under 17 at year end.
    pub children: u32,
    pub other_dependents: u32,
    /// Total itemized deductions; the standard deduction is used if larger.
    pub itemized: i64,
    pub interest_dividends: i64,
    /// Qualified dividends and long-term gains.
    pub qualified_gains: i64,
    pub other_income: i64,
    /// HSA contributions made outside payroll.
    pub hsa_outside: i64,
    pub self_employed: bool,
    pub rental_or_business: bool,
    pub prior_year_tax: Option<i64>,
    pub prior_year_agi: Option<i64>,
    pub estimated_paid: i64,
    /// Two-letter state of residence; empty means Washington.
    pub state: String,
    /// Long-term gains subject to the Washington excise (not real estate or
    /// retirement accounts).
    pub wa_capital_gains: i64,
}

impl TaxProfile {
    pub fn validate(&self) -> Check {
        if self.children > 20 || self.other_dependents > 20 {
            return Err("Enter at most 20 dependents");
        }
        money(&[
            self.itemized,
            self.interest_dividends,
            self.qualified_gains,
            self.other_income,
            self.hsa_outside,
            self.prior_year_tax.unwrap_or(0),
            self.prior_year_agi.unwrap_or(0),
            self.estimated_paid,
            self.wa_capital_gains,
        ])?;
        state_code(&self.state)
    }
}

type Check = Result<(), &'static str>;

fn money(values: &[i64]) -> Check {
    if values.iter().all(|v| (0..=MAX_CENTS).contains(v)) {
        Ok(())
    } else {
        Err("Amounts must be zero or more, and below one billion dollars")
    }
}

fn state_code(value: &str) -> Check {
    if value.is_empty() || (value.len() == 2 && value.bytes().all(|b| b.is_ascii_alphabetic())) {
        Ok(())
    } else {
        Err("Write the state as two letters, such as WA")
    }
}

fn name(value: &str) -> Check {
    if value.trim().is_empty() || value.chars().count() > 100 {
        Err("A name of 1 to 100 characters is required")
    } else {
        Ok(())
    }
}

fn date(value: &str) -> Check {
    Date::parse(value)
        .map(|_| ())
        .ok_or("Dates must be real dates written YYYY-MM-DD")
}

impl Household {
    /// Take-home for the pay on a date. A paystub from before a raise no longer
    /// describes pay after it.
    pub fn take_home_on(&self, job: &Job, date: Date) -> Option<i64> {
        let text = date.text();
        let stubs = || {
            self.paychecks
                .iter()
                .filter(|p| p.job_id == job.id && p.kind == PayKind::Regular)
        };
        if let Some(exact) = stubs().find(|p| p.pay_date == text) {
            return Some(exact.take_home());
        }
        let latest = stubs().max_by(|a, b| a.pay_date.cmp(&b.pay_date));
        if let Some(change) = job.change_on(date) {
            if latest.is_none_or(|p| p.pay_date < change.from) {
                if let Some(net) = change.take_home_per_pay {
                    return Some(net);
                }
            }
        }
        latest.map(|p| p.take_home()).or(job.take_home_per_pay)
    }
}

impl Person {
    pub fn validate(&self) -> Check {
        name(&self.name)?;
        if !(1900..=2100).contains(&self.birth_year) {
            return Err("Enter a four-digit birth year");
        }
        if self.hsa_months.is_some_and(|m| m > 12) {
            return Err("HSA months must be 0 to 12");
        }
        money(&[self.traditional_ira, self.roth_ira])?;
        Ok(())
    }
}

impl Job {
    /// The latest raise or election in force on a date.
    pub fn change_on(&self, date: Date) -> Option<&PayChange> {
        self.changes
            .iter()
            .filter_map(|c| Date::parse(&c.from).map(|d| (d, c)))
            .filter(|(from, _)| *from <= date)
            .max_by_key(|(from, _)| *from)
            .map(|(_, c)| c)
    }

    pub fn gross_on(&self, date: Date) -> i64 {
        self.change_on(date).map_or(self.gross_per_pay, |c| c.gross_per_pay)
    }

    pub fn validate(&self) -> Check {
        name(&self.employer)?;
        date(&self.first_pay_date)?;
        if let Some(end) = &self.end_date {
            date(end)?;
        }
        if self.second_day.is_some_and(|d| !(1..=31).contains(&d)) {
            return Err("The second pay day must be 1 to 31");
        }
        money(&[
            self.gross_per_pay,
            self.plan_deferral_cap.unwrap_or(0),
            self.prior_year_wages.unwrap_or(0),
            self.hsa_per_pay,
            self.employer_hsa_per_pay,
            self.health_fsa_per_pay,
            self.health_fsa_limit.unwrap_or(0),
            self.dependent_care_per_pay,
            self.take_home_per_pay.unwrap_or(0),
        ])?;
        if self.traditional_bp + self.roth_bp + self.after_tax_bp > 10_000
            || self.nonelective_bp > 10_000
        {
            return Err("Contribution percentages cannot exceed 100%");
        }
        let mut last = 0;
        if self.match_tiers.len() > 4 {
            return Err("At most four match tiers");
        }
        for tier in &self.match_tiers {
            if tier.rate_bp > 30_000 || tier.up_to_bp > 10_000 || tier.up_to_bp <= last {
                return Err("Each match tier must reach a higher share of pay than the one before");
            }
            last = tier.up_to_bp;
        }
        if self.changes.len() > 12 || self.vesting.len() > 10 {
            return Err("Too many pay changes or vesting steps");
        }
        for change in &self.changes {
            date(&change.from)?;
            money(&[change.gross_per_pay, change.take_home_per_pay.unwrap_or(0)])?;
            if change.traditional_bp + change.roth_bp + self.after_tax_bp > 10_000 {
                return Err("Contribution percentages cannot exceed 100%");
            }
        }
        if let Some(hired) = &self.hire_date {
            date(hired)?;
        }
        state_code(&self.work_state)?;
        if self
            .vesting
            .iter()
            .any(|v| v.years > 50 || v.percent_bp > 10_000)
        {
            return Err("Vesting is 0% to 100% after 0 to 50 years");
        }
        Ok(())
    }
}

impl Paycheck {
    pub fn validate(&self) -> Check {
        date(&self.pay_date)?;
        money(&[
            self.gross,
            self.federal_tax,
            self.social_security_tax,
            self.medicare_tax,
            self.state_tax,
            self.traditional,
            self.roth,
            self.after_tax,
            self.employer_match,
            self.employer_other,
            self.hsa,
            self.employer_hsa,
            self.health_fsa,
            self.dependent_care,
            self.other_pretax,
            self.other_posttax,
            self.net.unwrap_or(0),
            self.wa_paid_leave,
            self.wa_cares,
        ])
    }
}

impl TaxItem {
    pub fn validate(&self) -> Check {
        name(&self.label)?;
        date(&self.due_date)?;
        money(&[self.amount, self.paid])
    }
}

impl Preferences {
    pub fn validate(&self) -> Check {
        if !(50..=100).contains(&self.warn_percent) {
            return Err("The warning level must be 50% to 100%");
        }
        money(&[self.tax_reserve, self.planned_per_paycheck])
    }
}
